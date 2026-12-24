// All paths and URLs opened through the OS go here. Hidden runs record the request without
// sending it to the OS, which can show a window even when the app itself is hidden.
import { shell } from 'electron'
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

/** Opens one of the computer's own settings pages, by an address the app itself holds. */
export function openSystemPage(url: 'ms-settings:notifications' | 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'): void {
  if (!recordHiddenOpen(url)) void shell.openExternal(url).catch(() => {})
}

export function revealPath(path: string): void {
  if (!recordHiddenOpen({ path, how: 'shown in its folder' })) shell.showItemInFolder(path)
}
