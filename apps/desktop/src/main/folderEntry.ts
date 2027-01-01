// Making, renaming and deleting a file or folder of a session's folder: of one here, and on another
// machine, where the folder worker runs this same code (farCalls/files.ts). Apart from files.ts,
// which needs the app: the trash is the app's, so on another machine an entry is deleted for good.

import { lstat, mkdir, open, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { insidePath, isProtectedFile } from '@oyakata/core'
import type { CreateFolderEntryReply, RenameFolderEntryReply } from '../shared/api'
import { sessionSubfolder, type SessionSubfolder } from './readFiles'
import { isSameEntry } from './sameFile'

/** A name one entry can be given: one path part, nothing a file system or Windows refuses, never `.git`. */
function validEntryName(name: unknown): name is string {
  return typeof name === 'string' && !!name && name.length <= 255 &&
    !/[\u0000-\u001f<>:"/\\|?*]|[. ]$/.test(name) && !/^\s|^\.git$/i.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
}

/**
 * An entry the tree shows (`path` from the session's top, with `/`): its folder and its place, as
 * for creating one, and only when it is there. A link is the entry itself, never what it points to.
 */
export async function existingEntry(folder: unknown, path: unknown): Promise<{ parent: SessionSubfolder; name: string; full: string } | null> {
  if (typeof path !== 'string' || !path || !insidePath(path)) return null
  const parts = path.split('/')
  const name = parts.pop()!
  // `.` is the folder itself: what is renamed or deleted is always something in it.
  if (!name || name === '.' || name === '..' || name.toLowerCase() === '.git') return null
  const parent = await sessionSubfolder(folder, parts.join('/'))
  if (!parent) return null
  const full = join(parent.real, name)
  return await lstat(full).then(() => true, () => false) ? { parent, name, full } : null
}

/** Gives an entry another name, in the same folder, never over one that is there. */
export async function renameFolderEntry(folder: unknown, path: unknown, name: unknown): Promise<RenameFolderEntryReply> {
  if (!validEntryName(name)) return { error: 'name' }
  try {
    const entry = await existingEntry(folder, path)
    if (!entry) return { error: 'unavailable' }
    const to = join(entry.parent.real, name)
    const renamed = join(entry.parent.path, name)
    if (isProtectedFile(to)) return { error: 'protected' }
    // Only the case of the letters differing: the same entry on a file system that ignores case.
    const sameEntry = name !== entry.name && name.toLowerCase() === entry.name.toLowerCase()
    if (name === entry.name) return { path: renamed }
    const there = sameEntry ? await lstat(to, { bigint: true }).catch(() => null) : null
    if (!there) await renameToFree(entry.full, to)
    // Another entry on that name (a file system that tells the letters' case apart can hold both) is never replaced.
    else if (isSameEntry(there, await lstat(entry.full, { bigint: true }))) await rename(entry.full, to)
    else return { error: 'exists' }
    return { path: renamed }
  } catch (error) {
    return { error: (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'unavailable' }
  }
}

/**
 * Renames to a name nothing has, and fails with EEXIST when something has it. A rename alone puts
 * the entry over what is there, also what came since a look at the name: so the name is first taken
 * with an empty entry, which only one can do, and the rename goes over that one. Outside Windows a
 * folder goes only over an empty folder, anything else only over a file; on Windows both go over a file.
 */
async function renameToFree(from: string, to: string): Promise<void> {
  const folder = process.platform !== 'win32' && (await lstat(from)).isDirectory()
  if (folder) await mkdir(to)
  else await (await open(to, 'wx')).close()
  try {
    await rename(from, to)
  } catch (error) {
    // Only what is still empty is taken away: rmdir sees to that for a folder.
    if (folder) await rmdir(to).catch(() => {})
    else if ((await lstat(to).catch(() => null))?.size === 0) await rm(to).catch(() => {})
    throw error
  }
}

/** Deletes an entry for good, a folder with all in it; of a link the link alone, never what it points to. */
export async function deleteFolderEntry(folder: unknown, path: unknown): Promise<boolean> {
  try {
    const entry = await existingEntry(folder, path)
    if (!entry) return false
    await rm(entry.full, { recursive: true, maxRetries: 3 })
    return true
  } catch {
    return false
  }
}

/** Create only one entry, with exclusive creation even if the name is claimed in the meantime. */
export async function createFolderEntry(folder: unknown, sub: unknown, name: unknown, directory: unknown): Promise<CreateFolderEntryReply> {
  if (!validEntryName(name) || typeof directory !== 'boolean') return { error: 'name' }
  try {
    const parent = await sessionSubfolder(folder, sub)
    if (!parent) return { error: 'unavailable' }
    const path = join(parent.real, name)
    if (!directory && isProtectedFile(path)) return { error: 'protected' }
    if (directory) await mkdir(path)
    else await writeFile(path, '', { flag: 'wx' })
    return { path: join(parent.path, name) }
  } catch (error) {
    return { error: (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'unavailable' }
  }
}
