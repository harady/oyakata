// What the app may ask of the files of a session's folder on another machine: to read only. Runs
// there, with the same code as for a folder of this computer (readFiles.ts), which looks at the
// folders of the app's own sessions and at nothing outside them.

import { dirname, relative, sep } from 'node:path'
import { folderOk, sessionFolderHolding } from '../changes'
import { documentImage, folderEntries, folderStatus, namedFile, readTextFile, searchFolderText, sessionImage } from '../readFiles'
import { noteShown, unwatchShown, watchShown } from '../shownFolders'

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
