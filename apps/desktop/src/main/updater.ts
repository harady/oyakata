// Updates for the installed app (electron-updater).
//
// - The installed app checks at launch and every few hours, and downloads a
//   newer version in the background.
// - It never restarts on its own: the update is installed when the user quits
//   Oyakata, or when they choose "Restart to update". Sessions resume after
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
//   found, the files unchanged).

import { app } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { createReadStream, readFileSync, statSync, watch, type FSWatcher } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { isLocalHost, type UpdateChannel } from '@oyakata/core'
import type { UpdateStatus } from '../shared/api'
import { updateFileAsked } from './updateFolderFiles'
import { verifyUpdateSignature } from './updateSignature'
import { githubStandIn, updateChannelFile } from './updateSource'
import { endWhenSilent } from './updateTimeout'
import { mayCheck, onAvailable, onDownloaded, onFailed, onNothingNewer, onProgress, whileChecking } from './updateState'

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000
/** Long enough for the window and its sessions to be there first. */
const FIRST_CHECK_AFTER_MS = 5_000
const isTestRun = process.env.OYAKATA_HIDDEN === '1'

let status: UpdateStatus = { kind: 'none' }
let notify: (status: UpdateStatus) => void = () => {}
let started = false
let installOnQuit = true
let channel: UpdateChannel = 'stable'
let folder: string | undefined
let folderServer: { server: Server; folder: string; url: string } | null = null
/** The source changed while a check was running: check again when it ends. */
let recheck = false
/** A check under way (the status may not say so: one ready stays offered while it runs). */
let checking = false
let watcher: { watcher: FSWatcher; folder: string } | null = null
let watchTimer: ReturnType<typeof setTimeout> | undefined
let builtIn: string | null | undefined
/** electron-updater's, once loaded (see loadUpdater). */
let loaded: AppUpdater | undefined
/** The first check, while it is still to come. */
let firstCheck: ReturnType<typeof setTimeout> | undefined

/** Sets the first check, or puts it off by as long again. */
function scheduleFirstCheck(): void {
  clearTimeout(firstCheck)
  firstCheck = setTimeout(() => {
    firstCheck = undefined
    void checkForUpdates()
  }, FIRST_CHECK_AFTER_MS).unref()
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
    const w = watch(dir, (_event, name) => {
      if (name && String(name).toLowerCase() !== 'latest.yml') return
      // `latest.yml` is written last, after the installer; wait for it to settle.
      clearTimeout(watchTimer)
      watchTimer = setTimeout(() => void checkForUpdates(), 2000)
    })
    w.on('error', () => {
      w.close()
      if (watcher?.watcher === w) watcher = null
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

function set(next: UpdateStatus): void {
  status = next
  notify(next)
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A short reason for the settings page; electron-updater's messages run to many lines. */
function shortReason(err: unknown): string {
  const text = messageOf(err)
  if (/ENOENT|404|Cannot find/i.test(text)) {
    return sourceFolder() ? 'No update files in the update folder yet.' : 'No release found.'
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|timed out|net::/i.test(text)) return 'Could not reach the update server. Check your internet connection, then check for updates again.'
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
  autoUpdater.autoDownload = true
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
  autoUpdater.on('update-available', (info) => set(onAvailable(status, info.version)))
  autoUpdater.on('download-progress', (p) => {
    if (status.kind === 'downloading') set(onProgress(status, p.percent))
  })
  autoUpdater.on('update-downloaded', (info) => set(onDownloaded(status, info.version)))
  autoUpdater.on('error', (err) => {
    console.error('Update failed:', err.message)
    if (status.kind === 'downloading') set(onFailed(status, shortReason(err)))
  })
  loaded = autoUpdater
  return autoUpdater
}

async function useSource(autoUpdater: AppUpdater): Promise<void> {
  const url = process.env.OYAKATA_UPDATE_URL
  const dir = sourceFolder()
  watchFolder(url ? undefined : dir)
  // The folder's server sends whole files only: asked for the changed parts, it fails, the failure
  // goes to the log, and the whole file is fetched after all.
  autoUpdater.disableDifferentialDownload = !url && !!dir
  // Versions carry no pre-release part (0.1.0): a release is told apart only by GitHub's pre-release
  // mark. Allowed, the newest release in the feed is taken, marked or not; else GitHub's latest
  // release, which is never a pre-release (see updateChannel.test.ts). Never set in a way that allows
  // going back down: switching to stable keeps a newer pre-release until a stable one passes it.
  autoUpdater.allowPrerelease = !url && !dir && channel === 'latest'
  autoUpdater.allowDowngrade = false
  // Windows on Arm has installers of its own, listed in latest-arm64.yml beside the x64 ones'
  // latest.yml (the release workflow builds them so); elsewhere the arch is told apart as usual.
  const own = updateChannelFile(process.platform, process.arch)
  if (url) autoUpdater.setFeedURL({ provider: 'generic', url, ...own })
  else if (dir) autoUpdater.setFeedURL({ provider: 'generic', url: await serveFolder(dir), ...own })
  else {
    closeFolderServer()
    // The same place as `publish` in electron-builder.yml.
    autoUpdater.setFeedURL({ provider: 'github', owner: 'harady', repo: 'oyakata', releaseType: 'release', ...own, ...githubStandIn(process.env.OYAKATA_UPDATE_GITHUB_URL) })
  }
}

/**
 * Checks now, also while an update is ready: a newer one may have come since (see updateState.ts).
 * The result arrives as a status.
 */
export async function checkForUpdates(): Promise<void> {
  if (!started || !mayCheck(current()) || checking) return
  checking = true
  set(whileChecking(current()))
  try {
    const autoUpdater = await loadUpdater()
    await useSource(autoUpdater)
    const result = await autoUpdater.checkForUpdates()
    // A newer version starts downloading; its progress and end arrive as events. (One ready is
    // found again as newer than the app: it is downloaded already, and comes back ready at once.)
    if (!result?.isUpdateAvailable) set(onNothingNewer(current(), Date.now()))
  } catch (err) {
    console.error('Update check failed:', messageOf(err))
    set(onFailed(current(), shortReason(err)))
  } finally {
    checking = false
  }
  if (recheck) {
    recheck = false
    if (mayCheck(current())) void checkForUpdates()
  }
}

/** The Update folder setting changed (or was read at launch). Checks again from the new place. */
export function setUpdateFolder(next: string | undefined): void {
  if (next === folder) return
  folder = next
  if (!started || status.kind === 'downloading') return
  if (checking) recheck = true
  else void checkForUpdates()
}

/** The Update channel setting changed. Checks again, for what the other channel offers. */
export function setUpdateChannel(next: UpdateChannel): void {
  if (next === channel) return
  channel = next
  if (!started || status.kind === 'downloading') return
  if (checking) recheck = true
  else void checkForUpdates()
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
): void {
  if (!app.isPackaged) return
  installOnQuit = initialInstallOnQuit
  channel = initialChannel
  notify = onStatus
  folder = initialFolder
  started = true
  scheduleFirstCheck()
  // Asked to quit before it: not begun while the app waits for what it ends. A quit that is called
  // off still gets its check, a little later.
  app.on('before-quit', () => {
    if (firstCheck) scheduleFirstCheck()
  })
  setInterval(() => void checkForUpdates(), CHECK_EVERY_MS).unref()
}

/** Whether restartToUpdate would restart now. */
export function updateReady(): boolean {
  return status.kind === 'ready' && !isTestRun
}

/** Quits, installs the downloaded update and starts the new version. */
export function restartToUpdate(): void {
  if (status.kind !== 'ready' || isTestRun) return
  // Ready only once loaded: what is ready was downloaded by it.
  loaded?.quitAndInstall(true, true)
}

export function stopUpdater(): void {
  clearTimeout(firstCheck)
  firstCheck = undefined
  clearTimeout(watchTimer)
  watchFolder(undefined)
  closeFolderServer()
}
