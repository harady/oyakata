// All paths and URLs opened through the OS go here. Hidden runs record the request without
// sending it to the OS, which can show a window even when the app itself is hidden.
import { app, shell } from 'electron'
import { appLinkScheme } from '../shared/appLinks'
import { EDITORS } from './editors'
import { openableUrl } from './openableUrl'

type OpenRecord = string | { path: string; how: string }

function recordHiddenOpen(value: OpenRecord): boolean {
  if (process.env.OYAKATA_HIDDEN !== '1') return false
  const fixture = globalThis as { oyakataTestOpened?: OpenRecord }
  fixture.oyakataTestOpened = value
  return true
}

export function openLocalPath(path: string, recorded: OpenRecord = path): Promise<string> {
  return recordHiddenOpen(recorded) ? Promise.resolve('') : shell.openPath(path)
}

/** Opens a web page, or a file in a code editor by its address; refuses any other address (see openableUrl.ts). */
export function openUrl(url: string, recorded: OpenRecord = url): Promise<void> {
  if (!openableUrl(url, EDITORS.map((e) => e.scheme))) return Promise.reject(new Error('Not an address the app opens'))
  return recordHiddenOpen(recorded) ? Promise.resolve() : shell.openExternal(url)
}

/** The app the system opens `url` with ('' for none), or null when it is not a link of another app (see shared/appLinks.ts). A test names it. */
export function appOfLink(url: unknown): string | null {
  const scheme = appLinkScheme(url)
  if (!scheme) return null
  const named = process.env.OYAKATA_HIDDEN === '1' ? (globalThis as { oyakataTestLinkApps?: Record<string, string> }).oyakataTestLinkApps?.[scheme] : undefined
  return named ?? app.getApplicationNameForProtocol(`${scheme}://`)
}

/** Opens a link of another app, which the person was asked about; false when it could not be. */
export function openAppLink(url: unknown): Promise<boolean> {
  if (typeof url !== 'string' || !appLinkScheme(url)) return Promise.resolve(false)
  if (recordHiddenOpen(url)) return Promise.resolve(true)
  return shell.openExternal(url).then(() => true, () => false)
}

/** Opens one of the computer's own settings pages, by an address the app itself holds. */
export function openSystemPage(url: 'ms-settings:notifications' | 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'): void {
  if (!recordHiddenOpen(url)) void shell.openExternal(url).catch(() => {})
}

export function revealPath(path: string): void {
  if (!recordHiddenOpen({ path, how: 'shown in its folder' })) shell.showItemInFolder(path)
}
