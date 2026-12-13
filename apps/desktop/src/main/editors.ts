// The code editors a file or a session's folder can be opened in. Each is opened by its own
// address (`vscode://file/<path>`), as its makers document: no command is run, and nothing in the
// path can be read as one. An editor counts as installed when the system knows its address.

import { app } from 'electron'

export interface Editor {
  id: string
  label: string
  scheme: string
}

/** In the order they are offered. */
export const EDITORS: readonly Editor[] = [
  { id: 'vscode', label: 'VS Code', scheme: 'vscode' },
  { id: 'cursor', label: 'Cursor', scheme: 'cursor' },
  { id: 'windsurf', label: 'Windsurf', scheme: 'windsurf' },
  { id: 'zed', label: 'Zed', scheme: 'zed' },
  // Builds of VS Code that keep to its address, and so to its line and column.
  { id: 'vscode-insiders', label: 'VS Code Insiders', scheme: 'vscode-insiders' },
  { id: 'vscodium', label: 'VSCodium', scheme: 'vscodium' },
]

/** The editors installed here. A test run (`assumeVsCode`) counts VS Code as installed, so the check is the same everywhere. */
export function installedEditors(assumeVsCode = false): Editor[] {
  return EDITORS.filter((e) => (assumeVsCode && e.id === 'vscode') || isRegistered(e.scheme))
}

function isRegistered(scheme: string): boolean {
  try {
    return app.getApplicationNameForProtocol(`${scheme}://`) !== ''
  } catch {
    return false
  }
}

export function editorById(id: string): Editor | undefined {
  return EDITORS.find((e) => e.id === id)
}

/** A line, and a column, to open a file at (both from 1). */
export interface EditorPosition {
  line: number
  column?: number
}

/** The position a request names, or none when it is not a line (and a column) of a file. */
export function editorPosition(value: unknown): EditorPosition | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { line, column } = value as { line?: unknown; column?: unknown }
  const whole = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1
  if (!whole(line)) return undefined
  return whole(column) ? { line, column } : { line }
}

/** The editor's address for a file or folder (an absolute path), at a line and column of a file when given. */
export function editorUrl(editor: Editor, full: string, at?: EditorPosition): string {
  const slashed = full.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:')
  const where = at ? `:${at.line}${at.column ? `:${at.column}` : ''}` : ''
  return `${editor.scheme}://file${slashed.startsWith('/') ? '' : '/'}${slashed}${where}`
}
