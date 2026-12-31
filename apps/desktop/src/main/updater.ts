// Updates for the installed app (electron-updater).
//
// - By default the app checks at launch, after the computer wakes, and every few hours (every hour on
//   the Latest channel), and downloads a newer version in the background. A check that came to
//   nothing is tried again sooner (see nextCheckAfter).
// - With a window open it never restarts on its own: the update is installed when the user quits
//   Oyakata, or when they choose "Restart to update". Running on with no window open, it takes the
//   update by itself once nothing goes on (updateAlone.ts). Sessions resume after
//   the restart from their vendor conversation IDs. Installing on quit can be
//   turned off in settings, leaving only the button.
// - Updates come from GitHub Releases, or from a folder on this computer when
//   the Update folder setting names one (builds made locally, before they are
//   released). The folder is served to electron-updater over a loopback-only
//   HTTP server, so downloads are checked against `latest.yml` as usual.
// - A build can name its own update folder (`updateFolder` in its package.json,
//   set when building with `electron-builder -c.extraMetadata.updateFolder=<path>`).
//   It is used while the setting names none, so a copy built for one computer
//   finds that computer's builds without being set up.
// - A folder is watched: a new `latest.yml` there is checked within seconds,
//   not at the next timed check.
// - Development builds never check.
// - electron-updater is loaded only for the first check, a few seconds after launch: loading it
//   takes a good part of the main process's own start, which nothing else there waits for.
// - Automated test runs (OYAKATA_HIDDEN=1) check and download but never
//   install: the installer always writes to the real install folder, so a test
//   copy that quit with an update downloaded would replace the installed app.
// - OYAKATA_UPDATE_URL points the check at another server that serves
//   electron-builder's `latest.yml` and installer (for testing or self-hosting).
// - OYAKATA_UPDATE_GITHUB_URL points the GitHub Releases check at a server on this computer that
//   answers as GitHub does (its releases feed, its latest release, its downloads), to try the
//   whole way an update comes from GitHub Releases without publishing one. Loopback only.
// - From GitHub Releases, the Update channel setting chooses which: Stable (the default) takes
//   GitHub's latest release, Latest also takes one still marked pre-release (each version is first
//   published as a pre-release, and the mark is taken off a day later if no serious problem was
//   found, the files unchanged). Latest is looked for here, not by electron-updater: that one takes
//   whatever is first in the releases feed, also a version whose files are not there yet
//   (updateSource.ts).

import { app, autoUpdater as squirrel, net, powerMonitor } from 'electron'
import { NOT_BEGUN } from './updateAlone'
import type { AppUpdater } from 'electron-updater'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isLocalHost, type UpdateChannel, type UpdateMode } from '@oyakata/core'
import type { UpdateStatus } from '../shared/api'
import { keepWatching } from './folderWatch'
import { MacUnpacked } from './macUnpacked'
import { updateFileAsked } from './updateFolderFiles'
import { verifyUpdateSignature } from './updateSignature'
import { findLatest, GITHUB, githubStandIn, releaseFiles, releasesAddress, updateChannelFile, updateFileName, type LatestFound } from './updateSource'
import { endWhenSilent } from './updateTimeout'
import { isWhole, missingRoom, type Missing } from './updateInstallable'
import { downloadsOnMac, MAC_UNPACK_NONE, mayCheck, onMacUnpack, type MacUnpack, type MacUnpackEvent, nextCheckAfter, onAvailable, onDownloaded, onFailed, onNothingNewer, onPreparing, onProgress, whileChecking } from './updateState'

/** Long enough for the window and its sessions to be there first. */
const FIRST_CHECK_AFTER_MS = 5_000
/** Long enough after the computer wakes for the network to be back. */
const CHECK_AFTER_WAKING_MS = 30_000
const isTestRun = process.env.OYAKATA_HIDDEN === '1'

let status: UpdateStatus = { kind: 'none' }
let notify: (status: UpdateStatus) => void = () => {}
let started = false
let installOnQuit = true
let channel: UpdateChannel = 'stable'
let mode: UpdateMode = 'download'
let folder: string | undefined
let folderServer: { server: Server; folder: string; url: string } | null = null
/** The source changed while a check was running: check again when it ends. */
let recheck = false
/** A check under way (the status may not say so: one ready stays offered while it runs). */
let checking: 'manual' | 'automatic' | 'discard' | undefined
const discarding = () => checking === 'discard'
/** The version downloaded last, and the number its files say (electron-builder.yml, `releaseInfo`). */
let downloaded: { version: string; hostRenewal: number | null } | undefined
function hostRenewalIn(info: object): number | null {
  const said = (info as { vendor?: { hostRenewal?: unknown } | null }).vendor?.hostRenewal
  return typeof said === 'number' && Number.isInteger(said) ? said : null
}
let watcher: { watcher: { close: () => void }; folder: string } | null = null
let watchTimer: ReturnType<typeof setTimeout> | undefined
let builtIn: string | null | undefined
/** electron-updater's, once loaded (see loadUpdater). */
let loaded: AppUpdater | undefined
/** The first check, while it is still to come. */
let firstCheck: ReturnType<typeof setTimeout> | undefined
/** The next check the app makes by itself, after the first. */
let nextCheck: ReturnType<typeof setTimeout> | undefined
/** Checks and downloads in a row that came to nothing. */
let failures = 0
/** On a Mac: a version other than the one ready, on its way to being unpacked (see onMacUnpack). */
let macUnpack: MacUnpack = MAC_UNPACK_NONE
let unpackTimer: ReturnType<typeof setTimeout> | undefined
/** On a Mac: whether Squirrel has unpacked the one ready. */
const unpacked = new MacUnpacked(() => squirrel.checkForUpdates())
/** Longer than Squirrel takes to unpack the app: past it, Squirrel is taken to have said nothing. */
const UNPACK_WAIT_MS = 2 * 60_000
const mac = process.platform === 'darwin'
function macUnpackOn(event: MacUnpackEvent): boolean {
  const next = onMacUnpack(macUnpack, event)
  macUnpack = next.state
  clearTimeout(unpackTimer)
  if (macUnpack.unpacking) unpackTimer = setTimeout(() => void macUnpackOn('ended'), UNPACK_WAIT_MS).unref()
  return next.restartNow
}

/** Sets the first check, or puts it off by as long again. */
function scheduleFirstCheck(): void {
  clearTimeout(firstCheck)
  if (mode === 'off' && !tellNotBegun) return
  firstCheck = setTimeout(() => {
    firstCheck = undefined
    void checkForUpdates(true)
  }, FIRST_CHECK_AFTER_MS).unref()
}

/** Sets the next check, in place of the one set before. */
function scheduleNextCheck(after = nextCheckAfter(failures, channel)): void {
  clearTimeout(nextCheck)
  if (mode === 'off') return
  nextCheck = setTimeout(() => {
    // Not begun while a download is under way: the next one is set all the same.
    scheduleNextCheck()
    void checkForUpdates(true)
  }, after).unref()
}

/** The update folder this build was made with, if any (see the top of this file). */
export function builtInUpdateFolder(): string | undefined {
  if (builtIn === undefined) {
    try {
      const pkg = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { updateFolder?: unknown }
      builtIn = typeof pkg.updateFolder === 'string' && pkg.updateFolder.trim() ? pkg.updateFolder.trim() : null
    } catch {
      builtIn = null
    }
  }
  return builtIn ?? undefined
}

/** The folder updates come from: the setting's, else the build's own. None means GitHub Releases. */
const sourceFolder = (): string | undefined => folder ?? builtInUpdateFolder()

/** Watches a folder source, so a new `latest.yml` there is checked at once. Only one folder at a time. */
function watchFolder(dir: string | undefined): void {
  if (watcher?.folder === dir) return
  watcher?.watcher.close()
  watcher = null
  if (!dir) return
  try {
    // Taken away and not back yet, it is still checked by the timer.
    const w = keepWatching(dir, {}, (name) => {
      if (name && name.toLowerCase() !== 'latest.yml') return
      // `latest.yml` is written last, after the installer; wait for it to settle.
      clearTimeout(watchTimer)
      watchTimer = setTimeout(() => void checkForUpdates(true), 2000)
    }, (lookedFor) => {
      if (!lookedFor) watcher = null
    })
    watcher = { watcher: w, folder: dir }
  } catch {
    // A folder that does not exist yet is still checked by the timer.
  }
}

/** Read through a call, so TypeScript does not narrow it across awaits and events. */
const current = (): UpdateStatus => status

export function updateStatus(): UpdateStatus {
  return status
}

/** The version whose installer did not begin, for which the app was started again (see startAgain). */
const notBegun = process.argv.find((arg) => arg.startsWith(NOT_BEGUN))?.slice(NOT_BEGUN.length)
/** Until that version has been looked for again, which it is whatever the update mode. */
let tellNotBegun = notBegun !== undefined

function set(next: UpdateStatus): void {
  status = next.kind === 'ready' && next.version === notBegun ? { ...next, notBegun: true } : next
  notify(status)
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A short reason for the settings page; electron-updater's messages run to many lines. */
function shortReason(err: unknown): string {
  const text = messageOf(err)
  if (/ENOENT|404|Cannot find/i.test(text)) {
    return sourceFolder() ? 'No update files in the update folder yet.' : 'No release found.'
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|timed out|timeout|net::|answered \d+/i.test(text)) return 'Could not reach the update server. Check your internet connection, then check for updates again.'
  return (text.split('\n')[0] ?? '').slice(0, 200)
}

/** Serves the update folder's files (by name only) to this computer. */
function serveFolder(dir: string): Promise<string> {
  if (folderServer?.folder === dir) return Promise.resolve(folderServer.url)
  closeFolderServer()
  const server = createServer((req, res) => {
    if (!isLocalHost(req.headers.host)) {
      res.writeHead(403).end()
      return
    }
    const name = updateFileAsked(req.url)
    let size: number
    let file: string
    try {
      if (!name) throw new Error('not served')
      file = join(dir, name)
      const stat = statSync(file)
      if (!stat.isFile()) throw new Error('not served')
      size = stat.size
    } catch {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Length': size, 'Cache-Control': 'no-store' })
    createReadStream(file).pipe(res)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
      folderServer = { server, folder: dir, url }
      resolve(url)
    })
  })
}

function closeFolderServer(): void {
  folderServer?.server.close()
  folderServer = null
}

/** electron-updater, set up the first time it is asked for. */
async function loadUpdater(): Promise<AppUpdater> {
  if (loaded) return loaded
  // CommonJS, its autoUpdater a getter: on the default export when imported.
  const imported = await import('electron-updater')
  const { autoUpdater } = imported.default ?? imported
  // Its own limit on a silent server never starts under Electron (see updateTimeout.ts).
  const { httpExecutor } = autoUpdater as unknown as { httpExecutor?: object }
  if (httpExecutor) Object.assign(httpExecutor, { addTimeOutHandler: endWhenSilent })
  // Only the full installer is built. Left unsaid, every download is warned about.
  autoUpdater.disableWebInstaller = true
  // A signed build names its signer, and each update is checked against it before it is
  // installed: by a check of our own, which shows no console window (updateSignature.ts).
  if (process.platform === 'win32') {
    Object.assign(autoUpdater, { verifyUpdateCodeSignature: verifyUpdateSignature })
  }
  autoUpdater.autoInstallOnAppQuit = installOnQuit && !isTestRun
  autoUpdater.on('update-available', (info) => {
    if (discarding()) return
    set(onAvailable(status, info.version, autoUpdater.autoDownload))
    // It was downloaded already: ready at once, and the bar says it was not installed.
    if (info.version === notBegun && !autoUpdater.autoDownload) void downloadNow()
  })
  autoUpdater.on('download-progress', (p) => {
    if (status.kind === 'downloading') set(onProgress(status, p.percent))
  })
  autoUpdater.on('update-downloaded', (info) => {
    failures = 0
    // Squirrel is handed it now, and unpacks it only if it installs on quit (else when Restart asks).
    if (mac) {
      macUnpackOn(autoUpdater.autoInstallOnAppQuit ? 'downloaded' : 'downloaded-unstaged')
      unpacked.handed(autoUpdater.autoInstallOnAppQuit)
    }
    downloaded = { version: info.version, hostRenewal: hostRenewalIn(info) }
    set(onDownloaded(status, info.version))
  })
  if (mac) {
    // Said by Squirrel once it has unpacked what electron-updater handed it (after update-downloaded).
    squirrel.on('update-downloaded', () => {
      unpacked.unpacked()
      if (macUnpackOn('unpacked')) restartToUpdate()
    })
    squirrel.on('error', () => {
      unpacked.failed()
      macUnpackOn('ended')
    })
  }
  autoUpdater.on('error', (err) => {
    console.error('Update failed:', err.message)
    // A failed check is counted where it ends (checkForUpdates); this is a download's.
    if (!checking) {
      failures++
      scheduleNextCheck()
    }
    if (status.kind === 'downloading') set(onFailed(status, shortReason(err)))
  })
  loaded = autoUpdater
  return autoUpdater
}

/** Reads an address on GitHub (or the stand-in for it); null when there is nothing there. */
async function ask(url: string): Promise<string | null> {
  // net.fetch, not fetch: it goes by the proxy the computer names, as the rest of the app does.
  const response = await net.fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20_000) })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.text()
}

/** Points electron-updater at where updates come from. On Latest, says what is there when nothing can be installed. */
async function useSource(autoUpdater: AppUpdater): Promise<LatestFound | null> {
  const url = process.env.OYAKATA_UPDATE_URL
  const dir = sourceFolder()
  watchFolder(url || mode === 'off' ? undefined : dir)
  // The folder's server sends whole files only: asked for the changed parts, it fails, the failure
  // goes to the log, and the whole file is fetched after all.
  autoUpdater.disableDifferentialDownload = !url && !!dir
  // Versions carry no pre-release part (0.1.0): a release is told apart only by GitHub's pre-release
  // mark. Not allowed, electron-updater takes GitHub's latest release, which is never a pre-release
  // (see updateChannel.test.ts): that is Stable. Never set in a way that allows going back down:
  // switching to stable keeps a newer pre-release until a stable one passes it.
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  // Windows on Arm has installers of its own, listed in latest-arm64.yml beside the x64 ones'
  // latest.yml (the release workflow builds them so); elsewhere the arch is told apart as usual.
  const own = updateChannelFile(process.platform, process.arch)
  if (url) autoUpdater.setFeedURL({ provider: 'generic', url, ...own })
  else if (dir) autoUpdater.setFeedURL({ provider: 'generic', url: await serveFolder(dir), ...own })
  else {
    closeFolderServer()
    const standIn = githubStandIn(process.env.OYAKATA_UPDATE_GITHUB_URL)
    if (channel === 'latest') {
      const releases = releasesAddress(standIn)
      const found = await findLatest(releases, app.getVersion(), updateFileName(process.platform, process.arch), ask)
      if (!found.version) return found
      // The files of that one release. As electron-updater does for GitHub: one part of a file at a time.
      autoUpdater.setFeedURL({ provider: 'generic', url: releaseFiles(releases, found.version), useMultipleRangeRequest: false, ...own })
    } else autoUpdater.setFeedURL({ provider: 'github', ...GITHUB, releaseType: 'release', ...own, ...standIn })
  }
  return null
}

/**
 * Checks now, also while an update is ready: a newer one may have come since (see updateState.ts).
 * The result arrives as a status.
 */
export async function checkForUpdates(automatic = false): Promise<void> {
  if (!started || (automatic && mode === 'off' && !tellNotBegun) || !mayCheck(current()) || checking) return
  tellNotBegun = false
  checking = automatic ? 'automatic' : 'manual'
  set(whileChecking(current()))
  try {
    const autoUpdater = await loadUpdater()
    // On a Mac with one ready, what is found is downloaded below, and only if it is another version.
    const readyOnMac = mac && current().kind === 'ready'
    autoUpdater.autoDownload = !discarding() && mode === 'download' && !readyOnMac
    const nothing = discarding() ? null : await useSource(autoUpdater)
    const found = nothing || discarding() ? null : await autoUpdater.checkForUpdates()
    if (nothing?.preparing && !discarding()) {
      failures++
      set(onPreparing(current(), nothing.preparing))
    } else if (!discarding() && (nothing || !found?.isUpdateAvailable)) {
      failures = 0
      set(onNothingNewer(current(), Date.now()))
    } else if (readyOnMac && mode === 'download' && downloadsOnMac(current(), found?.updateInfo.version)) {
      macUnpackOn('download')
      void autoUpdater.downloadUpdate().catch(() => void macUnpackOn('ended'))
    }
    // A newer version is announced by update-available. Download events follow only
    // with automatic downloads or after the person asks for it.
  } catch (err) {
    if (!discarding()) {
      console.error('Update check failed:', messageOf(err))
      failures++
      set(onFailed(current(), shortReason(err)))
    }
  } finally {
    if (discarding() && current().kind !== 'ready') set({ kind: 'none' })
    checking = undefined
    scheduleNextCheck()
  }
  if (recheck) {
    recheck = false
    if (mayCheck(current())) void checkForUpdates(true)
  }
}

/** Download only the version already offered by the updater. */
export async function downloadUpdate(): Promise<void> {
  if (!loaded || status.kind !== 'available' || checking) return
  set(onAvailable(status, status.version))
  await downloadNow()
}

async function downloadNow(): Promise<void> {
  try {
    await loaded?.downloadUpdate()
  } catch (err) {
    // The updater normally emits an error too. Handle a rejection without that event.
    if (current().kind === 'downloading') {
      failures++
      set(onFailed(current(), shortReason(err)))
      scheduleNextCheck()
    }
  }
}

/** No automatic checks in off mode, including after wake and folder changes. */
export function setUpdateMode(next: UpdateMode): void {
  if (mode === next) return
  const wasOff = mode === 'off'
  mode = next
  if (next === 'off' && checking === 'automatic') checking = 'discard'
  // A Mac with one ready downloads only what checkForUpdates picks (see downloadsOnMac).
  if (loaded) loaded.autoDownload = !discarding() && next === 'download' && !(mac && status.kind === 'ready')
  if (!started) return
  if (next === 'off') {
    clearTimeout(firstCheck)
    firstCheck = undefined
    clearTimeout(nextCheck)
    clearTimeout(watchTimer)
    watchFolder(undefined)
    recheck = false
  } else if (next === 'download' && status.kind === 'available') {
    if (wasOff && !process.env.OYAKATA_UPDATE_URL) watchFolder(sourceFolder())
    scheduleNextCheck()
    void downloadUpdate()
  } else if (wasOff) scheduleFirstCheck()
}

function sourceChanged(): void {
  failures = 0
  if (!started || status.kind === 'downloading') return
  if (status.kind === 'available') set({ kind: 'none' })
  if (checking) {
    checking = 'discard'
    if (loaded) loaded.autoDownload = false
    recheck = true
  } else void checkForUpdates(true)
}

/** The Update folder setting changed (or was read at launch). Checks again from the new place. */
export function setUpdateFolder(next: string | undefined): void {
  if (next === folder) return
  folder = next
  sourceChanged()
}

/** The Update channel setting changed. Checks again, for what the other channel offers. */
export function setUpdateChannel(next: UpdateChannel): void {
  if (next === channel) return
  channel = next
  sourceChanged()
}

/** The "Install updates when quitting" setting. The Restart button works either way. */
export function setInstallOnQuit(on: boolean): void {
  installOnQuit = on
  if (loaded) loaded.autoInstallOnAppQuit = on && !isTestRun
}

export function startUpdater(
  onStatus: (status: UpdateStatus) => void,
  initialFolder: string | undefined,
  initialInstallOnQuit: boolean,
  initialChannel: UpdateChannel = 'stable',
  initialMode: UpdateMode = 'download',
): void {
  if (!app.isPackaged) return
  installOnQuit = initialInstallOnQuit
  channel = initialChannel
  mode = initialMode
  notify = onStatus
  folder = initialFolder
  started = true
  scheduleFirstCheck()
  // Asked to quit before it: not begun while the app waits for what it ends. A quit that is called
  // off still gets its check, a little later.
  app.on('before-quit', () => {
    if (firstCheck) scheduleFirstCheck()
  })
  // The timers stand still while the computer sleeps.
  powerMonitor.on('resume', () => {
    if (!firstCheck) scheduleNextCheck(CHECK_AFTER_WAKING_MS)
  })
}

/** Whether restartToUpdate would restart now. */
export function updateReady(): boolean {
  return status.kind === 'ready' && !isTestRun
}

/** The update that is ready to install, and the session hosts its version goes on with (see hostRenewal.ts), where its files say. */
export function readyUpdate(): { version: string; hostRenewal: number | null } | null {
  if (status.kind !== 'ready') return null
  return { version: status.version, hostRenewal: downloaded?.version === status.version ? downloaded.hostRenewal : null }
}

/** The installer was begun by restartToUpdate. */
let installing = false
let lookedOnQuit = false

/** What electron-updater keeps of the file it downloaded; not in its types. */
interface DownloadedFile { file: string | null; downloadedFileInfo: { sha512: string } | null }

/**
 * Whether the installer of the update that is ready can do its work: once the app has closed for it,
 * nobody is left to say that it could not (see updateInstallable.ts). On a Mac, Squirrel has to have
 * unpacked it (see macUnpacked.ts), which is waited for.
 */
async function lookAtInstaller(): Promise<{ whole: boolean; missing: Missing; file: string | null }> {
  const kept = (loaded as unknown as { downloadedUpdateHelper?: DownloadedFile | null } | undefined)?.downloadedUpdateHelper
  const file = kept?.file ?? null
  if (mac) return { whole: await unpacked.whole(UNPACK_WAIT_MS), missing: { bytes: 0 }, file }
  const sha512 = kept?.downloadedFileInfo?.sha512
  if (!file || !sha512 || !(await isWhole(file, sha512))) return { whole: false, missing: { bytes: 0 }, file }
  const system = { platform: process.platform, app: dirname(app.getPath('exe')), temp: tmpdir(), appImage: process.env.APPIMAGE }
  return { whole: true, missing: await missingRoom(file, system), file }
}

/**
 * Before the app closes to install the update, which the person asked for: whether it can be installed.
 * When not, the app stays and its status says why; a file gone or damaged is downloaded again.
 */
export async function readyToInstall(): Promise<boolean> {
  const { whole, missing, file } = await lookAtInstaller()
  const ready = current()
  if (ready.kind !== 'ready') return false
  if (!whole) {
    console.error('The downloaded update is gone or damaged: downloading it again')
    set({ kind: 'downloading', version: ready.version, percent: 0, again: true })
    // Left there, a damaged one would be taken for downloaded.
    if (file) await rm(file, { force: true }).catch(() => {})
    await downloadNow()
    return false
  }
  if (missing.bytes > 0) {
    console.error(`Not enough room on the disk ${missing.drive ?? ''} to install the update: ${missing.bytes} bytes more are needed`)
    set({ kind: 'ready', version: ready.version, missingRoom: missing.bytes, ...(missing.drive && { missingOn: missing.drive }) })
    return false
  }
  return true
}

/**
 * As the app quits: an update that cannot be installed is not begun, so the app is left as it is and
 * opens again. Null when nothing is installed on quitting.
 */
export function lookBeforeInstallOnQuit(): Promise<void> | null {
  if (mac || installing || lookedOnQuit || status.kind !== 'ready' || !loaded?.autoInstallOnAppQuit) return null
  lookedOnQuit = true
  return lookAtInstaller().then(({ whole, missing }) => {
    if (whole && missing.bytes <= 0) return
    console.error(whole ? 'The update is not installed on quitting: not enough room on the disk' : 'The update is not installed on quitting: its file is gone or damaged')
    if (loaded) loaded.autoInstallOnAppQuit = false
  })
}

/** Quits, installs the downloaded update and starts the new version. The version, when its installer could not be begun; else null. */
export function restartToUpdate(): string | null {
  if (status.kind !== 'ready' || isTestRun || installing) return null
  // Squirrel still unpacking a newer one (a Mac): the restart waits for it.
  if (mac && !macUnpackOn('restart')) return null
  const { version } = status
  installing = true
  // Ready only once loaded: what is ready was downloaded by it.
  loaded?.quitAndInstall(true, true)
  // It says nothing back: this flag of its own is put down again when the installer did not begin (not on a Mac).
  const begun = (loaded as unknown as { quitAndInstallCalled?: boolean } | undefined)?.quitAndInstallCalled !== false
  // Nor is it tried again as the app quits to start again, which would ask for the same password.
  if (!begun && loaded) loaded.autoInstallOnAppQuit = false
  return begun ? null : version
}

export function stopUpdater(): void {
  clearTimeout(firstCheck)
  firstCheck = undefined
  clearTimeout(nextCheck)
  clearTimeout(watchTimer)
  watchFolder(undefined)
  closeFolderServer()
}
