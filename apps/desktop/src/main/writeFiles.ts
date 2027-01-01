// Saving a file of a session's folder: of one here, and on another machine, where the folder worker
// runs this same code (farCalls/files.ts). Apart from files.ts, which needs the app.

import { lstat, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import type { SavedFile } from '@oyakata/core'
import { sessionFolderHolding, staysInsideFolder } from './changes'
import { realInside } from './drivePath'
import { writeOver } from './fileInPlace.ts'
import { BOM, fileInSession } from './readFiles'

/**
 * A file of a session's folder that is not there now, in a folder that is: where it is written anew
 * (through the folder's real path, which must be inside the session's). Null for anything else.
 */
async function goneFileInSession(path: unknown): Promise<string | null> {
  if (typeof path !== 'string' || !isAbsolute(path)) return null
  const folder = sessionFolderHolding(path)
  if (!folder) return null
  try {
    await lstat(path)
    return null
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return null
  }
  try {
    const [root, parent] = await realInside(folder, dirname(path))
    const inside = relative(root, parent)
    if (inside && !staysInsideFolder(inside)) return null
    return (await stat(parent)).isDirectory() ? join(parent, basename(path)) : null
  } catch {
    return null
  }
}

/**
 * Saves a session's file, only when its text is still `expected` (as the editor last saved or
 * read it): changed on disk meanwhile (an agent wrote it), it is not written and says so. Its
 * text, not its time on disk: a time read just as an agent wrote is the agent's. `expected` null
 * writes it all the same (the person chose to overwrite). `put` is how a file that is there gets its new text.
 */
export async function writeTextFile(path: unknown, text: unknown, expected: unknown, bom: unknown, anew: unknown = false, put: (file: string, data: Uint8Array, expected: Uint8Array | null) => Promise<'written' | 'changed'> = writeOver): Promise<SavedFile> {
  if (typeof text !== 'string' || (expected !== null && typeof expected !== 'string')) return { error: 'failed' }
  const real = await fileInSession(path)
  // Written anew (a file gone from disk, saved again): only where nothing is now. A file there
  // again, written by someone else meanwhile, is a change on disk, never written over.
  if (anew === true) {
    if (real) return { error: 'changed', mtimeMs: (await stat(real)).mtimeMs }
    const gone = await goneFileInSession(path)
    if (!gone) return { error: 'failed' }
    try {
      await writeFile(gone, bom === true ? BOM + text : text, { encoding: 'utf8', flag: 'wx' })
      return { mtimeMs: (await stat(gone)).mtimeMs }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return { error: 'changed', mtimeMs: (await stat(gone)).mtimeMs }
      // Half a file is not left behind (a full disk).
      await rm(gone, { force: true }).catch(() => {})
      return { error: 'failed' }
    }
  }
  // Gone from disk (removed by an agent, say): the edits are not lost for it, and no save writes
  // it back, not even one asked to write over; only a save asked to write it anew does.
  if (!real) return (await goneFileInSession(path)) ? { error: 'missing' } : { error: 'failed' }
  try {
    // Compared where it is written, with no step back to the page in between: an agent writing the
    // file while the page waited on the disk is never written over.
    const bytes = (of: string): Buffer => Buffer.from(bom === true ? BOM + of : of, 'utf8')
    const done = await put(real, bytes(text), expected === null ? null : bytes(expected))
    // Moved away while it was written, with nothing put there yet: gone from disk.
    const found = await stat(real).catch((err) => (done === 'changed' && (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : Promise.reject(err)))
    if (!found) return { error: 'missing' }
    const { mtimeMs } = found
    return done === 'changed' ? { error: 'changed', mtimeMs } : { mtimeMs }
  } catch {
    return { error: 'failed' }
  }
}
