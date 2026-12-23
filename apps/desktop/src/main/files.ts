// A session's files: one folder's files and folders at a time (read when it is opened in the
// list), what git says of each file, a watch of the session's folder that tells the list to look
// again when something in it changes, and a file read and saved for the editor (written only
// when it is as it was read).
// Like the changes (changes.ts), only the folders of the app's own sessions are looked at, a
// folder is never read through a link, and git runs from outside the folder.

import { constants, watch, type FSWatcher } from 'node:fs'
import { copyFile, cp, lstat, mkdir, open, opendir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { shell, type IpcMain, type WebContents } from 'electron'
import { copyName, insidePath, isNetworkPath, isPdfFile, isProtectedFile, readConflicts, runsWhenOpened, sortEntries, type CopiedIn, type FolderEntry, type FolderListing, type SavedFile, type TextFile } from '@oyakata/core'
import { fileBlame } from './blame'
import { clashIn } from './conflictMarks'
import { writeOver } from './fileInPlace.ts'
import { changeDiff, folderOk, gitIn, repoOf, sessionFolderHolding, staysInsideFolder } from './changes'
import { pastedImageExtension } from './attachments'
import { onItsDrive } from './drivePath'
import { isFullPath } from './pathChecks'
import { readBoundedFile } from './readBoundedFile'
import { isSameEntry } from './sameFile'
import type { ConflictPlaces, CreateFolderEntryReply, FileConflict, FolderTextSearch, RenameFolderEntryReply } from '../shared/api'

/** A local file that could execute when opened is only shown in its folder. */
export function localFileRunsWhenOpened(path: string, mode: number): boolean {
  const runnable = process.platform === 'win32' ? (process.env.PATHEXT ?? '').split(';').filter((ext) => /^\.?\w{1,12}$/.test(ext)) : []
  return runsWhenOpened(path, runnable) || (process.platform !== 'win32' && (mode & 0o111) !== 0)
}

/** Most rows one folder shows; a bigger one says there are more. */
const ENTRIES_MAX = 5000
/** A change is told this long after it, with the ones coming meanwhile. */
const SETTLE_MS = 250
/**
 * At most one telling this often: an agent building or testing writes and stops again and
 * again, and each telling has the list read its open folders and ask git again.
 */
const GAP_MS = 2000
/** Folders watched at once, at most (one per list shown). */
const WATCHES_MAX = 16

/** One folder of a session's folder (`sub` from its top, `''` for the top), or null when it cannot be read. */
export async function folderEntries(folder: unknown, sub: unknown): Promise<FolderListing | null> {
  if (!folderOk(folder) || typeof sub !== 'string' || (sub !== '' && !insidePath(sub))) return null
  try {
    // The real folder must be inside the session's: a link on the way could point anywhere.
    const [root, real] = await Promise.all([realpath(folder), realpath(join(folder, sub))])
    const inside = relative(root, real)
    if (!staysInsideFolder(inside)) return null
    const found = await readdir(real, { withFileTypes: true })
    const entries: FolderEntry[] = []
    for (const d of found) {
      if (d.name === '.git') continue
      if (d.isSymbolicLink()) entries.push({ name: d.name, folder: false, link: true })
      else if (d.isDirectory() || d.isFile()) entries.push({ name: d.name, folder: d.isDirectory() })
    }
    const sorted = sortEntries(entries)
    return sorted.length > ENTRIES_MAX ? { entries: sorted.slice(0, ENTRIES_MAX), more: true } : { entries: sorted }
  } catch {
    return null
  }
}

/**
 * What git says of a session's folder's files: `git status` as it prints it (see parseFileMarks),
 * and where the folder is in its repository. Null outside git.
 */
export async function folderStatus(folder: unknown): Promise<{ out: string; under: string } | null> {
  if (!folderOk(folder)) return null
  const repo = await repoOf(folder)
  if (!repo) return null
  const out = await gitIn(repo, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal', '--ignored=matching'], 15_000)
  if (!out.ok) return null
  return { out: out.out, under: relative(repo.top, folder).split(sep).join('/') }
}

interface Watch {
  watcher: FSWatcher
  /** The pages that asked, each told when something changes. */
  pages: Set<WebContents>
  timer: ReturnType<typeof setTimeout> | null
  /** When it was last told. */
  toldAt: number
}
const watches = new Map<string, Watch>()

/** Whether a change in the folder is one the list shows: not git's own files, but its index and branch. */
function shown(name: string | null): boolean {
  if (!name) return true
  const path = name.split(sep).join('/')
  return !path.startsWith('.git/') || path === '.git/index' || path === '.git/HEAD'
}

function tell(folder: string): void {
  const w = watches.get(folder)
  if (!w) return
  w.timer = null
  w.toldAt = Date.now()
  for (const page of w.pages) if (!page.isDestroyed()) page.send('files:changed', folder)
}

function drop(folder: string, page: WebContents): void {
  const w = watches.get(folder)
  if (!w) return
  w.pages.delete(page)
  if (w.pages.size) return
  w.watcher.close()
  if (w.timer) clearTimeout(w.timer)
  watches.delete(folder)
}

/** Pages whose closing ends their watches (each hooked once). */
const hooked = new WeakSet<WebContents>()

/** Tells the page when something in a session's folder changes, until it says it no longer shows it. */
export function watchFolder(folder: unknown, page: WebContents): boolean {
  if (!folderOk(folder)) return false
  if (!hooked.has(page)) {
    hooked.add(page)
    page.once('destroyed', () => {
      for (const f of [...watches.keys()]) drop(f, page)
    })
  }
  const had = watches.get(folder)
  if (had) {
    had.pages.add(page)
    return true
  }
  if (watches.size >= WATCHES_MAX) return false
  let watcher: FSWatcher
  try {
    // The system tells of the changes (no looking every so often), in the whole folder.
    watcher = watch(folder, { recursive: true, persistent: false })
  } catch {
    return false
  }
  const w: Watch = { watcher, pages: new Set([page]), timer: null, toldAt: 0 }
  watches.set(folder, w)
  watcher.on('change', (_kind, name) => {
    if (!shown(typeof name === 'string' ? name : null)) return
    // One telling on its way takes this change too.
    if (w.timer) return
    w.timer = setTimeout(() => tell(folder), Math.max(SETTLE_MS, w.toldAt + GAP_MS - Date.now()))
  })
  // The folder taken away: told once more (the list shows it is gone), then no longer watched.
  watcher.on('error', () => {
    tell(folder)
    for (const p of [...w.pages]) drop(folder, p)
  })
  return true
}

export function unwatchFolder(folder: unknown, page: WebContents): void {
  if (typeof folder === 'string') drop(folder, page)
}

/** The largest file opened for editing; a larger one opens elsewhere. */
const TEXT_MAX = 5 * 1024 * 1024
/** The largest relative image sent to a Markdown preview. */
const DOCUMENT_IMAGE_MAX = 4 * 1024 * 1024
const BOM = '﻿'
/** The largest image put beside a Markdown file from a drop or a paste. */
const ADDED_IMAGE_MAX = 20 * 1024 * 1024
const ADDED_IMAGE_TYPES = /\.(?:png|jpe?g|gif|webp|svg)$/i

/**
 * The real path of a file in a session's folder, the file itself a plain file there (through a
 * link too, as long as what it points to is inside the folder), or null.
 */
async function fileInSession(path: unknown, fromFolder?: string): Promise<string | null> {
  if (typeof path !== 'string') return null
  const folder = fromFolder ?? sessionFolderHolding(path)
  if (!folder || (fromFolder && (!folderOk(fromFolder) || !insidePath(relative(fromFolder, path))))) return null
  try {
    const [root, real] = await Promise.all([realpath(folder), realpath(path)])
    const inside = relative(root, real)
    if (!inside || !staysInsideFolder(inside)) return null
    return (await stat(real)).isFile() ? real : null
  } catch {
    return null
  }
}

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
    const [root, parent] = await Promise.all([realpath(folder), realpath(dirname(path))])
    const inside = relative(root, parent)
    if (inside && !staysInsideFolder(inside)) return null
    return (await stat(parent)).isDirectory() ? join(parent, basename(path)) : null
  } catch {
    return null
  }
}

/** A diff names a file from the repository root; open only a live file in this session's folder. */
export async function changeFilePath(folder: unknown, path: unknown): Promise<string | null> {
  if (!folderOk(folder) || typeof path !== 'string' || !insidePath(path)) return null
  const repo = await repoOf(folder)
  if (!repo) return null
  const file = join(repo.top, path)
  return await fileInSession(file, folder) ? file : null
}

async function fileEditorDiff(path: unknown) {
  if (typeof path !== 'string') return null
  const folder = sessionFolderHolding(path)
  if (!folder || !await fileInSession(path, folder)) return null
  const repo = await repoOf(folder)
  return repo ? changeDiff(folder, 'uncommitted', relative(repo.top, path).split(sep).join('/')) : null
}

/** Whether Git still calls an open file unmerged, and what its two sides are. */
export async function fileConflict(path: unknown): Promise<FileConflict | null> {
  if (typeof path !== 'string') return null
  const session = sessionFolderHolding(path)
  if (!session || !await fileInSession(path, session)) return null
  const repo = await repoOf(dirname(path))
  // A repository inside the session's folder is staged as itself.
  const folder = repo && folderOk(repo.top) ? repo.top : session
  if (!repo || (await repoOf(folder))?.top !== repo.top) return null
  const file = relative(repo.top, path).split(sep).join('/')
  const sides = await clashIn(repo, file)
  return sides && { folder, file, ...sides }
}

/** How many places of a file that clashed are left to choose in, and where the first is; null when it has none that can be. */
export async function conflictPlaces(folder: unknown, path: unknown): Promise<ConflictPlaces | null> {
  const file = await changeFilePath(folder, path)
  // Settings that change how an agent runs are only shown in the editor.
  if (!file || isProtectedFile(file)) return null
  const read = await readTextFile(file)
  if ('error' in read) return null
  const { places } = readConflicts(read.text.split(/\r\n|\r|\n/))
  return places.length ? { path: file, count: places.length, line: places[0]!.start } : null
}

async function fileEditorBlame(path: unknown) {
  if (typeof path !== 'string') return null
  const folder = sessionFolderHolding(path)
  if (!folder || !await fileInSession(path, folder)) return null
  const repo = await repoOf(folder)
  return repo ? fileBlame(folder, relative(repo.top, path).split(sep).join('/')) : null
}

/** Use the checked real folder on disk, but keep the session's path for tabs and the file tree. */
interface SessionSubfolder {
  real: string
  path: string
}

async function sessionSubfolder(folder: unknown, sub: unknown): Promise<SessionSubfolder | null> {
  if (!folderOk(folder) || typeof sub !== 'string' || (sub !== '' && !insidePath(sub)) ||
    sub.split(/[\\/]/).some((part) => part.toLowerCase() === '.git')) return null
  const path = join(folder, sub)
  const [root, real] = await Promise.all([realpath(folder), realpath(path)])
  const under = relative(root, real)
  return !staysInsideFolder(under) ||
    under.split(sep).some((part) => part.toLowerCase() === '.git') ? null : { real, path }
}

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
async function existingEntry(folder: unknown, path: unknown): Promise<{ parent: SessionSubfolder; name: string; full: string } | null> {
  if (typeof path !== 'string' || !path || !insidePath(path)) return null
  const parts = path.split('/')
  const name = parts.pop()!
  if (!name || name.toLowerCase() === '.git') return null
  const parent = await sessionSubfolder(folder, parts.join('/'))
  if (!parent) return null
  const full = join(parent.real, name)
  return await lstat(full).then(() => true, () => false) ? { parent, name, full } : null
}

/** Gives an entry another name, in the same folder, never over one that is there. */
async function renameFolderEntry(folder: unknown, path: unknown, name: unknown): Promise<RenameFolderEntryReply> {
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
    const there = await lstat(to, { bigint: true }).catch(() => null)
    // Another entry on that name (a file system that tells the letters' case apart can hold both) is never replaced.
    if (there && !(sameEntry && isSameEntry(there, await lstat(entry.full, { bigint: true })))) return { error: 'exists' }
    await rename(entry.full, to)
    return { path: renamed }
  } catch {
    return { error: 'unavailable' }
  }
}

/** Moves an entry to the trash (never deletes it for good). */
async function trashFolderEntry(folder: unknown, path: unknown): Promise<boolean> {
  try {
    const entry = await existingEntry(folder, path)
    if (!entry) return false
    await shell.trashItem(entry.full)
    return true
  } catch {
    return false
  }
}

/** Create only one entry, with exclusive creation even if the name is claimed in the meantime. */
async function createFolderEntry(folder: unknown, sub: unknown, name: unknown, directory: unknown): Promise<CreateFolderEntryReply> {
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

const SEARCH_ENTRY_MAX = 5000
const SEARCH_MATCH_MAX = 100
const SEARCH_FILE_MAX = 256 * 1024
const SEARCH_BYTES_MAX = 16 * 1024 * 1024
const SEARCH_TIME_MS = 5000

/** A literal search over local text files in the chosen folder. Partial results are marked. */
async function searchFolderText(folder: unknown, sub: unknown, query: unknown): Promise<FolderTextSearch | null> {
  if (typeof query !== 'string' || !query.trim() || query.length > 200 || /[\r\n\0]/.test(query)) return null
  try {
    const base = await sessionSubfolder(folder, sub)
    if (!base) return null
    const root = base.real
    const term = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
    const deadline = performance.now() + SEARCH_TIME_MS
    const matches: FolderTextSearch['matches'] = []
    let entries = 0
    let bytes = 0
    let limited = false
    const pending = [root]
    while (pending.length) {
      if (performance.now() >= deadline) return { matches, limited: true }
      const dir = pending.pop()!
      if (await realpath(dir).catch(() => null) !== dir) continue
      const scan = await opendir(dir).catch(() => null)
      if (!scan && dir === root) return null
      if (!scan) continue
      for await (const entry of scan) {
        if (++entries > SEARCH_ENTRY_MAX || bytes >= SEARCH_BYTES_MAX || performance.now() >= deadline) return { matches, limited: true }
        if (entry.isSymbolicLink() || ['.git', 'node_modules'].includes(entry.name.toLowerCase())) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
          pending.push(path)
          continue
        }
        if (!entry.isFile() || await realpath(path).catch(() => null) !== path) continue
        const data = await readBoundedFile(path, Math.min(SEARCH_FILE_MAX, SEARCH_BYTES_MAX - bytes)).catch(() => null)
        if (!data) { limited = true; continue }
        bytes += data.length
        if (data.includes(0)) continue
        const text = data.toString('utf8')
        if (text.includes('\uFFFD')) continue
        const lines = text.split(/\r?\n/)
        const name = relative(root, path).split(sep).join('/')
        for (const [index, line] of lines.entries()) {
          const hit = term.exec(line)
          if (!hit) continue
          const start = Math.max(0, hit.index - 48)
          matches.push({ path: join(base.path, name), relative: name, line: index + 1, column: hit.index + 1,
            preview: (start ? '…' : '') + line.slice(start, start + 160) + (start + 160 < line.length ? '…' : '') })
          if (matches.length >= SEARCH_MATCH_MAX) return { matches, limited: true }
        }
      }
    }
    return { matches, limited }
  } catch {
    return null
  }
}

/** A Markdown image relative to its document, read only inside the same session folder. */
async function documentImage(document: unknown, ref: unknown): Promise<string | null> {
  if (typeof document !== 'string' || typeof ref !== 'string' || !ref || /^[\\/]|[:\0]/.test(ref)) return null
  const folder = sessionFolderHolding(document)
  if (!folder) return null
  const path = resolve(dirname(document), ref)
  if (!insidePath(relative(folder, path).split(sep).join('/'))) return null
  const real = await fileInSession(path)
  if (!real || !insidePath(relative(await realpath(folder), real).split(sep).join('/'))) return null
  const types: Record<string, string> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif', '.svg': 'svg+xml' }
  const type = types[extname(real).toLowerCase()]
  if (!type) return null

  const data = await readBoundedFile(real, DOCUMENT_IMAGE_MAX)
  return data === null ? null : 'data:image/' + type + ';base64,' + data.toString('base64')
}

/** A path as a Markdown link destination: spaces and brackets would end it. */
const markdownDestination = (path: string) => path.split(sep)
  .map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))).join('/')

/**
 * Puts an image dropped or pasted into a Markdown file beside that file, and returns the link to it
 * from there (null when it could not be). Nothing is written over: a name taken gets the name file
 * managers give a copy. An image already under the file's folder is linked where it is.
 */
export async function addDocumentImage(document: unknown, source: unknown): Promise<string | null> {
  const real = await fileInSession(document)
  if (!real || !/\.(?:md|markdown|mdown|mkd)$/i.test(real) || !source || typeof source !== 'object') return null
  const dir = dirname(real)
  const { path, data, mime } = source as Record<string, unknown>
  let name: string
  if (isFullPath(path)) {
    const found = await stat(path)
    if (!found.isFile() || found.size > ADDED_IMAGE_MAX || !ADDED_IMAGE_TYPES.test(path)) return null
    const inside = relative(dir, await realpath(path))
    if (staysInsideFolder(inside)) return markdownDestination(inside)
    name = basename(path)
  } else {
    const extension = pastedImageExtension(mime)
    if (!extension || !(data instanceof Uint8Array) || !data.byteLength || data.byteLength > ADDED_IMAGE_MAX) return null
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
    name = `pasted-${stamp}.${extension}`
  }
  for (let n = 0; n < 1000; n++) {
    const target = join(dir, copyName(name, n))
    try {
      if (isFullPath(path)) await copyFile(path, target, constants.COPYFILE_EXCL)
      else await writeFile(target, data as Uint8Array, { flag: 'wx' })
      return markdownDestination(copyName(name, n))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null
    }
  }
  return null
}

/** A local PDF in a session's folder, to open in the sandboxed browser. */
export async function sessionPdfUrl(path: string | null): Promise<string | null> {
  if (!path || !isPdfFile(path)) return null
  const found = await fileInSession(path)
  const real = found && await onItsDrive(path, found)
  if (!real || isNetworkPath(real) || !isPdfFile(real)) return null
  try {
    const file = await open(real, 'r')
    try {
      const header = Buffer.alloc(1024)
      const { bytesRead } = await file.read(header, 0, header.length, 0)
      return header.subarray(0, bytesRead).includes('%PDF-') ? pathToFileURL(real).href : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/**
 * A session's file as text to edit, with its time on disk (to tell, when it is saved, whether it
 * was changed meanwhile) and whether it starts with a byte order mark (kept on saving). Not a
 * file that is not text, nor a very large one.
 */
export async function readTextFile(path: unknown, fromFolder?: string): Promise<TextFile> {
  const real = await fileInSession(path, fromFolder)
  if (!real) return { error: 'unreadable' }
  try {
    const found = await stat(real)
    if (found.size > TEXT_MAX) return { error: 'large' }
    const data = await readFile(real)
    if (data.includes(0)) return { error: 'binary' }
    // Text in another encoding (Shift-JIS, say) would be opened with replacement characters and saved back damaged.
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
    } catch {
      return { error: 'encoding' }
    }
    return text.startsWith(BOM) ? { text: text.slice(1), mtimeMs: found.mtimeMs, bom: true } : { text, mtimeMs: found.mtimeMs }
  } catch {
    return { error: 'unreadable' }
  }
}

/** A file the chat names and the editor can read within the chat's own session folder. */
export async function chatEditorPath(path: string | null, folder: unknown): Promise<string | null> {
  if (!path || typeof folder !== 'string' || !isAbsolute(path)) return null
  const full = resolve(path)
  return 'error' in await readTextFile(full, folder) ? null : full
}

/**
 * Saves a session's file, only when its text is still `expected` (as the editor last saved or
 * read it): changed on disk meanwhile (an agent wrote it), it is not written and says so. Its
 * text, not its time on disk: a time read just as an agent wrote is the agent's. `expected` null
 * writes it all the same (the person chose to overwrite).
 */
export async function writeTextFile(path: unknown, text: unknown, expected: unknown, bom: unknown, anew: unknown = false): Promise<SavedFile> {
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
    // Read and compared here, right before writing, with no step back to the page in between: an
    // agent writing the file while the page waited on the disk is never written over.
    if (expected !== null) {
      const now = await readFile(real)
      if (!now.equals(Buffer.from(bom === true ? BOM + expected : expected, 'utf8'))) return { error: 'changed', mtimeMs: (await stat(real)).mtimeMs }
    }
    await writeOver(real, Buffer.from(bom === true ? BOM + text : text, 'utf8'))
    return { mtimeMs: (await stat(real)).mtimeMs }
  } catch {
    return { error: 'failed' }
  }
}

/** Files and folders dropped into one copy at a time, at most. */
const COPY_IN_MAX = 200

/** Whether there is a link anywhere in a folder (its copy would point who knows where). */
async function holdsLink(dir: string): Promise<boolean> {
  const found = await readdir(dir, { withFileTypes: true, recursive: true })
  return found.some((d) => d.isSymbolicLink())
}

/**
 * Copies files and folders dropped from the file manager into a folder of a session's folder
 * (`sub` from its top, `''` for the top). Nothing there is written over: a name taken gets the
 * name file managers give a copy (copyName). A link, or a folder with one in it, is not copied,
 * nor a folder into itself. Null when the folder is not one of a session's.
 */
export async function copyIntoFolder(folder: unknown, sub: unknown, sources: unknown): Promise<CopiedIn | null> {
  if (!folderOk(folder) || typeof sub !== 'string' || (sub !== '' && !insidePath(sub))) return null
  if (!Array.isArray(sources) || !sources.length || sources.length > COPY_IN_MAX || !sources.every(isFullPath)) return null
  let dest: string
  try {
    // The real folder must be inside the session's: a link on the way could point anywhere.
    const [root, real] = await Promise.all([realpath(folder), realpath(join(folder, sub))])
    const inside = relative(root, real)
    if (!staysInsideFolder(inside) || !(await stat(real)).isDirectory()) return null
    dest = real
  } catch {
    return null
  }
  const taken = async (name: string) =>
    lstat(join(dest, name)).then(
      () => true,
      () => false,
    )
  const result: CopiedIn = { copied: [], skipped: [] }
  for (const source of sources as string[]) {
    const name = basename(source)
    try {
      const found = await lstat(source)
      if (found.isSymbolicLink()) {
        result.skipped.push({ name, why: 'link' })
        continue
      }
      if (found.isDirectory()) {
        const from = relative(await realpath(source), dest)
        if (staysInsideFolder(from)) {
          result.skipped.push({ name, why: 'inside' })
          continue
        }
        if (await holdsLink(source)) {
          result.skipped.push({ name, why: 'link' })
          continue
        }
      } else if (!found.isFile()) {
        result.skipped.push({ name, why: 'failed' })
        continue
      }
      let n = 0
      while ((await taken(copyName(name, n))) && n < 10_000) n++
      const target = join(dest, copyName(name, n))
      // Never over anything: the copy fails rather than write over a file that came meanwhile.
      if (found.isDirectory()) await cp(source, target, { recursive: true, errorOnExist: true, force: false })
      else await copyFile(source, target, constants.COPYFILE_EXCL)
      result.copied.push({ name: copyName(name, n), renamed: n > 0 })
    } catch {
      result.skipped.push({ name, why: 'failed' })
    }
  }
  return result
}

export function registerFileIpc(ipcMain: IpcMain): void {
  ipcMain.handle('files:copyIn', (_e, folder: unknown, sub: unknown, sources: unknown) => copyIntoFolder(folder, sub, sources))
  ipcMain.handle('files:document-image', (_e, document: unknown, ref: unknown) => documentImage(document, ref).catch(() => null))
  ipcMain.handle('files:add-image', (_e, document: unknown, source: unknown) => addDocumentImage(document, source).catch(() => null))
  ipcMain.handle('files:read', (_e, path: unknown) => readTextFile(path))
  ipcMain.handle('files:change-path', (_e, folder: unknown, path: unknown) => changeFilePath(folder, path))
  ipcMain.handle('files:editor-diff', (_e, path) => fileEditorDiff(path))
  ipcMain.handle('files:conflict', (_e, path) => fileConflict(path))
  ipcMain.handle('changes:conflict-places', (_e, folder, path) => conflictPlaces(folder, path))
  ipcMain.handle('files:editor-blame', (_e, path) => fileEditorBlame(path))
  ipcMain.handle('files:create-entry', (_e, folder, sub, name, directory) => createFolderEntry(folder, sub, name, directory))
  ipcMain.handle('files:rename-entry', (_e, folder, path, name) => renameFolderEntry(folder, path, name))
  ipcMain.handle('files:trash-entry', (_e, folder, path) => trashFolderEntry(folder, path))
  ipcMain.handle('files:find-text', (_e, folder, sub, query) => searchFolderText(folder, sub, query))
  ipcMain.handle('files:write', (_e, path: unknown, text: unknown, expected: unknown, bom: unknown, anew: unknown) => writeTextFile(path, text, expected, bom, anew))
  ipcMain.handle('files:list', (_e, folder: unknown, sub: unknown) => folderEntries(folder, sub))
  ipcMain.handle('files:status', (_e, folder: unknown) => folderStatus(folder))
  ipcMain.handle('files:watch', (e, folder: unknown) => watchFolder(folder, e.sender))
  ipcMain.on('files:unwatch', (e, folder: unknown) => unwatchFolder(folder, e.sender))
}
