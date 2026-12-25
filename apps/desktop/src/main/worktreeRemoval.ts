// Taking a session's worktree away, with its branch, and cleaning up those of archived sessions:
// what git and the files of a worktree let be deleted, and no more.

import { existsSync } from 'node:fs'
import { lstat, readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanCommitId, isNetworkPath, type SessionWorktree } from '@oyakata/core'
import type { RemoveWorktreeResult } from '../shared/api'
import { realChosenPlace } from './drivePath'
import { LinkHeld, outsideLinks, putLinksBack, takeLinksAway, type OutsideLink } from './outsideLinks'
import { submoduleWork, type Submodule } from './submodules'
import { closing, folderKey, git, gitIdle, sleep } from './gitRun'
import { forgetGone, forgetWorktree, registered, sameFolder, unseenWork } from './worktrees'

/** Why an archived worktree is not offered for cleanup: what keeps it. */
export type CleanupKeptReason = 'moved' | 'unpushed' | 'changes' | 'other'

/** A clean checkout whose commits are all present in the repository's known remote refs, or what keeps it. */
export async function checkArchivedWorktree(tree: Pick<SessionWorktree, 'root' | 'path' | 'branch'>): Promise<{ head: string; submodules?: true } | { reason: CleanupKeptReason }> {
  const { root, path, branch } = tree
  if (isNetworkPath(root) || isNetworkPath(path) || sameFolder(root, path) ||
      !sameFolder(await realChosenPlace(path).catch(() => ''), path) || !(await registered(root, path))) return { reason: 'other' }
  const ref = await git(path, ['symbolic-ref', '-q', 'HEAD'], 5_000)
  if (!ref.ok || ref.out.trim() !== `refs/heads/${branch}`) return { reason: 'moved' }
  const head = await git(path, ['rev-parse', '--verify', 'HEAD'], 5_000)
  const commit = head.ok ? cleanCommitId(head.out.trim()) : undefined
  if (!commit) return { reason: 'other' }
  const unique = await git(root, ['rev-list', '-1', commit, '--not', '--remotes'], 10_000, undefined, { localObjectsOnly: true })
  if (!unique.ok) return { reason: 'other' }
  if (unique.out.trim()) return { reason: 'unpushed' }
  const status = await git(path, ['status', '--porcelain', '--ignored', '--untracked-files=normal', '--ignore-submodules=none'], 15_000)
  if (!status.ok) return { reason: 'other' }
  if (status.out) return { reason: 'changes' }
  // A link to a folder elsewhere that git sees nothing in: git would go through it all the same.
  if (process.platform === 'win32' && (await outsideLinks(path).catch(() => null))?.length !== 0) return { reason: 'changes' }
  // Status and worktree remove can both skip tracked files marked assume-unchanged or skip-worktree.
  // Only ordinary cached entries (H) let us rely on a clean status.
  let submodules: Submodule[]
  try {
    const work = await submoduleWork(path)
    submodules = work.submodules
    if (work.onlyHere.length) return { reason: 'unpushed' }
    if (work.changes.length || work.ignored.length) return { reason: 'changes' }
  } catch {
    return { reason: 'other' }
  }
  for (const folder of [path, ...submodules.flatMap((s) => s.folder ?? [])]) {
    const indexed = await git(folder, ['ls-files', '-v', '-z'], 15_000)
    if (!indexed.ok) return { reason: 'other' }
    if (!indexed.out.split('\0').every((entry) => !entry || entry.startsWith('H '))) return { reason: 'changes' }
  }
  return { head: commit, ...(submodules.length ? { submodules: true } : {}) }
}

export async function cleanArchivedWorktreeHead(tree: Pick<SessionWorktree, 'root' | 'path' | 'branch'>): Promise<string | null> {
  const found = await checkArchivedWorktree(tree)
  return 'head' in found ? found.head : null
}

/** Whether the branch's pull request was merged with exactly this commit as its head (nothing newer is lost with the branch). */
async function branchWentIn(tree: Pick<SessionWorktree, 'root' | 'branch'>, head: string, mergedHeads: (tree: Pick<SessionWorktree, 'root' | 'branch'>) => Promise<string[]>): Promise<boolean> {
  return (await mergedHeads(tree).catch((): string[] => [])).includes(head)
}

/**
 * A new change after listing keeps the checkout. The branch stays available to recreate it,
 * unless its pull request was merged with this very commit: then it is deleted with the checkout.
 */
export async function cleanArchivedWorktree(
  tree: Pick<SessionWorktree, 'root' | 'path' | 'branch'> & { savedPath: string }, expectedHead: string, stillEligible: () => Promise<boolean>,
  mergedHeads: (tree: Pick<SessionWorktree, 'root' | 'branch'>) => Promise<string[]> = async () => [],
): Promise<{ removed: boolean; branchDeleted: boolean }> {
  const key = folderKey(tree.path)
  if (closing.has(key)) return { removed: false, branchDeleted: false }
  closing.add(key)
  try {
    await gitIdle(tree.path)
    if (await cleanArchivedWorktreeHead(tree) !== expectedHead || !(await stillEligible())) return { removed: false, branchDeleted: false }
    const dropping = await branchWentIn(tree, expectedHead, mergedHeads)
    // Git deletes one with submodules only by force, and then does not look for changes itself: looked at once more.
    const now = await checkArchivedWorktree(tree)
    if (!('head' in now) || now.head !== expectedHead) return { removed: false, branchDeleted: false }
    const removed = await git(tree.root, ['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', ...(now.submodules ? ['--force'] : []), '--', tree.path], 60_000)
    if (!removed.ok) return { removed: false, branchDeleted: false }
    await forgetGone(tree.savedPath)
    if (!dropping) return { removed: true, branchDeleted: false }
    // Only while the branch is still at the commit that went in.
    const at = await git(tree.root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${tree.branch}`], 10_000)
    const gone = at.ok && at.out.trim() === expectedHead && (await git(tree.root, ['branch', '-D', '--', tree.branch], 30_000)).ok
    return { removed: true, branchDeleted: gone }
  } finally {
    closing.delete(key)
  }
}

/**
 * Takes a session's worktree away, and its branch. A worktree with changes not committed is
 * kept unless `discardChanges`; the branch is deleted only when `dropBranch` (asked first when
 * it has commits in no other branch), else only if git finds it merged.
 */
export async function removeWorktree(
  root: string,
  path: string,
  branch: string,
  options: { discardChanges?: boolean; dropBranch?: boolean; keepBranch?: boolean } = {},
): Promise<RemoveWorktreeResult> {
  // No read of it starts now, and those under way end first: a git working in it would keep it.
  closing.add(folderKey(path))
  try {
    await gitIdle(path)
    const removed = await removeWorktreeNow(root, path, branch, options)
    if (removed.ok) await forgetGone(path)
    return removed
  } finally {
    closing.delete(folderKey(path))
  }
}

/**
 * Deletes what is left of a worktree, and no more: links in it that lead elsewhere go first. Never with
 * `rmSync`, which deletes what they lead to (see outsideLinks.ts), and has the whole app stand still
 * while it waits between its tries.
 */
export async function deleteFolder(path: string, maxRetries: number, retryDelay: number): Promise<void> {
  if (process.platform === 'win32') await takeLinksAway(await outsideLinks(path))
  await rm(path, { recursive: true, force: true, maxRetries, retryDelay })
}

/**
 * Whether git needs force to delete a worktree with nothing to lose: it does when it has submodules.
 * What git would then not look for itself, and what only the submodules have, is looked for here.
 */
async function needsForce(path: string): Promise<{ ok: true; force: boolean } | Extract<RemoveWorktreeResult, { ok: false }>> {
  try {
    const work = await submoduleWork(path)
    // Even when none was fetched, files may have been written into an empty submodule folder.
    if (work.changes.length || work.onlyHere.length) return { ok: false, reason: 'changes' }
    if (!work.submodules.length) return { ok: true, force: false }
    const status = await git(path, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'], 60_000)
    if (!status.ok) return { ok: false, reason: 'error', error: status.err.trim() }
    if (status.out) return { ok: false, reason: 'changes' }
    return { ok: true, force: true }
  } catch (e) {
    return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Has git delete a worktree, the links in it that lead elsewhere taken away first: git would delete
 * what they lead to (see outsideLinks.ts). A link that cannot be taken away stops it, with nothing deleted.
 */
export async function removeByGit(root: string, path: string, discardChanges: boolean): Promise<{ ok: true } | Extract<RemoveWorktreeResult, { ok: false }>> {
  let force = discardChanges
  if (!discardChanges) {
    try {
      const unseen = await unseenWork(root, path)
      if (unseen.changes.length || unseen.detached) return { ok: false, reason: 'changes' }
    } catch (e) {
      return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) }
    }
    const needed = await needsForce(path)
    if (!needed.ok) return needed
    force = needed.force
  }
  let links: OutsideLink[] = []
  if (process.platform === 'win32') {
    try {
      links = await outsideLinks(path)
      if (links.length && !discardChanges) {
        // Git's own look for changes, with the links still there: they may be one.
        const status = await git(path, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'], 60_000)
        if (!status.ok) return { ok: false, reason: 'error', error: status.err.trim() }
        if (status.out) return { ok: false, reason: 'changes' }
      }
      await takeLinksAway(links)
    } catch (e) {
      if (e instanceof LinkHeld) return { ok: false, reason: 'link', error: e.path }
      return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) }
    }
  }
  for (let tries = 1; ; tries++) {
    // Git looks for changes itself, by the user's settings: one can leave new files out of it.
    const removed = await git(root, ['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', ...(force ? ['--force'] : []), path], 60_000)
    if (removed.ok) return { ok: true }
    const changes = /modified or untracked files|contains modified|is dirty|use --force/i.test(removed.err)
    // On Windows a file a process still holds is not deleted: git may have taken the worktree
    // off its list all the same, with the rest of its files left (handled by the caller).
    if (!changes && (await registered(root, path)) === false) return { ok: true }
    if (changes || tries >= 3) {
      await putLinksBack(links)
      return changes ? { ok: false, reason: 'changes' } : { ok: false, reason: 'error', error: removed.err.trim() }
    }
    await sleep(1000)
    // With force git does not look for changes itself: something may have been written meanwhile.
    // With its folder gone already, only git's own part of it is left to delete.
    if (force && !discardChanges && existsSync(path)) {
      const still = await needsForce(path)
      if (!still.ok) {
        await putLinksBack(links)
        return still
      }
    }
  }
}

/**
 * Whether all that is left of a worktree git was deleting is files it had there before, unchanged
 * since (or folders with none): what another program held for a moment. Anything new is not.
 */
async function onlyLeftovers(path: string, had: ReadonlySet<string>, since: number, folder = ''): Promise<boolean> {
  for (const entry of await readdir(join(path, folder), { withFileTypes: true })) {
    const name = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (!(await onlyLeftovers(path, had, since, name))) return false
      continue
    }
    if (name === '.git') continue
    if (!entry.isFile() || !had.has(name)) return false
    // A program that syncs puts another version there with the time it was written elsewhere: only
    // the time of the last change to the entry itself (ctime) tells that one.
    const { mtimeMs, ctimeMs } = await lstat(join(path, name))
    if (Math.max(mtimeMs, ctimeMs) >= since) return false
  }
  return true
}

/** How long files another program holds (one that syncs, indexes or scans them) are waited for. */
const HELD_MS = 8000

/**
 * Deletes what git left of a worktree it found clean, once the programs holding it let go. Looked at
 * again before every try, so that a file that comes meanwhile stops it: false, and the rest stays.
 */
async function deleteLeftovers(path: string, had: ReadonlySet<string>, since: number): Promise<boolean> {
  for (const end = Date.now() + HELD_MS; ; await sleep(500)) {
    if (!(await onlyLeftovers(path, had, since))) return false
    try {
      await deleteFolder(path, 0, 0)
      return true
    } catch (e) {
      if (e instanceof LinkHeld || Date.now() >= end) throw e
    }
  }
}

async function removeWorktreeNow(root: string, path: string, branch: string, options: { discardChanges?: boolean; dropBranch?: boolean; keepBranch?: boolean }): Promise<RemoveWorktreeResult> {
  if (!existsSync(root)) return { ok: false, reason: 'error', error: 'The repository is not there.' }
  // A folder deleted by hand is still on git's list: forgetting it (below) is all there is to do.
  let had: Set<string> | null = null
  const since = Date.now()
  if (existsSync(path) && (await registered(root, path)) !== false) {
    // Every file there, for telling those git could not delete from ones that come later.
    const files = options.discardChanges ? null : await git(path, ['ls-files', '-z', '--cached', '--others'], 60_000)
    if (files?.ok) had = new Set(files.out.split('\0').filter(Boolean))
    const removed = await removeByGit(root, path, options.discardChanges === true)
    if (!removed.ok) return removed
  }
  // A file can arrive after the last check, even in a folder Git has already released.
  // Without confirmation, let the filesystem remove only an empty folder.
  if (existsSync(path) && (await registered(root, path)) === false) {
    try {
      if (options.discardChanges === true) await deleteFolder(path, 5, 500)
      else if (!had || !(await deleteLeftovers(path, had, since))) await rmdir(path)
    } catch (e) {
      if (!options.discardChanges && (e as NodeJS.ErrnoException).code === 'ENOTEMPTY') return { ok: false, reason: 'changes' }
      if (e instanceof LinkHeld) return { ok: false, reason: 'link', error: e.path }
      return { ok: false, reason: 'error', error: `Some of its files are in use: ${e instanceof Error ? e.message : String(e)}` }
    }
  }
  // Taken away outside the app (or only in part): git forgets it.
  await forgetWorktree(root, path)
  // A branch that was there before the worktree is the user's: it stays.
  if (options.keepBranch) return { ok: true, branch: 'kept' }
  const dropped = await git(root, ['branch', options.dropBranch ? '-D' : '-d', branch], 30_000)
  if (dropped.ok) return { ok: true, branch: 'deleted' }
  if (/not fully merged/i.test(dropped.err)) return { ok: true, branch: 'kept-unmerged' }
  return { ok: true, branch: 'gone' }
}
