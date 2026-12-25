// A session's folder on another machine, or a file in it by an editor, opened by a program of this
// computer (see shared/openThere.ts).

import { stat } from 'node:fs/promises'
import { wslPathOnWindows } from '@oyakata/core'
import { addressThere } from '../shared/openThere'
import { editorById, editorPosition } from './editors'
import { openLocalPath, openUrl, revealPath } from './outsideApp'

/** Opens it as `how` says, as `file:open` does one of this computer; `at`, the line, is given for a file. Resolves to why it could not, or ''. */
export async function openFolderThere(place: string, how: unknown, at?: unknown): Promise<string> {
  const editor = typeof how === 'string' && how.startsWith('editor:') ? editorById(how.slice(7)) : undefined
  if (editor) {
    const address = addressThere(editor.scheme, place, editorPosition(at))
    if (!address) return 'No file'
    return openUrl(address, { path: address, how: `opened in ${editor.label}` }).then(() => '', () => `${editor.label} could not be opened`)
  }
  const path = wslPathOnWindows(place)
  if (!path) return 'No file'
  // Only a folder: a file there is given to no program of this computer. (Looking starts a stopped distribution, as opening it would.)
  if (!(await stat(path).then((found) => found.isDirectory(), () => false))) return 'The file is not there'
  if (how !== 'reveal') return openLocalPath(path, { path, how: 'opened' })
  revealPath(path)
  return ''
}
