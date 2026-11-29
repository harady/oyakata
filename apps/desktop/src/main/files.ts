// The list of a session's files: one folder's files and folders at a time (read when it is
// opened in the list), what git says of each file, and a watch of the session's folder that
// tells the list to look again when something in it changes. Only read: nothing here writes.
// Like the changes (changes.ts), only the folders of the app's own sessions are looked at, a
// folder is never read through a link, and git runs from outside the folder.

import { watch, type FSWatcher } from 'node:fs'
import { readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { IpcMain, WebContents } from 'electron'
import { insidePath, sortEntries, type FolderEntry, type FolderListing } from '@oyakata/core'
import { folderOk, gitIn, repoOf } from './changes'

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
    if (inside.startsWith('..') || isAbsolute(inside)) return null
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

export function registerFileIpc(ipcMain: IpcMain): void {
  ipcMain.handle('files:list', (_e, folder: unknown, sub: unknown) => folderEntries(folder, sub))
  ipcMain.handle('files:status', (_e, folder: unknown) => folderStatus(folder))
  ipcMain.handle('files:watch', (e, folder: unknown) => watchFolder(folder, e.sender))
  ipcMain.on('files:unwatch', (e, folder: unknown) => unwatchFolder(folder, e.sender))
}
