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

/** The editor's address for a file or folder (an absolute path). */
export function editorUrl(editor: Editor, full: string): string {
  const slashed = full.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:')
  return `${editor.scheme}://file${slashed.startsWith('/') ? '' : '/'}${slashed}`
}
