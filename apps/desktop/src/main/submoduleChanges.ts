// What changed inside a submodule: the files between the commit it was at and what it is at now, and
// each one's lines. Read only, and by Git in the submodule's own repository, so what holds for a
// repository read here holds for it as well.

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { insidePath, parseNumstat, parseUnifiedDiff, addedFile, type BranchFile, type ChangeGroup, type RecordedPatch } from '@oyakata/core'
import type { SubmoduleChanges } from '../shared/api'
import {
  allNewFiles, committedDiff, committedRange, describeNewFile, emptyComparison, folderOk, gitIn, indexPath, NEW_FILES_MAX, NEW_FILES_READ_MAX, newFileText, newInSubmodules, pathspec, repoOf, sameFolder,
  uncommittedArgs, type Repo,
} from './changes'
import { realInside } from './drivePath'

const PLAIN = ['--submodule=short', '--no-color', '--no-ext-diff', '--no-textconv']

interface Range {
  repo: Repo
  /** The commit it was at; the empty tree for a submodule just added. */
  before: string
  /** The commit it is at, or null for its files as they are on disk. */
  after: string | null
  was?: string
}

/** The submodule's repository and what is compared in it; null when the entry is no submodule checked out here. */
async function rangeOf(folder: unknown, group: unknown, path: unknown, scope: unknown, comparison: unknown, oldPath: unknown): Promise<Range | null> {
  if (!folderOk(folder) || (group !== 'uncommitted' && group !== 'committed') || !indexPath(path) || (oldPath !== undefined && !indexPath(oldPath))) return null
  const outer = await repoOf(folder)
  if (!outer) return null
  const raw = ['--raw', '--no-abbrev', '-z', '--submodule=short']
  // A moved one is asked about by both its paths: by the new one alone it would be one just added.
  const paths = (oldPath === undefined ? [path] : [oldPath, path]).map(pathspec)
  let args: string[]
  if ((group as ChangeGroup) === 'committed') {
    const range = await committedRange(outer, comparison)
    if (!range) return null
    args = committedDiff(range, raw, paths)
  } else args = [...(scope === 'staged' ? [] : await newInSubmodules(outer)), 'diff', ...raw, '-M', ...PLAIN, ...uncommittedArgs(scope), '--', ...paths]
  const entry = await gitIn(outer, args)
  const found = entry.ok && /^:([0-7]{6}) 160000 ([0-9a-f]+) ([0-9a-f]+) (?:[AMT]|R\d+)\0/.exec(entry.out)
  if (!found) return null
  const at = join(outer.top, path)
  try {
    // Never through a link: it could point anywhere.
    await realInside(outer.top, at)
    await stat(join(at, '.git'))
  } catch {
    return null
  }
  const repo = await repoOf(at)
  if (!repo || !sameFolder(repo.top, at)) return null
  const onDisk = group === 'uncommitted' && scope !== 'staged'
  const was = found[1] === '160000' ? found[2]! : undefined
  const before = was ?? (await emptyComparison(repo))[0]!
  return before === '--cached' ? null : { repo, before, after: onDisk ? null : found[3]!, ...(was ? { was } : {}) }
}

const between = (range: Range) => [range.before, ...(range.after ? [range.after] : [])]

/** The files changed inside a submodule, for its row in the changes; null when they cannot be read. */
export async function submoduleChanges(folder: unknown, group: unknown, path: unknown, scope?: unknown, comparison?: unknown, oldPath?: unknown): Promise<SubmoduleChanges | null> {
  const range = await rangeOf(folder, group, path, scope, comparison, oldPath)
  if (!range) return null
  const { repo, after } = range
  const inside = after ? [] : await newInSubmodules(repo)
  const [tracked, untracked, head] = await Promise.all([
    gitIn(repo, [...inside, 'diff', '--raw', '--numstat', '-z', '-M', ...PLAIN, ...between(range), '--']),
    after ? [] : allNewFiles(repo),
    after ? null : gitIn(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'], 10_000),
  ])
  if (!tracked.ok || !untracked) return null
  const files: BranchFile[] = parseNumstat(tracked.out)
  let read = 0
  for (const name of untracked.slice(0, NEW_FILES_MAX)) {
    const text = read < NEW_FILES_READ_MAX ? await newFileText(repo.top, name) : null
    if (text !== null && text !== 'binary') read += text.length
    files.push(describeNewFile(name, text))
  }
  const now = after ?? (head?.ok ? head.out.trim() : undefined)
  return { files, ...(range.was ? { before: range.was } : {}), ...(now ? { after: now } : {}), ...(untracked.length > NEW_FILES_MAX ? { more: true as const } : {}) }
}

/** The lines changed in one file of a submodule; null when it cannot be shown line by line. */
export async function submoduleDiff(folder: unknown, group: unknown, path: unknown, file: unknown, oldFile?: unknown, scope?: unknown, comparison?: unknown, oldPath?: unknown): Promise<RecordedPatch | null> {
  if (typeof file !== 'string' || !insidePath(file) || (oldFile !== undefined && (typeof oldFile !== 'string' || !insidePath(oldFile)))) return null
  const range = await rangeOf(folder, group, path, scope, comparison, oldPath)
  if (!range) return null
  if (!range.after && indexPath(file)) {
    // A new file Git does not know yet: only one it lists as such (not an ignored one).
    if ((await allNewFiles(range.repo))?.includes(file)) {
      const text = await newFileText(range.repo.top, file)
      return text === null || text === 'binary' ? null : addedFile(text)
    }
  }
  const out = await gitIn(range.repo, [...(range.after ? [] : await newInSubmodules(range.repo)), 'diff', '-M', '-U3', '-p', ...PLAIN, ...between(range), '--', ...(oldFile ? [oldFile, file] : [file]).map(pathspec)])
  return out.ok ? parseUnifiedDiff(out.out) : null
}
