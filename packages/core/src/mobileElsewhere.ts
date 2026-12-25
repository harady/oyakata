// What another machine answered of a session's folder, before any of it goes to a phone. That
// machine leaves out secrets itself, so that they are not even sent to this computer. But its answer is
// not taken at its word: only names, text and pictures pass, of the sizes a phone is sent, and what is
// kept from a phone is left out here again.

import { insidePath, type BranchChanges, type BranchFile } from './branchChanges.ts'
import type { DiffLine, RecordedPatch } from './fileChanges.ts'
import { MOBILE_FILE_IMAGE_BYTES, MOBILE_FILE_TEXT_BYTES, MOBILE_FOLDER_MOST, phoneImageType, phoneNameHidden, type MobileFile, type MobileFileNone, type MobileFolder } from './mobileFiles.ts'

/** The most files of one group taken from an answer; a phone lists fewer. */
const FILES_MOST = 20_000
const LINES_MOST = 100_000

const record = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null)
const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/**
 * Whether Windows could read a path as another one than it says: a stream of a file (`a:b`), a dot or
 * space at the end that it drops, or a short name (`ENV~1`). Such a path is not asked for on a Windows machine.
 */
export function windowsReadsOtherwise(path: string): boolean {
  return path.split(/[\\/]/).some((part) => part.includes(':') || /[. ]$/.test(part) || /~\d/.test(part))
}

/** A folder's rows as that machine gave them; null when it gave none. */
export function folderFromElsewhere(raw: unknown): MobileFolder | null {
  const entries = record(raw)?.entries
  if (!Array.isArray(entries)) return null
  const good = entries.slice(0, MOBILE_FOLDER_MOST).flatMap((e: unknown) => {
    const entry = record(e)
    const name = entry?.name
    if (typeof name !== 'string' || !name || name.length > 1024 || name === '.' || name === '..' || /[\\/\0]/.test(name) || phoneNameHidden(name)) return []
    return [{ name, folder: entry!.folder === true }]
  })
  return { entries: good, ...(entries.length > MOBILE_FOLDER_MOST || record(raw)!.more === true ? { more: true as const } : {}) }
}

const NONE: readonly MobileFileNone[] = ['hidden', 'binary', 'large', 'missing']

/** The file `path` as that machine gave it; null when it is not what was asked for. What kind of file it is, its name says. */
export function fileFromElsewhere(raw: unknown, path: string): MobileFile | null {
  const file = record(raw)
  if (!file) return null
  if (file.kind === 'none') return { kind: 'none', why: NONE.find((why) => why === file.why) ?? 'missing' }
  const mime = phoneImageType(path)
  if (mime) {
    const { data } = file
    if (file.kind !== 'image' || typeof data !== 'string' || data.length > Math.ceil(MOBILE_FILE_IMAGE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null
    return { kind: 'image', mime, data }
  }
  const { text } = file
  if (file.kind !== 'text' || typeof text !== 'string' || text.length > MOBILE_FILE_TEXT_BYTES || new TextEncoder().encode(text).length > MOBILE_FILE_TEXT_BYTES) return null
  return { kind: 'text', text, size: count(file.size), ...(file.cut === true ? { cut: true as const } : {}) }
}

function filesFrom(raw: unknown): BranchFile[] | null {
  if (!Array.isArray(raw)) return null
  return raw.slice(0, FILES_MOST).flatMap((f: unknown) => {
    const file = record(f)
    if (!file || typeof file.path !== 'string' || !insidePath(file.path)) return []
    const { oldPath } = file
    if (oldPath !== undefined && (typeof oldPath !== 'string' || !insidePath(oldPath))) return []
    return [{
      path: file.path,
      ...(oldPath !== undefined ? { oldPath } : {}),
      added: count(file.added),
      removed: count(file.removed),
      ...(file.binary === true ? { binary: true as const } : {}),
      ...(file.uncounted === true ? { uncounted: true as const } : {}),
      ...(file.untracked === true ? { untracked: true as const } : {}),
      ...(file.created === true ? { created: true as const } : {}),
    }]
  })
}

/** The changes as that machine gave them; null when it gave none. */
export function changesFromElsewhere(raw: unknown): BranchChanges | null {
  const changes = record(raw)
  const uncommitted = filesFrom(changes?.uncommitted)
  const committed = filesFrom(changes?.committed)
  if (!changes || !uncommitted || !committed) return null
  return {
    uncommitted,
    committed,
    base: typeof changes.base === 'string' ? changes.base.slice(0, 300) : null,
    ...(changes.more === true ? { more: true as const } : {}),
    ...(changes.unread === true ? { unread: true as const } : {}),
    ...(changes.untrusted === true ? { untrusted: true as const } : {}),
    ...(changes.outside === true ? { outside: true as const } : {}),
  }
}

const LINE_KINDS: readonly DiffLine['kind'][] = ['add', 'del', 'ctx', 'gap']

/** One file's diff as that machine gave it; null when it gave none. */
export function patchFromElsewhere(raw: unknown): RecordedPatch | null {
  const patch = record(raw)
  if (!patch || !Array.isArray(patch.lines)) return null
  const lines = patch.lines.slice(0, LINES_MOST).flatMap((l: unknown): DiffLine[] => {
    const line = record(l)
    const kind = LINE_KINDS.find((k) => k === line?.kind)
    if (!line || !kind || typeof line.text !== 'string') return []
    return [{ kind, text: line.text, ...(count(line.oldNo) ? { oldNo: count(line.oldNo) } : {}), ...(count(line.newNo) ? { newNo: count(line.newNo) } : {}) }]
  })
  return { lines, added: count(patch.added), removed: count(patch.removed) }
}
