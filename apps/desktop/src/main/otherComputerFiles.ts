import type { Session } from 'electron'
import { pathToFileURL } from 'node:url'

/**
 * Whether an address is of a file on another computer: `file://host/share/…`, or such a path
 * written into the address (`file:///%5C%5Chost%5Cshare`). Fetching one makes Windows connect to
 * that computer, which may hand it the user's sign-in, and can hang for long when it does not answer.
 */
export function fileOnAnotherComputer(url: string): boolean {
  if (!/^file:/i.test(url)) return false
  let address: URL
  let path: string
  try {
    address = new URL(url)
    path = decodeURIComponent(address.pathname)
  } catch {
    return true
  }
  return address.host !== '' || /^\/?[\\/]{2}/.test(path)
}

/**
 * Whether the app's pages are kept from fetching an address: a file on another computer, unless
 * it is one of the app's own (`appFolder`), should the app be run from another computer's folder.
 */
export function keptFromPages(url: string, appFolder: string): boolean {
  return fileOnAnotherComputer(url) && !url.toLowerCase().startsWith(`${pathToFileURL(appFolder).href.toLowerCase()}/`)
}

/**
 * The app's pages never fetch a file from another computer by themselves. A page of the app is a
 * file, so an address in it that starts with `//` (an image in a diagram a reply draws, say) is
 * one, and the page's content security policy lets it through: its `'self'` covers every file.
 * The app's browser, where a person opens what they choose, has a session of its own and is left as it is.
 *
 * Electron keeps one such listener for a session: one set later for the app's session replaces
 * this one, and the guard is gone. Anything else that must see the app's requests goes here, into
 * this one listener.
 */
export function keepOffOtherComputers(pages: Session, appFolder: string): void {
  pages.webRequest.onBeforeRequest((details, answer) => answer({ cancel: keptFromPages(details.url, appFolder) }))
}
