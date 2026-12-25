// What the app may ask of the files of a session's folder on another machine: to read them, to
// save one, and to make, rename or delete one. Runs there, with the same code as for a folder of this
// computer (readFiles.ts, writeFiles.ts, folderEntry.ts), which looks at the folders of the app's own sessions and at nothing
// outside them.

import { dirname, relative, sep } from 'node:path'
import { isProtectedFile, type SavedFile } from '@oyakata/core'
import { folderOk, sessionFolderHolding } from '../changes'
import { replaceFile } from '../fileInPlace.ts'
import { createFolderEntry, deleteFolderEntry, renameFolderEntry } from '../folderEntry'
import { findFileContentsIn, folderFiles } from '../folderSearch'
import { documentImage, fileInSession, filePiece, folderEntries, folderStatus, namedFile, readTextFile, searchFolderText, sessionImage } from '../readFiles'
import { noteShown, unwatchShown, watchShown } from '../shownFolders'
import { writeTextFile } from '../writeFiles'

export const fileCalls = {
  'files:list': async (_tell: () => void, folder: unknown, sub: unknown) => {
    const listing = await folderEntries(folder, sub)
    if (listing) noteShown(folder as string, sub as string)
    return listing
  },
  'files:status': (_tell: () => void, folder: unknown) => folderStatus(folder),
  'files:read': async (_tell: () => void, path: unknown) => {
    const read = await readTextFile(path)
    const folder = 'text' in read ? sessionFolderHolding(path as string) : null
    if (folder) noteShown(folder, relative(folder, dirname(path as string)).split(sep).join('/'))
    return read
  },
  'files:piece': (_tell: () => void, path: unknown, at: unknown, word: unknown) => filePiece(path, at, word),
  /** Never without the text it is to have now: a save that comes late would write over a newer one. */
  'files:write': async (_tell: () => void, path: unknown, text: unknown, expected: unknown, anew: unknown): Promise<SavedFile> => {
    if (typeof path !== 'string' || (typeof expected !== 'string' && anew !== true)) return { error: 'failed' }
    if ([path, await fileInSession(path)].some((file) => file && isProtectedFile(file))) return { error: 'failed' }
    return writeTextFile(path, text, expected ?? null, false, anew, replaceFile)
  },
  'files:create-entry': (_tell: () => void, folder: unknown, sub: unknown, name: unknown, directory: unknown) => createFolderEntry(folder, sub, name, directory),
  'files:rename-entry': (_tell: () => void, folder: unknown, path: unknown, name: unknown) => renameFolderEntry(folder, path, name),
  'files:delete-entry': (_tell: () => void, folder: unknown, path: unknown) => deleteFolderEntry(folder, path),
  'files:all': async (_tell: () => void, folder: unknown) => (folderOk(folder) ? folderFiles(folder) : []),
  /** `window`: the app's, which shows one search at a time. */
  'files:find-contents': (_tell: () => void, folder: unknown, query: unknown, look: unknown, window: unknown) => findFileContentsIn(Number(window), folder, query, look),
  'files:find-text': (_tell: () => void, folder: unknown, sub: unknown, query: unknown) => searchFolderText(folder, sub, query),
  'files:document-image': (_tell: () => void, document: unknown, ref: unknown) => documentImage(document, ref).catch(() => null),
  'files:image': (_tell: () => void, path: unknown) => sessionImage(path),
  'files:named': (_tell: () => void, path: unknown, folder: unknown) => namedFile(path, folder),
  /** `tell` is called when something shown of the folder changes, until it is unwatched. */
  'files:watch': (tell: () => void, folder: unknown) => folderOk(folder) && watchShown(folder, tell),
  'files:unwatch': (_tell: () => void, folder: unknown) => {
    if (typeof folder === 'string') unwatchShown(folder)
    return true
  },
}
