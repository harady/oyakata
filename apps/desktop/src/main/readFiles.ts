// What is read of a session's folder: one folder's rows, what git says of its files, a file's text,
// a search in its text, and an image a document names. Nothing here writes, and nothing is
// Electron's, so that it can run wherever the folder is (see files.ts for the app's own use of it).
// Only the folders of the app's own sessions are looked at, never through a link that leads out.

import { open, opendir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { insidePath, isNetworkPath, mayHoldSecrets, sortEntries, type FolderEntry, type FolderListing, type ImageFile, type OutsideText, type TextFile } from '@oyakata/core'
import { folderOk, gitIn, repoOf, sessionFolderHolding, staysInsideFolder } from './changes'
import { IMAGE_PREVIEW_MAX, imagePreview, isImageData } from './imagePreview'
import { declaredSize } from './imageHeader'
import { LeadsElsewhere, realInside, realPlace } from './drivePath'
import { isLocalPath, sessionPath } from './pathChecks'
import { readBoundedFile } from './readBoundedFile'
import type { FolderTextSearch } from '../shared/api'
import { FILE_PIECE_BYTES, type FilePiece, type FilePieceProblem } from '../shared/farFolderJobs'

/** Most rows one folder shows; a bigger one says there are more. */
const ENTRIES_MAX = 5000

/** One folder of a session's folder (`sub` from its top, `''` for the top), or null when it cannot be read. */
export async function folderEntries(folder: unknown, sub: unknown, most = ENTRIES_MAX): Promise<FolderListing | null> {
  if (!folderOk(folder) || typeof sub !== 'string' || (sub !== '' && !insidePath(sub))) return null
  try {
    // The real folder must be inside the session's: a link on the way could point anywhere.
    const [root, real] = await realInside(folder, join(folder, sub))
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
    return sorted.length > most ? { entries: sorted.slice(0, most), more: true } : { entries: sorted }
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

/** The largest file opened for editing; a larger one opens elsewhere. */
const TEXT_MAX = 5 * 1024 * 1024
/** The largest relative image sent to a Markdown preview. */
const DOCUMENT_IMAGE_MAX = 4 * 1024 * 1024
export const BOM = '﻿'

/**
 * The real path of a file in a session's folder, the file itself a plain file there (through a
 * link too, as long as what it points to is inside the folder), or null.
 */
export async function fileInSession(path: unknown, fromFolder?: string): Promise<string | null> {
  if (typeof path !== 'string') return null
  const folder = fromFolder ?? sessionFolderHolding(path)
  if (!folder || (fromFolder && (!folderOk(fromFolder) || !insidePath(relative(fromFolder, path))))) return null
  try {
    const [root, real] = await realInside(folder, path)
    const inside = relative(root, real)
    if (!inside || !staysInsideFolder(inside)) return null
    return (await stat(real)).isFile() ? real : null
  } catch {
    return null
  }
}

/** Why fileInSession gave nothing: the file is in no session's folder (a link leading out of one too), or it is not a file there. */
async function whyNotInSession(path: unknown): Promise<'outside' | 'unreadable'> {
  if (typeof path !== 'string') return 'unreadable'
  const folder = sessionFolderHolding(path)
  if (!folder) return 'outside'
  try {
    const [root, real] = await realInside(folder, path)
    return staysInsideFolder(relative(root, real)) ? 'unreadable' : 'outside'
  } catch (error) {
    return error instanceof LeadsElsewhere ? 'outside' : 'unreadable'
  }
}

/** A piece of a file of a session's folder, whatever is in it, from `at`: for its download (see farDownload.ts). `word`: the file it is to be, as the first piece said. */
export async function filePiece(path: unknown, at: unknown, word: unknown): Promise<FilePiece | { error: FilePieceProblem }> {
  if (!Number.isSafeInteger(at) || (at as number) < 0) return { error: 'unreadable' }
  const real = await fileInSession(path)
  if (!real) return { error: await whyNotInSession(path) }
  const file = await open(real, 'r').catch(() => null)
  if (!file) return { error: 'unreadable' }
  try {
    const now = await file.stat({ bigint: true })
    if (!now.isFile()) return { error: 'unreadable' }
    const itsWord = `${now.dev}:${now.ino}`
    const size = Number(now.size)
    if (typeof word === 'string' && (word !== itsWord || size <= (at as number))) return { error: 'changed' }
    const buffer = Buffer.alloc(Math.min(FILE_PIECE_BYTES, Math.max(0, size - (at as number))))
    let read = 0
    while (read < buffer.length) {
      const { bytesRead } = await file.read(buffer, read, buffer.length - read, (at as number) + read)
      if (!bytesRead) return { error: 'changed' }
      read += bytesRead
    }
    return { word: itsWord, size, data: buffer.toString('base64') }
  } catch {
    return { error: 'unreadable' }
  } finally {
    await file.close()
  }
}

/** Use the checked real folder on disk, but keep the session's path for tabs and the file tree. */
export interface SessionSubfolder {
  real: string
  path: string
}

export async function sessionSubfolder(folder: unknown, sub: unknown): Promise<SessionSubfolder | null> {
  if (!folderOk(folder) || typeof sub !== 'string' || (sub !== '' && !insidePath(sub)) ||
    sub.split(/[\\/]/).some((part) => part.toLowerCase() === '.git')) return null
  const path = join(folder, sub)
  const [root, real] = await realInside(folder, path)
  const under = relative(root, real)
  return !staysInsideFolder(under) ||
    under.split(sep).some((part) => part.toLowerCase() === '.git') ? null : { real, path }
}

const SEARCH_ENTRY_MAX = 5000
const SEARCH_MATCH_MAX = 100
const SEARCH_FILE_MAX = 256 * 1024
const SEARCH_BYTES_MAX = 16 * 1024 * 1024
const SEARCH_TIME_MS = 5000

/** A literal search over local text files in the chosen folder. Partial results are marked. */
export async function searchFolderText(folder: unknown, sub: unknown, query: unknown): Promise<FolderTextSearch | null> {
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
export async function documentImage(document: unknown, ref: unknown): Promise<string | null> {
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

/** A file's bytes as text (a byte order mark is left on it), or why it is none that is shown. */
function textIn(data: Buffer): { text: string } | { error: 'binary' | 'encoding' } {
  if (data.includes(0)) return { error: 'binary' }
  // Text in another encoding (Shift-JIS, say) would be opened with replacement characters and saved back damaged.
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data) }
  } catch {
    return { error: 'encoding' }
  }
}

/**
 * A session's file as text to edit, with its time on disk (to tell, when it is saved, whether it
 * was changed meanwhile) and whether it starts with a byte order mark (kept on saving). Not a
 * file that is not text, nor a very large one.
 */
export async function readTextFile(path: unknown, fromFolder?: string): Promise<TextFile> {
  const real = await fileInSession(path, fromFolder)
  if (!real) return { error: fromFolder ? 'unreadable' : await whyNotInSession(path) }
  try {
    const found = await stat(real)
    if (found.size > TEXT_MAX) return { error: 'large' }
    const read = textIn(await readFile(real))
    if ('error' in read) return read
    const { text } = read
    return text.startsWith(BOM) ? { text: text.slice(1), mtimeMs: found.mtimeMs, bom: true } : { text, mtimeMs: found.mtimeMs }
  } catch {
    return { error: 'unreadable' }
  }
}

/** An image of a session's folder to show in a tab. `known`: the time on disk of the one shown now, not read again when it is the same. */
export async function readImageFile(path: unknown, known?: unknown): Promise<ImageFile> {
  const real = await fileInSession(path)
  if (!real) return { error: await whyNotInSession(path) }
  try {
    const found = await stat(real)
    if (found.size > IMAGE_PREVIEW_MAX) return { error: 'large' }
    if (found.mtimeMs === known) return {}
    const url = await imagePreview(real)
    return url ? { url, mtimeMs: found.mtimeMs } : { error: 'unreadable' }
  } catch {
    return { error: 'unreadable' }
  }
}

/**
 * One image outside the sessions' folders, asked for by a press in its tab: as when an image a chat
 * names is pressed, a file of this computer only, and one that is an image by what is in it.
 */
export async function readOutsideImage(path: unknown): Promise<ImageFile> {
  if (!isLocalPath(path)) return { error: 'unreadable' }
  try {
    // Where a link leads is looked at before the file: another computer's is never read.
    const real = await realPlace(path)
    if (!real || isNetworkPath(real)) return { error: 'unreadable' }
    const found = await stat(real)
    if (!found.isFile()) return { error: 'unreadable' }
    if (found.size > IMAGE_PREVIEW_MAX) return { error: 'large' }
    const url = await imagePreview(real)
    return url && isImageData(url) ? { url } : { error: 'unreadable' }
  } catch {
    return { error: 'unreadable' }
  }
}

/**
 * One text file outside the sessions' folders, to read only, asked for by a press on its name in a
 * chat (`cwd`: the folder that name is taken from) or in its tab. `known`: where it led when it was
 * asked for; leading elsewhere now, it is not read. `seen`: the stamp of what is shown now, not read
 * again when it is the same. A file of this computer only, as for an image.
 */
export async function readOutsideText(path: unknown, cwd?: unknown, known?: unknown, seen?: unknown): Promise<OutsideText> {
  const named = sessionPath(path, cwd)
  if (!isLocalPath(named)) return { error: 'unreadable' }
  const full = resolve(named)
  try {
    // Where a link leads is looked at before the file: another computer's is never read.
    const real = await realPlace(full)
    // A colon past the drive names another stream of the file.
    if (isNetworkPath(real) || (process.platform === 'win32' && real.indexOf(':', 2) >= 0)) return { error: 'unreadable' }
    if (typeof known === 'string' && real !== known) return { error: 'moved' }
    if (mayHoldSecrets(full) || mayHoldSecrets(real)) return { error: 'hidden' }
    const found = await stat(real)
    if (!found.isFile()) return { error: 'unreadable' }
    if (found.size > TEXT_MAX) return { error: 'large' }
    const stamp = `${found.mtimeMs}:${found.size}`
    if (stamp === seen) return { same: true }
    // A log may grow while it is read: tried once more.
    const data = await readBoundedFile(real, TEXT_MAX) ?? await readBoundedFile(real, TEXT_MAX)
    if (!data) return { error: 'unreadable' }
    if (await realPlace(full) !== real) return { error: 'moved' }
    const read = textIn(data)
    return 'error' in read ? read : { path: full, real, stamp, text: read.text.startsWith(BOM) ? read.text.slice(1) : read.text }
  } catch {
    return { error: 'unreadable' }
  }
}

/** The same for the chat's pictures, as a data URL; null when it is none that the app shows. */
export async function localImage(path: unknown): Promise<string | null> {
  const image = await readOutsideImage(path)
  return 'error' in image ? null : image.url ?? null
}

/** A picture declaring more pixels than this is not given to the page: a small file can declare a huge one. */
const IMAGE_MAX_PIXELS = 40_000_000

/** The size a picture read as a data URL declares; null when it cannot be told. `tooLarge`: not to be given to the page. */
export function pictureSize(url: string): { tooLarge: boolean } | null {
  const size = declaredSize(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
  return size && { tooLarge: size.width * size.height > IMAGE_MAX_PIXELS }
}

/**
 * A picture a reply shows by its path (`cwd`: the session's folder), as a data URL. It is read without
 * anyone asking, so only from inside that folder, where links lead looked at too, and only when it is
 * a picture by what is in it.
 */
export async function replyImage(path: unknown, cwd: unknown): Promise<string | null> {
  if (sessionPath(path, cwd) === null) return null
  const named = await namedFile(path, cwd)
  const url = named && await sessionImage(named)
  if (!url || !isImageData(url)) return null
  return pictureSize(url)?.tooLarge ? null : url
}

/** An image of a session's folder, as a data URL; null when it is none that the app shows. */
export async function sessionImage(path: unknown): Promise<string | null> {
  const real = await fileInSession(path)
  return real && imagePreview(real)
}

/**
 * The whole path of a file named in `from`, a session's folder or one inside it (that of a document
 * with a link, say): `~/` from the home folder, a relative one from `from`. Null unless it is there,
 * whatever is in it, and in that session's folder.
 */
export async function namedFile(path: unknown, from: unknown): Promise<string | null> {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\0\r\n]/.test(path) || typeof from !== 'string') return null
  const folder = folderOk(from) ? from : sessionFolderHolding(from)
  if (!folder) return null
  const full = resolve(from, /^~[\\/]/.test(path) ? join(homedir(), path.slice(2)) : path)
  // By the folder's own spelling: Windows takes a path in any case, and what is compared later is not.
  return !isNetworkPath(full) && await fileInSession(full, folder) ? join(folder, relative(folder, full)) : null
}
