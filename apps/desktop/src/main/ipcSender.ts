// Whether a message to the main process comes from the app's own page (see ipcGuard.ts). Kept
// apart from Electron, so it is checked without it (ipcSender.test.ts).

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where the app's page is loaded from: the development server's address under development, else the built file. */
export interface AppPage {
  devServer?: string
  file: string
}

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
export function isAppPageUrl(url: string, page: AppPage): boolean {
  let at: URL
  try {
    at = new URL(url)
  } catch {
    return false
  }
  if (page.devServer) {
    const server = new URL(page.devServer)
    return at.origin === server.origin && at.pathname === server.pathname
  }
  if (at.protocol !== 'file:') return false
  let path: string
  try {
    path = fileURLToPath(at)
  } catch {
    return false
  }
  // Windows does not tell letters' cases apart in a path (a drive's letter may come either way).
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)
  return same(resolve(path), resolve(page.file))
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
