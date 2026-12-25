// The files of a folder's changes that were marked "viewed", kept so they stay folded. A mark is
// kept with what the file looked like then, and is dropped once the file changes: its counts
// first, and its lines once they are known.

/** The part of a changed file that tells it apart from another look at it. */
export interface ViewedFile {
  path: string
  oldPath?: string
  added: number
  removed: number
  binary?: true
  uncounted?: true
  untracked?: true
  created?: true
}

/** What is kept for one marked file. */
export interface ViewedMark {
  /** The file's counts and kind when it was marked. */
  sig: string
  /** The hash of its changed lines, once they were known. */
  lines?: string
}

/** The marks of every folder, by the key of each file. */
export type ViewedMarks = Record<string, ViewedMark>

/** At most this many marks are kept; the oldest go first. */
export const MAX_MARKS = 2000

/** The key of a file's mark: its folder, which group of changes it is in, and its path. */
export function viewedKey(folder: string, group: string, file: ViewedFile): string {
  return JSON.stringify([folder, group, file.oldPath ?? null, file.path])
}

/** What a file looks like from its counts and kind. */
export function viewedSignature(file: ViewedFile): string {
  return [file.added, file.removed, file.binary ? 'b' : '', file.uncounted ? 'u' : '', file.untracked ? 'n' : '', file.created ? 'c' : ''].join(':')
}

/** A short hash of the lines a diff adds and removes, to tell whether they are still the same. */
export function viewedLinesHash(lines: readonly { kind: string; text: string }[]): string {
  let hash = 5381
  let count = 0
  for (const line of lines) {
    if (line.kind !== 'add' && line.kind !== 'del') continue
    count++
    const text = (line.kind === 'add' ? '+' : '-') + line.text + '\n'
    for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  }
  return `${count}:${hash.toString(36)}`
}

/** The same of a diff that is still text. */
export function viewedPatchHash(patch: string): string {
  return viewedLinesHash(patch.split('\n').flatMap((line) => (line[0] === '+' ? [{ kind: 'add', text: line.slice(1) }] : line[0] === '-' ? [{ kind: 'del', text: line.slice(1) }] : [])))
}

/** Reads what was kept; anything that is not a mark is left out. */
export function readMarks(saved: unknown): ViewedMarks {
  const marks: ViewedMarks = {}
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return marks
  for (const [key, value] of Object.entries(saved)) {
    if (!value || typeof value !== 'object') continue
    const { sig, lines } = value as Partial<ViewedMark>
    if (typeof sig !== 'string') continue
    marks[key] = typeof lines === 'string' ? { sig, lines } : { sig }
  }
  return marks
}

/** The marks with one more (or one less, for null); the oldest go when there are too many. */
export function withMark(marks: ViewedMarks, key: string, mark: ViewedMark | null): ViewedMarks {
  const next = { ...marks }
  delete next[key]
  if (mark) next[key] = mark
  const keys = Object.keys(next)
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_MARKS))) delete next[old]
  return next
}

/**
 * Whether a file still counts as viewed: its counts are as they were, and its lines too once both
 * the mark and the diff know them.
 */
export function stillViewed(mark: ViewedMark | undefined, file: ViewedFile, linesHash?: string): boolean {
  if (!mark || mark.sig !== viewedSignature(file)) return false
  return !(mark.lines && linesHash && mark.lines !== linesHash)
}
