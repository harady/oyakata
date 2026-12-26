// The list of a session's files: what git says of each one, read once for the whole folder,
// and how a file or a folder of the list is marked from it.

/** What git says of a file, as the list marks it. */
export type FileMark = 'conflict' | 'modified' | 'added' | 'deleted' | 'untracked' | 'ignored'

/** One file or folder of a folder, as the list shows it. */
export interface FolderEntry {
  name: string
  /** A folder that can be opened in the list. A link is never one: it could point anywhere. */
  folder: boolean
  /** A link (shown, never followed). */
  link?: boolean
}

/**
 * A file read to edit: its text and its time on disk, or why it was not (not text, too large, or
 * a file that cannot be read; `outside`: it is in no session's folder; `apart`: it is on a machine not connected to).
 */
export type TextFile = { text: string; mtimeMs: number; bom?: true } | { error: 'binary' | 'encoding' | 'large' | 'outside' | 'unreadable' | 'apart' }

/**
 * A text file outside the sessions' folders, once the person asked to read it: its whole path and
 * where that really leads, or why not (`hidden`: it may hold passwords or keys; `moved`: it leads
 * to another file than the one asked for). `stamp` tells one state of the file from another; `same`:
 * it is still the one known.
 */
export type OutsideText = { path: string; real: string; stamp: string; text: string } | { same: true } | { error: 'binary' | 'encoding' | 'large' | 'hidden' | 'moved' | 'unreadable' }

/** An image file to show, as a data URL with its time on disk (no `url`: it is still the one known), or why not. */
export type ImageFile = { url?: string; mtimeMs?: number } | { error: 'large' | 'outside' | 'unreadable' | 'apart' }

/** A file saved (its new time on disk), or not: changed on disk since it was read, or it failed. */
/** `missing`: the file is no longer on disk, and is written anew only when asked to (with no text expected there).
 * `apart`: it is on another machine that is not reached, or was cut off before it said whether it was saved. */
export type SavedFile = { mtimeMs: number } | { error: 'changed'; mtimeMs: number } | { error: 'missing' } | { error: 'failed' } | { error: 'apart' }

/** One folder's rows; `more` when it has more than the list shows. */
export interface FolderListing {
  entries: FolderEntry[]
  more?: true
}

/** The folder is on another machine, which the app is not connected to now. */
export interface FolderApart {
  apart: true
}

/** The marks of a folder's files, read from git once, to look up for each row. */
export interface FileMarks {
  /** A file's own mark, by its path from the folder's top (with `/`). */
  files: Map<string, FileMark>
  /** Folders git reports as a whole (all new, or all ignored), by their path; `''` is the listed folder itself. */
  wholeFolders: Map<string, FileMark>
  /** For a folder with changed files in it, the mark that matters most of them. */
  within: Map<string, FileMark>
}

/** Which mark a folder shows when several of its files have one: the one to look at first. */
const WEIGHT: Record<FileMark, number> = { conflict: 5, modified: 4, added: 3, untracked: 3, deleted: 2, ignored: 0 }

const CONFLICT = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/** The mark of one line of `git status --porcelain=v1`: its two letters. */
function markOf(xy: string): FileMark | null {
  if (xy === '??') return 'untracked'
  if (xy === '!!') return 'ignored'
  if (CONFLICT.has(xy)) return 'conflict'
  if (xy.includes('A')) return 'added'
  if (xy.includes('D')) return 'deleted'
  if (/[MRCT]/.test(xy)) return 'modified'
  return null
}

/**
 * Reads `git status --porcelain=v1 -z --no-renames --untracked-files=normal --ignored=matching`:
 * each file with a change, and the folders git reports as a whole (new or ignored) as `path/`.
 * Paths are from the repository's top; `under` is the listed folder's place in it (`''` for the
 * top), and the marks are of its files, from it.
 */
export function parseFileMarks(out: string, under = ''): FileMarks {
  const marks: FileMarks = { files: new Map(), wholeFolders: new Map(), within: new Map() }
  const prefix = under ? `${under.replace(/\/$/, '')}/` : ''
  for (const line of out.split('\0')) {
    if (line.length < 4) continue
    const mark = markOf(line.slice(0, 2))
    let path = line.slice(3)
    if (!mark || !path) continue
    if (prefix) {
      // A folder reported as a whole that holds the listed one: all of it is so.
      if (path.endsWith('/') && prefix.startsWith(path)) {
        // An ignored folder in a new one is listed after it: the outer one's mark stays, as for a row (markFor).
        if (!marks.wholeFolders.has('')) marks.wholeFolders.set('', mark)
        continue
      }
      if (!path.startsWith(prefix)) continue
      path = path.slice(prefix.length)
      if (!path) continue
    }
    if (path.endsWith('/')) marks.wholeFolders.set(path.slice(0, -1), mark)
    else marks.files.set(path, mark)
    // An ignored file does not make its folders look changed.
    if (mark === 'ignored') continue
    const parts = path.replace(/\/$/, '').split('/')
    for (let i = 1; i < parts.length + (path.endsWith('/') ? 1 : 0); i++) {
      const folder = parts.slice(0, i).join('/')
      const had = marks.within.get(folder)
      if (!had || WEIGHT[mark] > WEIGHT[had]) marks.within.set(folder, mark)
    }
  }
  return marks
}

/** The mark a row of the list shows: its own, its folder's as a whole, or (a folder) its files'. */
export function markFor(marks: FileMarks, path: string, folder: boolean): FileMark | null {
  const own = marks.files.get(path)
  if (own) return own
  // Asked of the row's own folders, not of every folder marked: a large repository can have tens of thousands ignored.
  if (marks.wholeFolders.size) {
    for (let end = 0; end >= 0; end = path.indexOf('/', end + 1)) {
      const whole = marks.wholeFolders.get(path.slice(0, end))
      if (whole) return whole
    }
    const whole = marks.wholeFolders.get(path)
    if (whole) return whole
  }
  return folder ? (marks.within.get(path) ?? null) : null
}

/** Folders first, then files, each by name as people sort them (a2 before a10, case aside). */
export function sortEntries(entries: FolderEntry[]): FolderEntry[] {
  const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  return [...entries].sort((a, b) => (a.folder === b.folder ? byName.compare(a.name, b.name) : a.folder ? -1 : 1))
}

/**
 * The name a file or folder copied in takes when its own is taken: the nth copy is
 * `name copy.ext`, then `name copy 2.ext`, as file managers name copies. A name that starts with
 * its only dot (`.env`) keeps it whole.
 */
export function copyName(name: string, n: number): string {
  if (n < 1) return name
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  return n === 1 ? `${stem} copy${ext}` : `${stem} copy ${n}${ext}`
}

/** What dropping files and folders into a session's folder did. */
export interface CopiedIn {
  /** Each one copied in, by the name it took there. */
  copied: { name: string; renamed: boolean }[]
  /** Those not copied: a link (or a folder with one in it), a folder dropped into itself, or one that could not be copied. */
  skipped: { name: string; why: 'link' | 'inside' | 'failed' }[]
}
