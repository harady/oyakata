// What files held just before the app had them put back to an earlier state (a chat's code, discarded
// changes), so that the person can bring it back: their own lines, not in Git yet, may go with the
// agent's. One folder for each time,
// with a copy of each file and an index, on this computer alone and for FILES_KEPT_MS at most. The
// index is written last: a folder without one was not finished, and nothing was put back after it.
//
// Files are read and written only where they really are. A link, or a file reached through one, is
// not followed: what it leads to is another file than the one named.

import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { claudeTrackedFile } from '@oyakata/core'
import { FILES_KEPT_MS, type FilesBefore, type FilesBroughtBack } from '../shared/filesBefore.ts'
import { replaceFile, writeWhole } from './fileInPlace.ts'

/** The most one time keeps, and all of them together. */
export const ONE_TIME_BYTES = 200 * 1024 * 1024
const ALL_BYTES = 1024 * 1024 * 1024
/** A folder being filled has no index yet. One this old was left by a run that ended meanwhile. */
const UNFINISHED_MS = 60 * 60_000

interface KeptFile {
  path: string
  /** The mark of what it held before; null when it was not there. */
  before: string | null
  /** The same once the others were put back; unset until that is known. */
  after?: string | null
  /** The name of its copy, and its rights. */
  copy?: string
  mode?: number
  size: number
}

interface Kept {
  id: string
  /** What put them back: a session's chat, or the changes of a folder (see changesOwner). */
  owner: string
  /** The turn whose changes were undone, when that is what it was. */
  turnId?: string
  at: number
  files: KeptFile[]
}

let root = ''
/** Those whose files are being put back right now: how they are afterwards is not known yet. */
const underWay = new Set<string>()

export function startFilesBefore(folder: string): void {
  root = folder
  void tidyFilesBefore()
  // An app left open for weeks lets go of them in time too.
  setInterval(() => void tidyFilesBefore(), 6 * 60 * 60_000).unref()
}

const ID = /^\d{13}-[0-9a-f-]{36}$/
const folderOf = (id: string): string => join(root, id)
const mark = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
const gone = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
const remove = (id: string): Promise<void> => rm(folderOf(id), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
const samePath = (one: string, other: string): boolean =>
  one === other || (process.platform !== 'linux' && one.toLowerCase() === other.toLowerCase())

/** What stands at a path: its data, 'none', or 'other' for all that is not a plain file reached through folders alone. */
export async function lookAt(path: string): Promise<{ data: Buffer; mode: number } | 'none' | 'other'> {
  try {
    const found = await lstat(path)
    if (!found.isFile() || !samePath(await realpath(dirname(path)), dirname(path))) return 'other'
    if (found.size > ONE_TIME_BYTES) return 'other'
    return { data: await readFile(path), mode: found.mode & 0o777 }
  } catch (error) {
    if (!gone(error)) return 'other'
  }
  // Not there. Where it would be is still to be a place of its own, not one behind a link.
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    try {
      return samePath(await realpath(dir), dir) ? 'none' : 'other'
    } catch (error) {
      if (!gone(error) || dir === dirname(dir)) return 'other'
    }
  }
}

async function markNow(path: string): Promise<string | null | 'other'> {
  const now = await lookAt(path)
  return now === 'none' ? null : now === 'other' ? 'other' : mark(now.data)
}

/** The files Claude Code can put back in a conversation, from its record; null when that cannot be read or names none. */
export async function claudeTrackedFiles(record: string | null, cwd: string): Promise<string[] | null> {
  if (!record) return null
  const paths = new Set<string>()
  try {
    const folder = await realpath(cwd)
    for await (const line of createInterface({ input: createReadStream(record, 'utf8'), crlfDelay: Infinity })) {
      for (const { path, parent } of claudeTrackedFile(line)) paths.add(parent ? join(parent, basename(path)) : resolve(folder, path))
    }
  } catch {
    return null
  }
  return paths.size ? [...paths] : null
}

/** Written whole beside the old one first: a stop in between leaves the old index. */
async function writeIndex(kept: Kept): Promise<void> {
  const file = join(folderOf(kept.id), 'index.json')
  const data = Buffer.from(JSON.stringify(kept))
  if ((await lookAt(file)) === 'none') await writeWhole(file, data, 0o600)
  else await replaceFile(file, data, null)
}

/**
 * Copies files as they are now, each copy read again before it counts. Nothing of them is changed.
 * `unkept`: those that could not be copied. With any, nothing is kept unless `anyway`.
 */
export async function keepFilesBefore(owner: string, paths: readonly string[], anyway = false, now = Date.now(), turnId?: string): Promise<{ id: string | null; unkept: string[] }> {
  const id = `${now}-${randomUUID()}`
  const files: KeptFile[] = []
  const unkept: string[] = []
  let total = 0
  try {
    await mkdir(root, { recursive: true, mode: 0o700 })
    await mkdir(folderOf(id), { mode: 0o700 })
    for (const path of paths) {
      const found = await lookAt(path)
      if (found === 'none') {
        files.push({ path, before: null, size: 0 })
        continue
      }
      if (found === 'other' || total + found.data.length > ONE_TIME_BYTES) {
        unkept.push(path)
        continue
      }
      const copy = String(files.length)
      const before = mark(found.data)
      try {
        await writeWhole(join(folderOf(id), copy), found.data, 0o600)
        if (mark(await readFile(join(folderOf(id), copy))) !== before) throw new Error('not what was written')
      } catch {
        unkept.push(path)
        continue
      }
      total += found.data.length
      files.push({ path, before, copy, mode: found.mode, size: found.data.length })
    }
    if (unkept.length && !anyway) {
      await remove(id)
      return { id: null, unkept }
    }
    underWay.add(id)
    await writeIndex({ id, owner, ...(turnId ? { turnId } : {}), at: now, files })
    return { id, unkept }
  } catch {
    underWay.delete(id)
    await remove(id)
    return { id: null, unkept: [...paths] }
  }
}

async function readKept(id: string): Promise<Kept | null> {
  if (!ID.test(id)) return null
  try {
    const kept = JSON.parse(await readFile(join(folderOf(id), 'index.json'), 'utf8')) as Kept
    return kept.id === id && typeof kept.owner === 'string' && Array.isArray(kept.files) ? kept : null
  } catch {
    return null
  }
}

/**
 * Once the files were put back: notes how each is now, and lets go of those that did not change.
 * `asLeft`, when given, says whether a file is as the putting back left it: one that is not (an agent
 * wrote it meanwhile) has no mark of after, so bringing it back asks first.
 */
export async function settleFilesBefore(id: string, asLeft?: (paths: string[]) => Promise<ReadonlySet<string>>): Promise<void> {
  try {
    const kept = await readKept(id)
    if (!kept) return
    const changed: { file: KeptFile; after: Awaited<ReturnType<typeof markNow>> }[] = []
    for (const file of kept.files) {
      const after = await markNow(file.path)
      if (after !== file.before) changed.push({ file, after })
    }
    // All at one look: a discard of many files asks Git a few times in all, not for each.
    const marked = changed.filter(({ after }) => after !== 'other').map(({ file }) => file.path)
    const left = asLeft && marked.length ? await asLeft(marked).catch(() => new Set<string>()) : undefined
    const files: KeptFile[] = changed.map(({ file, after }) =>
      after !== 'other' && (!left || left.has(file.path)) ? { ...file, after } : file)
    if (!files.length) return await remove(id)
    await writeIndex({ ...kept, files })
    const copies = new Set(files.map((file) => file.copy))
    for (const { copy } of kept.files) if (copy && !copies.has(copy)) await rm(join(folderOf(id), copy), { force: true })
  } catch {
    // The index as it was still names them all.
  } finally {
    underWay.delete(id)
    await tidyFilesBefore(id)
  }
}

const ids = async (): Promise<string[]> => (await readdir(root).catch(() => [] as string[])).filter((name) => ID.test(name)).sort().reverse()

/** Takes away those past their time, those never finished, and the oldest beyond ALL_BYTES (`spare` stays). */
export async function tidyFilesBefore(spare?: string, now = Date.now()): Promise<void> {
  let total = 0
  for (const id of await ids()) {
    if (underWay.has(id)) continue
    const age = now - Number(id.slice(0, 13))
    const kept = await readKept(id)
    if (!kept) {
      if (age > UNFINISHED_MS) await remove(id)
      continue
    }
    total += kept.files.reduce((sum, file) => sum + file.size, 0)
    if (age > FILES_KEPT_MS || (total > ALL_BYTES && id !== spare)) await remove(id)
  }
}

/** The last files put back for an owner that can still be brought back to how they were; null when none. */
export async function filesBeforeOf(owner: string, now = Date.now()): Promise<FilesBefore | null> {
  for (const id of await ids()) {
    if (underWay.has(id) || now - Number(id.slice(0, 13)) > FILES_KEPT_MS) continue
    const kept = await readKept(id)
    if (kept?.owner === owner) return { id, files: kept.files.map((file) => file.path), ...(kept.turnId ? { turnId: kept.turnId } : {}) }
  }
  return null
}

/** Forgets what was kept for an owner, as its person closed the note. */
export async function dropFilesBefore(owner: string): Promise<void> {
  for (const id of await ids()) if (!underWay.has(id) && (await readKept(id))?.owner === owner) await remove(id)
}

/**
 * Brings the files back to how they were before. When some were changed again since, they are named
 * and nothing is done, unless `over`. One that was not there is moved to the trash.
 */
export async function bringFilesBack(id: string, over: boolean, trash: (path: string) => Promise<void>): Promise<FilesBroughtBack> {
  const kept = underWay.has(id) ? null : await readKept(id)
  if (!kept) return { gone: true }
  if (!over) {
    const changed: string[] = []
    for (const { path, before, after } of kept.files) {
      const now = await markNow(path)
      if (now !== before && now !== after) changed.push(path)
    }
    if (changed.length) return { changed }
  }
  const left: KeptFile[] = []
  for (const file of kept.files) if (!(await bringBack(kept.id, file, trash).catch(() => false))) left.push(file)
  if (!left.length) await remove(id)
  else await writeIndex({ ...kept, files: left }).catch(() => {})
  return { left: left.map((file) => file.path) }
}

async function bringBack(id: string, file: KeptFile, trash: (path: string) => Promise<void>): Promise<boolean> {
  const now = await lookAt(file.path)
  if (now === 'other') return false
  if (file.before === null || !file.copy) {
    if (now !== 'none') await trash(file.path)
    return true
  }
  const data = await readFile(join(folderOf(id), file.copy))
  if (mark(data) !== file.before) return false
  if (now === 'none') {
    await mkdir(dirname(file.path), { recursive: true })
    await writeFile(file.path, data, { flag: 'wx', flush: true })
    if (file.mode !== undefined) await chmod(file.path, file.mode)
    return true
  }
  return mark(now.data) === file.before || (await replaceFile(file.path, data, now.data)) === 'written'
}
