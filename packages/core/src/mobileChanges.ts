// What a session's folder has changed, as a phone reads it (see mobile.ts): the files, with the
// lines added and removed, and one file's diff when it is opened. It is what the Changes panel on
// the computer shows (see branchChanges.ts), only to read, and cut to what a phone can use: the
// rest is said to be there, not sent.

import { changeTotals, insidePath, type BranchChanges, type BranchFile, type ChangeGroup } from './branchChanges.ts'
import type { DiffLine, RecordedPatch } from './fileChanges.ts'

/** The most files listed of each group. */
export const PHONE_FILES_MAX = 300
/** The most of one line that is sent, in characters (a minified file has all of itself in one). */
export const PHONE_LINE_MAX = 2_000
/** The most of one file's diff that is sent, in characters. */
export const PHONE_DIFF_MAX = 200_000

/** The changes of a session's folder for a phone: the first files of each group, and how much there is in all. */
export interface MobileChanges extends BranchChanges {
  /** Over every file, listed or not. */
  total: { files: number; added: number; removed: number }
  /** How many files of each group are not listed (more new ones may be there when `more` is set). */
  unlisted: Record<ChangeGroup, number>
  /** What is not committed, as it is now, in a short word (its files and what is in them): a phone sends it back with a commit, to commit only what it was shown. Missing from an app that does not commit for a phone. */
  stamp?: string
}

/** One file's diff for a phone. */
export interface MobileFileDiff {
  lines: DiffLine[]
  added: number
  removed: number
  /** Lines added or removed that are not among `lines`. */
  unsent: number
}

/** A file whose diff a phone asks for. */
export interface MobileFileAsk {
  group: ChangeGroup
  path: string
  oldPath?: string
}

export function mobileChanges(changes: BranchChanges): MobileChanges {
  const unlisted = (files: readonly BranchFile[]) => Math.max(0, files.length - PHONE_FILES_MAX)
  return {
    ...changes,
    uncommitted: changes.uncommitted.slice(0, PHONE_FILES_MAX),
    committed: changes.committed.slice(0, PHONE_FILES_MAX),
    total: changeTotals(changes),
    unlisted: { uncommitted: unlisted(changes.uncommitted), committed: unlisted(changes.committed) },
  }
}

/** Why a phone's commit was not made, said so the page can say it in words. */
export type MobileCommitWhy = 'none' | 'changed' | 'many' | 'secret' | 'git'

/** A phone's commit as it came, checked (words of at most 2,000 characters, and the stamp it was shown); null when it is not one. */
export function parseMobileCommit(raw: unknown): { message: string; stamp: string } | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!a || typeof a.message !== 'string' || typeof a.stamp !== 'string') return null
  const message = a.message.trim()
  if (!message || message.length > 2000 || message.includes('\0') || !/^[0-9a-z]{1,20}$/.test(a.stamp)) return null
  return { message, stamp: a.stamp }
}

const isChange = (line: DiffLine) => line.kind === 'add' || line.kind === 'del'

export function mobileFileDiff(patch: RecordedPatch): MobileFileDiff {
  const lines: DiffLine[] = []
  let size = 0
  for (const line of patch.lines) {
    const long = line.text.length > PHONE_LINE_MAX
    size += long ? PHONE_LINE_MAX : line.text.length
    if (size > PHONE_DIFF_MAX) break
    lines.push(long ? { ...line, text: `${line.text.slice(0, PHONE_LINE_MAX)}…` } : line)
  }
  return { lines, added: patch.added, removed: patch.removed, unsent: Math.max(0, patch.added + patch.removed - lines.filter(isChange).length) }
}

/** Where a phone asks for a session's changes, or for the diff of one file of them; `anew`: with the pull request read of GitHub again first. */
export function mobileChangesPath(sessionId: string, file?: MobileFileAsk, anew?: boolean): string {
  const query = new URLSearchParams({ session: sessionId })
  if (file) {
    query.set('group', file.group)
    query.set('path', file.path)
    if (file.oldPath) query.set('from', file.oldPath)
  } else if (anew) query.set('pull', 'anew')
  return `/api/changes?${query}`
}

/** The file such a request names; undefined when it asks for the list, null when it is not one a phone can ask for. */
export function parseMobileFileAsk(query: URLSearchParams): MobileFileAsk | null | undefined {
  const [group, path, oldPath] = [query.get('group'), query.get('path'), query.get('from')]
  if (group === null && path === null && oldPath === null) return undefined
  if ((group !== 'uncommitted' && group !== 'committed') || path === null || !insidePath(path)) return null
  if (oldPath !== null && !insidePath(oldPath)) return null
  return { group, path, ...(oldPath !== null ? { oldPath } : {}) }
}
