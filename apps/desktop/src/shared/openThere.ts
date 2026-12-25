// Opening a session's folder on another machine from here: the file manager reaches a distribution of
// WSL alone, by the path Windows gives it, and an editor made on VS Code connects by itself, by an
// address that names the machine (`vscode://vscode-remote/ssh-remote+box/home/me/app`).

import { parsePlace, wslPathOnWindows } from '@oyakata/core'

/** The editors, by their ids in main/editors.ts, that open a folder of another machine. */
const REMOTE_EDITORS: ReadonlySet<string> = new Set(['vscode', 'cursor', 'vscode-insiders'])

/** Whether this editor opens the folder: any does one of this computer. */
export const editorOpens = (editorId: string, folder: string): boolean => parsePlace(folder)?.machine === null || REMOTE_EDITORS.has(editorId)

/** Whether this computer's file manager opens the folder. */
export const fileManagerOpens = (folder: string): boolean => parsePlace(folder)?.machine === null || wslPathOnWindows(folder) !== null

const hex = (text: string): string => Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * A host as the editor's ssh extension takes it. An address has no capital letters, and `+` parts it,
 * so a name with either is given in the extension's other form, which keeps both.
 */
function sshHost(name: string): string {
  if (!/[A-Z+]/.test(name)) return name
  const at = name.lastIndexOf('@')
  return hex(JSON.stringify(at < 0 ? { hostName: name } : { hostName: name.slice(at + 1), user: name.slice(0, at) }))
}

/**
 * The address an editor made on VS Code opens a folder of another machine by, in a window of its own, or
 * a file there at a line (`at`: one with no line at its end would be taken for a folder); null for what
 * is not on another machine.
 */
export function addressThere(scheme: string, target: string, at?: { line: number; column?: number }): string | null {
  const place = parsePlace(target)
  if (!place?.machine) return null
  const { kind, name } = place.machine
  const machine = kind === 'wsl' ? `wsl+${name}` : `ssh-remote+${sshHost(name)}`
  const path = place.path.startsWith('/') ? place.path : `/${place.path}`
  return `${scheme}://vscode-remote/${encodeURIComponent(machine)}${path.split('/').map(encodeURIComponent).join('/')}${at ? `:${at.line}${at.column ? `:${at.column}` : ''}` : '?windowId=_blank'}`
}
