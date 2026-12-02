// The app's own browser: web pages shown in <webview>s of a window's page (see browser.tsx in the
// renderer), kept apart from the app. A page has its own session (its cookies and storage kept,
// apart from the app's and from any other browser), no Node, a sandbox, and nothing of the
// computer granted (camera, microphone, location, notifications…). A page that opens a window
// opens a tab of the app's browser instead; a link to anything but a web page or a file is not
// followed.

import { HTML_PARTITION, isPreviewAddress } from './htmlPreview'
import { session, webContents, type WebContents } from 'electron'
import { observeBrowserDownloads, registerBrowserDownloadPage } from './browserDownloads'

/** The session every page of the app's browser shares (kept on disk: signing in to a site lasts). */
export const BROWSER_PARTITION = 'persist:oyakata-browser'

const loadable = (url: string) => /^(https?|file):/i.test(url) || url === 'about:blank'

let sessionReady = false

function setUpSession(): void {
  if (sessionReady) return
  sessionReady = true
  const pages = session.fromPartition(BROWSER_PARTITION)
  pages.setPermissionRequestHandler((_wc, _permission, answer) => answer(false))
  pages.setPermissionCheckHandler(() => false)
  observeBrowserDownloads(pages)
}

/**
 * Keeps the <webview>s of a window's page apart from the app: each made with the browser's own
 * session and no more than a web page may do, whatever the page asked for. `onOpen` is told of a
 * web page one of them wants to open in a new window (it opens as a tab instead).
 */
export function guardWebviews(page: WebContents, onOpen: (url: string) => void): void {
  setUpSession()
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
    if (params.partition !== BROWSER_PARTITION || (params.src && !loadable(params.src))) e.preventDefault()
  })
  page.on('did-attach-webview', (_e, guest) => {
    if (guest.session === session.fromPartition(HTML_PARTITION)) {
      guest.setWindowOpenHandler(() => ({ action: 'deny' }))
      guest.on('will-frame-navigate', event => event.preventDefault())
      return
    }
    registerBrowserDownloadPage(guest, page)
    guest.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) onOpen(url)
      return { action: 'deny' }
    })
    guest.on('will-navigate', (e, url) => {
      if (!loadable(url)) e.preventDefault()
    })
  })
}

/**
 * A picture of a part of a page of the app's browser, a little around it, as PNG; null when the
 * page is not one of the browser's (only those are pictured) or the part is not in view. `rect` is
 * where the part is in the page's view, in CSS pixels.
 */
export async function picturePart(webContentsId: unknown, rect: unknown): Promise<Buffer | null> {
  if (typeof webContentsId !== 'number' || !rect || typeof rect !== 'object') return null
  const page = webContents.fromId(webContentsId)
  if (!page || page.isDestroyed() || page.getType() !== 'webview' || page.session !== session.fromPartition(BROWSER_PARTITION)) return null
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
