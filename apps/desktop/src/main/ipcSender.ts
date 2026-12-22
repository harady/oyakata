// Whether a message to the main process comes from the app's own page (see ipcGuard.ts). Kept
// apart from Electron, so it is checked without it (ipcSender.test.ts).

export const APP_SCHEME = 'oyakata-app'
export const APP_HOST = 'desktop'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`
export const APP_PAGE = `${APP_ORIGIN}/index.html`

/** A frame as Electron describes it: what it shows. */
export interface SenderFrame {
  url: string
}

/** The page that sent a message, and the frame of it that sent it (none once that frame is gone). */
export interface PageMessage<Page extends { isDestroyed(): boolean; mainFrame: SenderFrame }> {
  sender: Page
  senderFrame: SenderFrame | null
}

/** Whether a frame at this address shows the app's page, whatever its query (the theme, for one) and fragment. */
export function isAppPageUrl(url: string, page: string): boolean {
  try {
    const at = new URL(url)
    const expected = new URL(page)
    // Node reports a custom scheme's origin as "null". Compare the full addresses instead.
    at.search = expected.search = ''
    at.hash = expected.hash = ''
    return at.href === expected.href
  } catch {
    return false
  }
}

/**
 * Why a message is not from the app's page, or null when it is: it must come from the top frame of
 * one of the app's windows, showing the app's page. Nothing of the page's address is said, so the
 * reason can go to the log.
 */
export function refusalOf<Page extends { isDestroyed(): boolean; mainFrame: SenderFrame }>(
  message: PageMessage<Page>,
  isAppWindow: (page: Page) => boolean,
  isAppPage: (url: string) => boolean,
): string | null {
  const { sender, senderFrame: frame } = message
  if (!frame) return 'its frame is gone'
  if (sender.isDestroyed() || !isAppWindow(sender)) return 'not a window of the app'
  if (frame !== sender.mainFrame) return 'not the top frame'
  if (!isAppPage(frame.url)) return 'another page'
  return null
}
