// What a session's folder has changed, read from git (see branchChanges in @oyakata/core):
// the changes not committed yet, and what its branch has committed since it left the remote's
// default branch. Only read: nothing here changes the repository, and nothing is fetched.

import { statSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { addedFile, insidePath, parseNumstat, parseUnifiedDiff, type BranchChanges, type BranchFile, type ChangeGroup, type RecordedPatch } from '@oyakata/core'
import { git } from './worktrees'

/** A new file larger than this is counted and shown as one that cannot be read line by line. */
const NEW_FILE_MAX = 1024 * 1024
const NONE: BranchChanges = { uncommitted: [], committed: [], base: null }

const toSlash = (p: string) => p.replace(/\\/g, '/')

/** The remote's default branch as already known here (`origin/main`), or null. Nothing is fetched. */
async function baseOf(folder: string): Promise<string | null> {
  const noted = await git(folder, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 10_000)
  if (noted.ok && noted.out.trim().startsWith('origin/')) return noted.out.trim()
  for (const usual of ['origin/main', 'origin/master']) {
    if ((await git(folder, ['rev-parse', '--verify', '--quiet', `refs/remotes/${usual}`], 10_000)).ok) return usual
  }
  return null
}

/** Where the branch left its base: the commit both have, or null. */
async function mergeBaseOf(folder: string, base: string): Promise<string | null> {
  const found = await git(folder, ['merge-base', base, 'HEAD'], 10_000)
  const sha = found.out.trim()
  return found.ok && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null
}

/** A new file's text, when it is one that can be read line by line; null otherwise. */
function newFileText(file: string): string | null {
  try {
    const found = statSync(file)
    if (!found.isFile() || found.size > NEW_FILE_MAX) return null
    const data = readFileSync(file)
    return data.includes(0) ? null : data.toString('utf8')
  } catch {
    return null
  }
}

/** Whether a folder is one the app may read changes of: an absolute folder that is there. */
function folderOk(folder: unknown): folder is string {
  if (typeof folder !== 'string' || !isAbsolute(folder)) return false
  try {
    return statSync(folder).isDirectory()
  } catch {
    return false
  }
}

/** The changes of a session's folder. None outside git, or when git cannot tell. */
export async function branchChanges(folder: unknown): Promise<BranchChanges> {
  if (!folderOk(folder)) return NONE
  const top = await git(folder, ['rev-parse', '--show-toplevel'], 10_000)
  if (!top.ok) return NONE
  const root = top.out.trim()
  // A repository with no commit yet has nothing to count against.
  if (!(await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], 10_000)).ok) return NONE
  const [tracked, untracked, base] = await Promise.all([
    git(root, ['diff', '--numstat', '-z', '-M', '--no-color', '--no-ext-diff', 'HEAD', '--']),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
    baseOf(root),
  ])
  const uncommitted: BranchFile[] = tracked.ok ? parseNumstat(tracked.out) : []
  if (untracked.ok) {
    for (const path of untracked.out.split('\0').filter(Boolean).slice(0, 500)) {
      const text = newFileText(join(root, path))
      const lines = text === null ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
      uncommitted.push({ path: toSlash(path), added: lines, removed: 0, untracked: true, ...(text === null ? { binary: true as const } : {}) })
    }
  }
  let committed: BranchFile[] = []
  const mergeBase = base ? await mergeBaseOf(root, base) : null
  if (mergeBase) {
    const out = await git(root, ['diff', '--numstat', '-z', '-M', '--no-color', '--no-ext-diff', mergeBase, 'HEAD', '--'])
    if (out.ok) committed = parseNumstat(out.out)
  }
  return { uncommitted, committed, base: mergeBase ? base : null }
}

/** One file's change in one of the groups, as lines; null when it cannot be shown line by line. */
export async function changeDiff(folder: unknown, group: unknown, path: unknown, oldPath?: unknown): Promise<RecordedPatch | null> {
  if (!folderOk(folder) || (group !== 'uncommitted' && group !== 'committed') || typeof path !== 'string' || !insidePath(path)) return null
  if (oldPath !== undefined && (typeof oldPath !== 'string' || !insidePath(oldPath))) return null
  const top = await git(folder, ['rev-parse', '--show-toplevel'], 10_000)
  if (!top.ok) return null
  const root = top.out.trim()
  const paths = oldPath ? [oldPath, path] : [path]
  let from = 'HEAD'
  const to: string[] = []
  if ((group as ChangeGroup) === 'committed') {
    const base = await baseOf(root)
    const mergeBase = base ? await mergeBaseOf(root, base) : null
    if (!mergeBase) return null
    from = mergeBase
    to.push('HEAD')
  } else {
    // A new file git does not know yet: all of it is added.
    const known = await git(root, ['ls-files', '--error-unmatch', '--', path], 10_000)
    if (!known.ok && !(await git(root, ['cat-file', '-e', `HEAD:${toSlash(path)}`], 10_000)).ok) {
      const text = newFileText(join(root, path))
      return text === null ? null : addedFile(text)
    }
  }
  const out = await git(root, ['diff', '-M', '--no-color', '--no-ext-diff', '-U3', from, ...to, '--', ...paths])
  return out.ok ? parseUnifiedDiff(out.out) : null
}
