// What a session's branch has changed, as git reports it: what is not committed yet, and
// what the branch has committed since it left its base (the remote's default branch). Agents
// commit as they go, so the changes not committed yet are often none at all.

import { recordedPatch, type RecordedPatch } from './fileChanges.ts'

/** A file changed, with the lines added and removed (none for a binary file). */
export interface BranchFile {
  /** Its path in the repository, with `/` between parts. */
  path: string
  /** Its path before, when it was moved or renamed. */
  oldPath?: string
  added: number
  removed: number
  binary?: true
  /** Its lines could not be counted (too large, or not read). */
  uncounted?: true
  /** New and not yet known to git. */
  untracked?: true
  /** Not there before: added, and known to git (staged or committed). */
  created?: true
  /** A submodule at the commit it was at, with changes inside it: nothing here can be staged or committed of it. */
  insideOnly?: true
  /** A submodule: what changed is in its own repository. */
  submodule?: true
}

/** The changes of a session's folder, in two groups. */
export interface BranchChanges {
  /** Not committed yet: in the folder, staged or not, against the last commit. */
  uncommitted: BranchFile[]
  /** Committed on the branch since it left its base; none without a base. */
  committed: BranchFile[]
  /** Only for a comparison showing one commit, never the range since it. */
  selectedCommit?: { author: string; authoredAt: number; subject: string; body: string }
  /** What the committed ones are counted from (as `origin/main`), or null when there is none. */
  base: string | null
  /**
   * With what is staged: the files Git still calls unmerged, whatever left them so (a merge, a
   * cherry-pick, a stash put back). They have no staged side.
   */
  conflicts?: string[]
  /** More new files than are listed. */
  more?: true
  /** Git (or the folder) could not be read: an empty or short list says nothing about what changed. */
  unread?: true
  /** The folder is on another machine, which is not connected now (`unread` too). */
  apart?: true
  /** The folder is not trusted yet, and some of its changes are not told until it is. */
  untrusted?: true
  /** The folder is in no Git repository. */
  outside?: true
  /** A commit, a stage or a checkout came while the whole was read: parts of it may not agree. */
  moved?: true
}

/** Which of the two groups a file's change is in. */
export type ChangeGroup = 'uncommitted' | 'committed'
export type UncommittedScope = 'all' | 'staged' | 'unstaged'

/**
 * The files of `git diff --numstat -z` (with `-M`, so a renamed file is one entry, its two
 * paths each ending in NUL). A binary file's counts are "-". With `--raw` too, its entries
 * come first and tell which files were added.
 */
export function parseNumstat(out: string): BranchFile[] {
  const parts = out.split('\0')
  const files: BranchFile[] = []
  const created = new Set<string>()
  const insideOnly = new Set<string>()
  const submodules = new Set<string>()
  for (let i = 0; i < parts.length; i++) {
    const raw = /^:([0-7]{6}) ([0-7]{6}) (\S+) (\S+) ([A-Z])\d*$/.exec(parts[i]!)
    if (raw) {
      // Its path follows, or two for a renamed or copied file.
      const [, before, after, from, to, kind] = raw
      if (kind === 'A') created.add(parts[i + 1] ?? '')
      if (after === '160000') submodules.add(parts[i + (kind === 'R' || kind === 'C' ? 2 : 1)] ?? '')
      if (before === '160000' && after === before && from === to) insideOnly.add(parts[i + 1] ?? '')
      i += kind === 'R' || kind === 'C' ? 2 : 1
      continue
    }
    const m = /^\s*(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i]!)
    if (!m) continue
    const binary = m[1] === '-' && m[2] === '-'
    let path = m[3]!
    let oldPath: string | undefined
    // A rename: the path is empty, and the old and new paths follow.
    if (path === '') {
      oldPath = parts[++i]
      path = parts[++i] ?? ''
      if (!oldPath || !path) continue
    }
    // A file that clashes in a merge is named twice, one after the other: as unmerged, then with its lines.
    if (!oldPath && files.at(-1)?.path === path) files.pop()
    files.push({ path, ...(oldPath ? { oldPath } : {}), added: binary ? 0 : Number(m[1]), removed: binary ? 0 : Number(m[2]), ...(binary ? { binary: true as const } : {}), ...(created.has(path) ? { created: true as const } : {}), ...(insideOnly.has(path) ? { insideOnly: true as const } : {}), ...(submodules.has(path) ? { submodule: true as const } : {}) })
  }
  return files
}

/** The lines of a unified diff (`git diff` of one file), with their numbers in the file; null when it has none. */
export function parseUnifiedDiff(text: string): RecordedPatch | null {
  const parts: { oldStart: number; newStart: number; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (head) {
      parts.push({ oldStart: Number(head[1]), newStart: Number(head[2]), lines: [] })
      continue
    }
    const part = parts[parts.length - 1]
    if (part && /^[ +\-\\]/.test(line)) part.lines.push(line)
  }
  return recordedPatch(parts)
}

/** A new file's lines, all added. */
export function addedFile(text: string): RecordedPatch | null {
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return recordedPatch([{ oldStart: 0, newStart: 1, lines: lines.map((l) => '+' + l) }])
}

/** Whether a path from the app's own page names a file inside the folder (no way out of it). */
export function insidePath(path: string): boolean {
  if (!path || path.length > 4096 || path.includes('\0')) return false
  if (/^[\\/]/.test(path) || /^[a-zA-Z]:/.test(path)) return false
  return !path.split(/[\\/]/).some((p) => p === '..')
}

/** The lines added and removed over both groups. */
export function changeTotals(changes: BranchChanges): { added: number; removed: number; files: number } {
  const all = [...changes.uncommitted, ...changes.committed]
  return { added: all.reduce((n, f) => n + f.added, 0), removed: all.reduce((n, f) => n + f.removed, 0), files: all.length }
}

/** A breakdown of the same counted lines, using conventional test and generated paths. */
export function changeLineBreakdown(changes: BranchChanges) {
  const breakdown = {
    source: { added: 0, removed: 0 },
    tests: { added: 0, removed: 0 },
    generated: { added: 0, removed: 0 },
  }
  for (const file of [...changes.uncommitted, ...changes.committed]) {
    const path = file.path.toLowerCase()
    const name = path.split('/').at(-1) ?? ''
    const category = /(?:^|\/)(?:__generated__|generated|dist|build|coverage|node_modules)\//.test(path) ||
      /(?:\.generated\.|\.min\.|\.lock$)/.test(name) || /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$/.test(name)
      ? 'generated'
      : /(?:^|\/)(?:tests?|__tests__|__snapshots__|spec|e2e)\//.test(path) ||
        /(?:\.(?:test|spec)\.|\.snap$|_test\.[^.]+$|^test_[^.]+\.)/.test(name)
        ? 'tests'
        : 'source'
    breakdown[category].added += file.added
    breakdown[category].removed += file.removed
  }
  return breakdown
}
