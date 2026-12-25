// The app's own browser: web pages shown in <webview>s of a window's page (see browser.tsx in the
// renderer), kept apart from the app. A page has its own session (its cookies and storage kept,
// apart from the app's and from any other browser), no Node, a sandbox, and nothing of the
// computer granted (camera, microphone, location, notifications…). A page that opens a window
// opens a tab of the app's browser instead; a link to anything but a web page or a file is not
// followed.

import { HTML_PARTITION, isPreviewAddress } from './htmlPreview'
import { ipcMain, session, webContents, type Cookies, type Session, type IpcMainEvent, type WebContents } from 'electron'
import { validShortcutKeyChoices, type ShortcutKeyChoices } from '@oyakata/core'
import { browserKeyFor } from './browserKeys'
import { browserOrigin } from '../shared/browserOrigin'
import type { BrowserShortcut, BrowserSiteDataResult } from '../shared/api'
import { isPaneMove } from '../shared/api/browser'
import { BROWSER_PARTITION, browserPartition, isBrowserPartition } from '../shared/browserProfile'
import { computerPartition, computerPartitionOrigin, computerRequestAllowed } from '../shared/otherComputer'
import { openUrl } from './outsideApp'
import { observeBrowserDownloads, registerBrowserDownloadPage } from './browserDownloads'
import { watchBrowserPage } from './browserMemory'
import { watchPageLeaving } from './pageLeaving'
import { watchPageSignIn } from './pageSignIn'

/** The session the pages of the app's browser share unless a profile is chosen (kept on disk: signing in to a site lasts). */
export { BROWSER_PARTITION }

const loadable = (url: string) => /^(https?|file):/i.test(url) || url === 'about:blank'

const readyPartitions = new Set<string>()

/** Whether a session is one of the browser's (the built-in one or a profile's) that has been set up. */
export function isBrowserSession(s: Session): boolean {
  for (const partition of readyPartitions) if (session.fromPartition(partition) === s) return true
  return false
}

function setUpSession(partition: string): void {
  if (readyPartitions.has(partition)) return
  readyPartitions.add(partition)
  const pages = session.fromPartition(partition)
  pages.setPermissionRequestHandler((_wc, _permission, answer) => answer(false))
  pages.setPermissionCheckHandler(() => false)
  observeBrowserDownloads(pages)
}

const computerSessions = new Map<Session, string>()

/**
 * Another computer's page: held to that computer's address by the session itself, and granted nothing
 * but putting text on the clipboard after a click. Not one of the browser's (see isBrowserSession).
 */
function setUpComputerSession(partition: string, origin: string): void {
  const pages = session.fromPartition(partition)
  if (computerSessions.has(pages)) return
  computerSessions.set(pages, origin)
  pages.setPermissionRequestHandler((_wc, permission, answer) => answer(permission === 'clipboard-sanitized-write'))
  pages.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write')
  pages.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !computerRequestAllowed(origin, details.url) }))
  pages.on('will-download', (event) => event.preventDefault())
}

/** A click, a tap or a key of the person's: what it opens comes within a moment of it. */
const BY_HAND = new Set(['mouseDown', 'mouseUp', 'touchStart', 'touchEnd', 'gestureTap', 'rawKeyDown', 'keyDown'])
const BY_HAND_MS = 5_000

function guardComputerPage(guest: WebContents, origin: string, page: WebContents, choices: () => ShortcutKeyChoices | undefined): void {
  const stay = (event: { preventDefault: () => void }, url: string) => {
    if (!computerRequestAllowed(origin, url)) event.preventDefault()
  }
  guest.on('will-frame-navigate', (event) => stay(event, event.url))
  guest.on('will-redirect', (event) => stay(event, event.url))
  // A link out of it opens in the usual browser, one for each click.
  let clicked = -Infinity
  guest.on('input-event', (_event, input) => {
    if (BY_HAND.has(input.type)) clicked = performance.now()
  })
  guest.setWindowOpenHandler(({ url }) => {
    const byHand = performance.now() - clicked < BY_HAND_MS
    clicked = -Infinity
    if (byHand && /^https?:\/\//i.test(url)) void openUrl(url).catch(() => {})
    return { action: 'deny' }
  })
  guest.on('before-input-event', (event, input) => {
    const asked = browserKeyFor(input, choices())
    if (!asked || !isPaneMove(asked) && !['zoom-in', 'zoom-out', 'zoom-reset', 'area-next', 'area-previous'].includes(asked)) return
    event.preventDefault()
    if (!input.isAutoRepeat && !page.isDestroyed()) page.send('browser:shortcut', guest.id, asked as BrowserShortcut)
  })
  guest.on('zoom-changed', (_event, direction) => {
    if (!page.isDestroyed()) page.send('browser:shortcut', guest.id, direction === 'in' ? 'zoom-in' : 'zoom-out')
  })
}

/**
 * Keeps the <webview>s of a window's page apart from the app: each made with the browser's own
 * session and no more than a web page may do, whatever the page asked for. `onOpen` is told of a
 * web page one of them wants to open in a new window (it opens as a tab instead).
 */
export function guardWebviews(page: WebContents, onOpen: (url: string) => void, onCopy: (url: string) => void): void {
  setUpSession(BROWSER_PARTITION)
  // The keys the person chose for shortcuts, sent by the window's page when they change.
  let choices: ShortcutKeyChoices | undefined
  const onChoices = (e: IpcMainEvent, raw: unknown) => {
    if (e.sender === page) choices = validShortcutKeyChoices(raw)
  }
  ipcMain.on('browser:shortcut-keys', onChoices)
  page.once('destroyed', () => ipcMain.removeListener('browser:shortcut-keys', onChoices))
  page.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.nodeIntegrationInSubFrames = false
    prefs.contextIsolation = true
    prefs.sandbox = true
    prefs.webSecurity = true
    prefs.allowRunningInsecureContent = false
    // Only into the browser's own session (the page asks for it), and only a page or a file.
    if (params.partition === HTML_PARTITION && params.src && isPreviewAddress(params.src)) {
      prefs.javascript = false
      prefs.webviewTag = false
      return
    }
    const computer = computerPartitionOrigin(params.partition)
    if (computer) {
      if (!params.src || !URL.canParse(params.src) || new URL(params.src).origin !== computer) return e.preventDefault()
      setUpComputerSession(params.partition!, computer)
      return
    }
    if (!isBrowserPartition(params.partition) || (params.src && !loadable(params.src))) {
      e.preventDefault()
      return
    }
    setUpSession(params.partition)
  })
  page.on('did-attach-webview', (_e, guest) => {
    if (guest.session === session.fromPartition(HTML_PARTITION)) {
      guest.setWindowOpenHandler(() => ({ action: 'deny' }))
      guest.on('will-frame-navigate', event => event.preventDefault())
      return
    }
    const computer = computerSessions.get(guest.session)
    if (computer) return guardComputerPage(guest, computer, page, () => choices)
    registerBrowserDownloadPage(guest, page)
    watchBrowserPage(guest)
    watchPageLeaving(guest, (byPerson) => {
      if (!page.isDestroyed()) page.send('browser:leaving', guest.id, byPerson)
    })
    const guestId = guest.id
    watchPageSignIn(guest, (ask) => {
      if (!page.isDestroyed()) page.send('browser:sign-in', guestId, ask)
    })
    // Only the main process hears this; the page's tab shows it.
    const tellAudible = (audible: boolean) => {
      if (!page.isDestroyed()) page.send('browser:audible', guestId, audible)
    }
    guest.on('audio-state-changed', ({ audible }) => tellAudible(audible))
    guest.once('destroyed', () => tellAudible(false))
    guest.on('before-input-event', (event, input) => {
      const asked = browserKeyFor(input, choices)
      if (!asked) return
      if (asked === 'copy-url') {
        const url = guest.getURL()
        if (!url || url === 'about:blank' || !loadable(url)) return
        event.preventDefault()
        if (!input.isAutoRepeat) onCopy(url)
      } else {
        event.preventDefault()
        if (input.isAutoRepeat || page.isDestroyed()) return
        if (asked === 'reopen') page.send('browser:reopen')
        else page.send('browser:shortcut', guest.id, asked satisfies BrowserShortcut)
      }
    })
    // Ctrl with the wheel over the page asks for a zoom; the page's tab answers it (the page is not zoomed here).
    guest.on('zoom-changed', (_event, direction) => {
      if (!page.isDestroyed()) page.send('browser:shortcut', guest.id, direction === 'in' ? 'zoom-in' : 'zoom-out')
    })
    guest.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) onOpen(url)
      return { action: 'deny' }
    })
    guest.on('will-navigate', (e, url) => {
      if (!loadable(url)) e.preventDefault()
    })
  })
}

async function clearSiteCookies(cookies: Cookies, origin: string): Promise<void> {
  const site = new URL(origin)
  const host = site.hostname.replace(/^\[|\]$/g, '')
  const seen = new Set<string>()
  // Cookies are shared by host, and some by domain. Match only cookies usable by this host,
  // including those set for a path other than the one open in the tab.
  for (const cookie of await cookies.get({})) {
    const domain = cookie.domain?.replace(/^\./, '').replace(/^\[|\]$/g, '')
    if (!domain || (domain !== host && (cookie.hostOnly || !host.endsWith(`.${domain}`)))) continue
    const url = new URL(site)
    if (cookie.secure) url.protocol = 'https:'
    url.pathname = cookie.path ?? '/'
    const key = JSON.stringify([url.href, cookie.name])
    if (seen.has(key)) continue
    await cookies.remove(url.href, cookie.name)
    seen.add(key)
  }
}

const siteStorage: NonNullable<Electron.ClearStorageDataOptions['storages']> =
  ['localstorage', 'indexdb', 'filesystem', 'serviceworkers', 'cachestorage']

/** Clear only the site that the owner of this tab saw in the confirmation. */
export async function clearBrowserSiteData(owner: WebContents, guestId: unknown, origin: unknown, cookies: unknown): Promise<BrowserSiteDataResult> {
  if (typeof guestId !== 'number' || !Number.isSafeInteger(guestId) || typeof origin !== 'string' || typeof cookies !== 'boolean') return 'site-changed'
  const page = webContents.fromId(guestId)
  if (!page || page.isDestroyed() || page.getType() !== 'webview' || page.hostWebContents !== owner || !isBrowserSession(page.session)) return 'site-changed'
  if (browserOrigin(page.getURL()) !== origin) return 'site-changed'
  const profile = page.session
  try {
    await profile.clearStorageData({ origin, storages: siteStorage })
    if (cookies) {
      await clearSiteCookies(profile.cookies, origin)
      // The names and passwords given to sites go for the whole profile: they cannot be told apart by site.
      await profile.clearAuthCache()
    }
    return 'cleared'
  } catch {
    return 'failed'
  }
}

/** Never widen a time-limited request to all time, even if it reaches this handler. */
export async function clearBrowserStorage(range: unknown, types: unknown, ids: string[]): Promise<BrowserSiteDataResult> {
  if (range !== 'all' || !Array.isArray(types) || !types.length ||
    !types.every((type) => type === 'cookies' || type === 'cache' || type === 'siteData')) return 'failed'
  const storages = types.includes('siteData') ? [...siteStorage] : []
  if (types.includes('cookies')) storages.push('cookies')
  try {
    for (const partition of new Set([BROWSER_PARTITION, ...ids.map(browserPartition)])) {
      const profile = session.fromPartition(partition)
      if (storages.length) await profile.clearStorageData({ storages })
      if (types.includes('cache')) await profile.clearCache()
      if (types.includes('cookies')) await profile.clearAuthCache()
    }
    return 'cleared'
  } catch {
    return 'failed'
  }
}

/** Removes everything a profile's session kept (its profile was removed). The built-in one is never removed. */
export async function forgetBrowserProfile(profile: unknown): Promise<boolean> {
  if (typeof profile !== 'string') return false
  const partition = browserPartition(profile)
  if (partition === BROWSER_PARTITION) return false
  try {
    const kept = session.fromPartition(partition)
    await kept.clearStorageData()
    await kept.clearCache()
    await kept.clearAuthCache()
    return true
  } catch {
    return false
  }
}

/** Removes everything another computer's page kept here, its key among it; whether it is gone. Its tabs are closed first. */
export async function forgetComputer(id: unknown): Promise<boolean> {
  if (typeof id !== 'string') return false
  const partition = computerPartition(id)
  if (!computerPartitionOrigin(partition)) return false
  try {
    const kept = session.fromPartition(partition)
    // A page still open could keep something again.
    const open = () => webContents.getAllWebContents().some((w) => !w.isDestroyed() && w.session === kept)
    for (const end = Date.now() + 3000; open(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) return false
    await kept.clearStorageData()
    await kept.clearCache()
    return true
  } catch {
    return false
  }
}

/**
 * A picture of a part of a page of the app's browser, a little around it, as PNG; null when the
 * page is not one of the browser's (only those are pictured) or the part is not in view. `rect` is
 * where the part is in the page's view, in CSS pixels.
 */
export async function picturePart(webContentsId: unknown, rect: unknown): Promise<Buffer | null> {
  if (typeof webContentsId !== 'number' || !rect || typeof rect !== 'object') return null
  const page = webContents.fromId(webContentsId)
  if (!page || page.isDestroyed() || page.getType() !== 'webview' || !isBrowserSession(page.session)) return null
  const r = rect as Record<string, unknown>
  const [x, y, width, height] = [r.x, r.y, r.width, r.height].map(Number) as [number, number, number, number]
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null
  const view: unknown = await page.executeJavaScript('[innerWidth, innerHeight]').catch(() => null)
  const [vw, vh] = Array.isArray(view) ? view.map(Number) : [Infinity, Infinity]
  const pad = 8
  const left = Math.max(0, Math.floor(x - pad))
  const top = Math.max(0, Math.floor(y - pad))
  const right = Math.min(vw ?? Infinity, Math.ceil(x + width + pad))
  const bottom = Math.min(vh ?? Infinity, Math.ceil(y + height + pad))
  if (!(right - left >= 1 && bottom - top >= 1)) return null
  const image = await page.capturePage({ x: left, y: top, width: right - left, height: bottom - top }).catch(() => null)
  return image && !image.isEmpty() ? image.toPNG() : null
}
