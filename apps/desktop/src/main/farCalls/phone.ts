// What the app may ask of a session's folder on another machine for a phone: its rows, and a file,
// read there by the code that reads them here (phoneFiles.ts). So a secret, a link or what is outside
// the folder is not sent from that machine at all, and a large file is not read whole.

import { insidePath, windowsReadsOtherwise } from '@oyakata/core'
import { folderOk } from '../changes'
import { phoneFile, phoneFolder } from '../phoneFiles'

const askable = (path: unknown): path is string => typeof path === 'string' && insidePath(path) && !(process.platform === 'win32' && windowsReadsOtherwise(path))

export const phoneCalls = {
  'phone:folder': async (folder: unknown, path: unknown) => (folderOk(folder) && (path === '' || askable(path)) ? phoneFolder(folder, path) : null),
  'phone:file': async (folder: unknown, path: unknown) => (folderOk(folder) && askable(path) ? phoneFile(folder, path) : { kind: 'none', why: 'missing' }),
}
