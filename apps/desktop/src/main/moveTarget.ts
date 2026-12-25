// The other end of a conversation's move to another machine (see moveSource.ts): run there, by the
// folder worker. It says what the repository there has, and makes the worktree the conversation goes
// on in: on its branch, with its commits, and the changes not committed as they were. Made in whole
// or not at all, and no commit or branch that was there before is lost for it.

import { existsSync } from 'node:fs'
import { rm, rmdir } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { isFolderIn } from '@oyakata/core'
import type { CreateWorktreeResult } from '../shared/api'
import { realPlace } from './drivePath'
import { moveRef } from './moveSource'
import { createWorktree, git, makeOnBranch, removeWorktree, repositoryRoot, whyNoRepository } from './worktrees'

/** The newest branches and tags told of; one of them is nearly always what both machines have. */
const TIPS_MAX = 1000
/** As many commits both may have are looked at for one a branch there holds. */
const COMMON_TRIES = 20

export interface MoveTarget {
  root: string
  /** The other repository's first commit is here too, or a later one. */
  same: boolean
  /** Commits that are here with everything before them. */
  tips: string[]
  /** The branch of that name here, and the folder it is checked out in, when it is in one. */
  branch: { commit: string; usedAt?: string } | null
  /** A name like it that is free. */
  freeName: string | null
}

export interface MoveIn {
  id: string
  /** Null: nothing had to be sent. */
  bundle: string | null
  commit: string
  changes: string | null
  /** What of the changes was staged, as a commit; not told, or null: nothing is. */
  staged?: string | null
  /** The branch to go on on; `was`: the commit it is at here, when it is here. Null: one of the worktree's own. */
  branch: { name: string; was: string | null } | null
  inside: string
  branchPrefix?: string
  /** Where worktrees go, when not in the repository (see WorktreeOptions). */
  folder?: string
}

const lines = (out: string): string[] => out.split(/\r?\n/).filter(Boolean)
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const branchAt = async (root: string, name: string): Promise<string | null> => {
  const at = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${name}^{commit}`], 10_000)
  return at.ok ? at.out.trim() : null
}

/** What the repository of `folder` has of the one a conversation comes from; null when there is none. */
export async function lookAtTarget(folder: string, from: { first: string[]; recent: string[]; branch: string | null }): Promise<MoveTarget | null> {
  const root = await repositoryRoot(folder)
  if (!root) return null
  const asked = [...from.first, ...from.recent].filter((commit) => COMMIT.test(commit))
  const [refs, checked] = await Promise.all([
    git(root, ['for-each-ref', '--sort=-creatordate', `--count=${TIPS_MAX}`, '--format=%(objectname) %(*objectname)', 'refs/heads', 'refs/remotes', 'refs/tags'], 30_000),
    git(root, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], 30_000, `${asked.join('\n')}\n`, { localObjectsOnly: true }),
  ])
  const here = new Set(checked.ok ? lines(checked.out).flatMap((line) => (line.endsWith(' commit') ? [line.slice(0, -7)] : [])) : [])
  // One that only lies about here (a branch deleted since) may have lost what came before it.
  let common: string | undefined
  for (const commit of from.recent.filter((c) => here.has(c)).slice(0, COMMON_TRIES)) {
    if (!(await git(root, ['for-each-ref', '--count=1', `--contains=${commit}`, '--format=%(refname)'], 30_000)).out.trim()) continue
    common = commit
    break
  }
  // A tag of its own points at the commit it names.
  const tips = refs.ok ? lines(refs.out).map((line) => line.trim().split(' ').at(-1)!) : []
  const at = from.branch ? await branchAt(root, from.branch) : null
  let usedAt: string | undefined
  let freeName: string | null = null
  if (from.branch && at) {
    let path = ''
    for (const line of lines((await git(root, ['worktree', 'list', '--porcelain'], 10_000)).out)) {
      if (line.startsWith('worktree ')) path = line.slice(9)
      if (line === `branch refs/heads/${from.branch}`) usedAt = path
    }
    for (let n = 2; !freeName; n++) if (!(await branchAt(root, `${from.branch}-${n}`))) freeName = `${from.branch}-${n}`
  }
  return {
    root,
    same: from.first.some((commit) => here.has(commit)) || !!common,
    tips: [...new Set([...tips, ...(common ? [common] : []), ...(at ? [at] : [])])],
    branch: at ? { commit: at, ...(usedAt ? { usedAt } : {}) } : null,
    freeName,
  }
}

/** The files a move sends there, each in a folder of its own of the session's (see putFarFile). */
const SENT = /[\\/]sessions[\\/][\w.-]+[\\/]attached-[a-f0-9]{8}[\\/](?:conversation\.jsonl|move\.bundle)$/

/** Takes away what was sent for a move that did not come about, and the folders it was in when nothing else is in them. */
export async function forgetSent(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    if (typeof path !== 'string' || !isAbsolute(path) || !SENT.test(path)) continue
    await rm(path, { force: true })
    await rmdir(dirname(path)).catch(() => {})
    await rmdir(dirname(dirname(path))).catch(() => {})
  }
}

/** Puts a branch that was moved to `commit`, or made there, back to where it was; one that has moved on since stays. */
const branchBack = (root: string, { name, was }: NonNullable<MoveIn['branch']>, commit: string) =>
  git(root, was ? ['update-ref', '--end-of-options', `refs/heads/${name}`, was, commit] : ['update-ref', '-d', '--end-of-options', `refs/heads/${name}`, commit], 10_000)

/** Takes away a worktree moveIn made, and what it did to the branch. */
export async function takeBackMove(made: { root: string; path: string; branch: string }, { branch, commit }: Pick<MoveIn, 'branch' | 'commit'>): Promise<void> {
  const gone = await removeWorktree(made.root, made.path, made.branch, { discardChanges: true, dropBranch: !branch, keepBranch: !!branch })
  if (gone.ok && branch) await branchBack(made.root, branch, commit)
}

/** Has the session kept as being in one just made (`keep`, which says whether that was saved); else takes it back. `left`: it could not be taken away. */
export async function keepMade(made: { root: string; path: string; branch: string }, given: Pick<MoveIn, 'branch' | 'commit'>, keep: () => Promise<boolean>): Promise<{ ok: true } | { ok: false; left?: string }> {
  if (await keep().catch(() => false)) return { ok: true }
  await takeBackMove(made, given).catch(() => {})
  return { ok: false, ...(existsSync(made.path) ? { left: made.path } : {}) }
}

/** The folder `inside` a checkout, when it is there and no link on the way leads out of the checkout; else the checkout itself. */
async function folderInside(checkout: string, inside: string): Promise<string> {
  const folder = join(checkout, inside)
  const [root, real] = await Promise.all([realPlace(checkout), realPlace(folder)]).catch(() => [])
  return root && real && isFolderIn(real, root) ? folder : checkout
}

/**
 * Makes the worktree in the repository of `folder`, with what was sent. `finish`: the last of it, which
 * takes the worktree away itself when it fails. The branch goes back to where it was in any failure.
 */
export async function moveIn<T extends CreateWorktreeResult = CreateWorktreeResult>(folder: string, given: MoveIn, finish = async (made: CreateWorktreeResult): Promise<T> => made as T): Promise<T | Extract<CreateWorktreeResult, { ok: false }>> {
  const { id, bundle, commit, changes, staged = null, branch } = given
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: await whyNoRepository(folder) }
  if (!/^[a-f0-9-]{8,64}$/.test(id) || !COMMIT.test(commit) || [changes, staged].some((one) => one !== null && !COMMIT.test(one))) return { ok: false, error: 'Not a commit.' }
  let undo = async (): Promise<unknown> => undefined
  let made: CreateWorktreeResult | undefined
  const takeAway = async (): Promise<unknown> => made?.ok && removeWorktree(root, made.path, made.branch, { discardChanges: true, dropBranch: !branch, keepBranch: !!branch })
  try {
    if (bundle) {
      const under = `refs/oyakata/move/${id}/*`
      const fetched = await git(root, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--no-recurse-submodules', '--end-of-options', bundle, `+${under}:${under}`], 300_000)
      if (!fetched.ok) return { ok: false, error: fetched.err.trim() || 'git fetch failed.' }
    }
    if (branch) {
      const { name, was } = branch
      if (was && !(await git(root, ['merge-base', '--is-ancestor', '--end-of-options', was, commit], 30_000)).ok) return { ok: false, error: `The branch ${name} there has commits of its own.` }
      // It must be at the commit that was looked at: one that moved since has something of its own.
      const moved = await git(root, ['update-ref', '--end-of-options', `refs/heads/${name}`, commit, was ?? '0'.repeat(commit.length)], 10_000)
      if (!moved.ok) return { ok: false, error: `The branch ${name} there changed. Look at it again before moving.` }
      undo = () => branchBack(root, branch, commit)
    }
    const options = { ...(given.branchPrefix !== undefined ? { branchPrefix: given.branchPrefix } : {}), ...(given.folder ? { folder: given.folder } : {}) }
    made = branch ? await makeOnBranch(root, folder, { branch: branch.name }, options) : await createWorktree(folder, { commit, ...options })
    if (!made.ok) return await undo(), made
    if (changes) {
      // Its files first, then the index back to the commit: the changes are not committed there either.
      const put = await git(made.path, ['-c', 'submodule.recurse=false', 'read-tree', '--reset', '-u', changes], 120_000)
      const reset = put.ok ? await git(made.path, ['reset', '--quiet', commit], 60_000) : put
      // Only the index: what is staged may be neither what is committed nor what is in the files.
      const back = reset.ok && staged ? await git(made.path, ['read-tree', staged], 60_000) : reset
      if (!back.ok) {
        await takeAway()
        await undo()
        return { ok: false, error: back.err.trim() || 'The changes could not be put there.' }
      }
    }
    // The files are as the index says, which it learns only by looking: its own answer, that some differ, is no failure.
    if (staged) await git(made.path, ['update-index', '-q', '--refresh'], 60_000)
    const cwd = given.inside ? await folderInside(made.path, given.inside) : made.path
    const finished = await finish({ ...made, cwd })
    if (!finished.ok) await undo()
    return finished
  } catch (err) {
    await takeAway().catch(() => {})
    await undo()
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    for (const what of ['head', 'changes', 'staged'] as const) await git(root, ['update-ref', '-d', moveRef(id, what)], 10_000)
    if (bundle) {
      await rm(bundle, { force: true }).catch(() => {})
      // The folder it came in, when nothing else is in it.
      await rmdir(dirname(bundle)).catch(() => {})
    }
  }
}
