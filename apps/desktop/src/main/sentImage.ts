// A picture a message in a chat names by its path, for the chat to show in place of the path (see
// core's picturesByPath). It is read without anyone asking, so only from the folders below, never
// through a link that leads out of them, and only when it is a picture by what is in it.

import { homedir, tmpdir } from 'node:os'
import { relative } from 'node:path'
import { stat } from 'node:fs/promises'
import { isDrivePath, isHere, isImageFile } from '@oyakata/core'
import { folderOk, staysInsideFolder } from './changes'
import { chatImageFolder } from './chatImages'
import { realInside } from './drivePath'
import { imagePreview, isImageData } from './imagePreview'
import { isLocalPath } from './pathChecks'
import { fileInSession, pictureSize } from './readFiles'
import { codexHomes, grokHome } from './vendorHome'

/** Where else than in the sessions' folders the pictures of a chat are: the app's and the agents' own copies, and the person's folders. */
const places = (): string[] => [chatImageFolder(), ...codexHomes(), grokHome(), homedir(), tmpdir()].filter((folder) => folder !== null)

/** The real path of a file in one of those folders, or null. */
async function fileInPlaces(path: string): Promise<string | null> {
  const place = places().find((folder) => isLocalPath(folder) && staysInsideFolder(relative(folder, path)))
  if (!place) return null
  try {
    const [root, real] = await realInside(place, path)
    return staysInsideFolder(relative(root, real)) && (await stat(real)).isFile() ? real : null
  } catch {
    return null
  }
}

/** The picture as a data URL (`cwd`: the folder of the session the message is in), or null where the path is to stay as it is. */
export async function sentImage(path: unknown, cwd: unknown): Promise<string | null> {
  // What a session on another machine names is that machine's.
  if (typeof cwd !== 'string' || !isHere(cwd) || !folderOk(cwd)) return null
  if (!isLocalPath(path) || path.length > 1024 || /[\0\r\n]/.test(path) || !isImageFile(path)) return null
  // Without its drive it is another system's; a colon past the drive names another stream of the file.
  if (process.platform === 'win32' && (!isDrivePath(path) || path.includes(':', 2))) return null
  const real = await fileInSession(path) ?? await fileInPlaces(path)
  const url = real && await imagePreview(real)
  return url && isImageData(url) && pictureSize(url)?.tooLarge === false ? url : null
}
