// A watch of the folders a file list shows, where the files are on another machine. Linux has no
// watch of a whole tree: Node makes one of a watch for every file in it, which for a folder with
// its packages installed is slow to make and may take all that the person's programs share. So only
// the folders that were listed, or hold a file that was opened, are watched there. Windows and
// macOS watch a whole folder as one.

import { watch, type FSWatcher } from 'node:fs'
import { join, sep } from 'node:path'

/** A change is told this long after it, with the ones coming meanwhile. */
export const SETTLE_MS = 250
/**
 * At most one telling this often: an agent building or testing writes and stops again and
 * again, and each telling has the list read its open folders and ask git again.
 */
export const GAP_MS = 2000
/** Folders of one session's folder watched at once, at most. */
const EACH_MAX = 300

interface Shown {
  changed: () => void
  watchers: Map<string, FSWatcher>
  timer: ReturnType<typeof setTimeout> | null
  toldAt: number
}
const shown = new Map<string, Shown>()
/** The folders listed of each, also before it is watched: both are asked at once. */
const noted = new Map<string, Set<string>>()
const wholeTree = process.platform !== 'linux'

/** Whether a change in the folder is one the list shows: not git's own files, but its index and branch. */
export function changeShows(name: string | null): boolean {
  if (!name) return true
  const path = name.split(sep).join('/')
  return !path.startsWith('.git/') || path === '.git/index' || path === '.git/HEAD'
}

function add(folder: string, s: Shown, sub: string): void {
  if (s.watchers.has(sub) || s.watchers.size >= EACH_MAX) return
  let watcher: FSWatcher
  try {
    watcher = watch(join(folder, sub), { recursive: wholeTree, persistent: false })
  } catch {
    return
  }
  s.watchers.set(sub, watcher)
  watcher.on('change', (_kind, name) => {
    if (!changeShows(typeof name === 'string' ? (sub ? `${sub}/${name}` : name) : null) || s.timer) return
    s.timer = setTimeout(() => {
      s.timer = null
      s.toldAt = Date.now()
      s.changed()
    }, Math.max(SETTLE_MS, s.toldAt + GAP_MS - Date.now()))
  })
  // Taken away: listed again, it is watched again.
  watcher.on('error', () => {
    watcher.close()
    if (s.watchers.get(sub) === watcher) s.watchers.delete(sub)
  })
}

/** Calls `changed` when something shown of `folder` changes, until unwatchShown. False when it cannot be watched. */
export function watchShown(folder: string, changed: () => void): boolean {
  close(folder)
  const s: Shown = { changed, watchers: new Map(), timer: null, toldAt: 0 }
  add(folder, s, '')
  if (!s.watchers.size) return false
  shown.set(folder, s)
  // Its index and branch: what git says of the files changes with them.
  if (!wholeTree) for (const sub of ['.git', ...(noted.get(folder) ?? [])]) add(folder, s, sub)
  return true
}

/** A folder in it (`sub` from its top, with `/`) is shown now, or holds a file that is. */
export function noteShown(folder: string, sub: string): void {
  if (wholeTree) return
  const subs = noted.get(folder) ?? new Set()
  if (subs.size < EACH_MAX) noted.set(folder, subs.add(sub))
  const s = shown.get(folder)
  if (s) add(folder, s, sub)
}

export function unwatchShown(folder: string): void {
  noted.delete(folder)
  close(folder)
}

function close(folder: string): void {
  const s = shown.get(folder)
  if (!s) return
  shown.delete(folder)
  if (s.timer) clearTimeout(s.timer)
  for (const watcher of s.watchers.values()) watcher.close()
}
