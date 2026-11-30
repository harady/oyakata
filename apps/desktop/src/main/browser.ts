// The app's own browser: web pages shown in <webview>s of a window's page (see browser.tsx in the
// renderer), kept apart from the app. A page has its own session (its cookies and storage kept,
// apart from the app's and from any other browser), no Node, a sandbox, and nothing of the
// computer granted (camera, microphone, location, notifications…). A page that opens a window
// opens a tab of the app's browser instead; a link to anything but a web page or a file is not
// followed.

import { session, type WebContents } from 'electron'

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
    if (params.partition !== BROWSER_PARTITION || (params.src && !loadable(params.src))) e.preventDefault()
  })
  page.on('did-attach-webview', (_e, guest) => {
    guest.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) onOpen(url)
      return { action: 'deny' }
    })
    guest.on('will-navigate', (e, url) => {
      if (!loadable(url)) e.preventDefault()
    })
  })
}
