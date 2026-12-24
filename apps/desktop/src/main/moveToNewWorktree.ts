// A chat goes on in a new worktree of the repository it is in, with the changes not committed or
// without them. The folder it leaves is only read (see moveSource.ts): its files, its index and its
// staged changes stay as they are, so the same changes are in two places afterwards. Until the
// session is kept as being in the new worktree nothing of it has changed, and a move that fails takes
// away only what it made here, and only while that still is as it was made.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectFolder, projectPreference, worktreeOptions, type Session, type SessionWorktree } from '@oyakata/core'
import type { EmptySubmodule, MoveProblem, NewWorktreeWith, WorkLocationPlan } from '../shared/api'
import { savedSettings } from './appState'
import { changedOnly, contentsOf, lookAtSource, packSource, treeOf, type Contents, type MoveSource } from './moveSource'
import { moveIn } from './moveTarget'
import { git, includedFiles, placeNow, removeWorktree, repositoryRoot, sameFolder, withLinks } from './worktrees'

/** What a plan was made from, for the move itself. */
interface Fresh {
  commit: string
  inside: string
  /** The changes that go; none when only the conversation does. */
  source: MoveSource | null
}
export type PlanFresh = WorkLocationPlan & { fresh?: Fresh }

/** How the session would go to a new worktree of its own repository. Null when that cannot be told. */
export async function planFresh(session: Pick<Session, 'cwd' | 'vendorSessionId'>, takes: NewWorktreeWith): Promise<PlanFresh | null> {
  try {
    const [root, from, inside] = await Promise.all([repositoryRoot(session.cwd), placeNow(session.cwd), git(session.cwd, ['rev-parse', '--show-prefix'], 5000)])
    if (!root || !inside.ok) return null
    const to = { path: root, cwd: root, branch: null, commit: from.commit, dirty: from.dirty && takes === 'changes' }
    const blockedBy = (blocked: MoveProblem): PlanFresh => ({ root, from, to, newWorktree: takes, blocked, revision: '' })
    if (!from.commit) return blockedBy('no-commits')
    let source: MoveSource | null = null
    if (takes === 'changes' && from.dirty) {
      const look = await lookAtSource(session.cwd)
      if (!look.ok) return blockedBy(look.problem)
      source = look.source
      // A new worktree gets these from the repository's own folder, as any does.
      if (sameFolder(source.top, root)) {
        const come = new Set(await includedFiles(root))
        source = { ...source, stays: source.stays.filter((name) => !come.has(name)) }
      }
    }
    return {
      root,
      from,
      to,
      newWorktree: takes,
      blocked: null,
      ...(source ? { copies: { changed: source.changed, deleted: source.deleted, stays: source.stays } } : {}),
      revision: JSON.stringify([takes, root, from.commit, from.branch, from.dirty, source?.state ?? null, session.vendorSessionId]),
      fresh: { commit: source?.commit ?? from.commit, inside: inside.out.trim().replace(/\/$/, ''), source },
    }
  } catch (err) {
    console.warn(`A move to a new worktree could not be looked at: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

export interface MadeFresh {
  ok: true
  cwd: string
  tree: SessionWorktree
  emptySubmodules?: EmptySubmodule[]
  /** Takes the worktree away again. `left`: where it is, when it stays: something in it is not as it was made. */
  takeBack: () => Promise<{ left?: string }>
}

const same = (a: Contents, b: Contents): boolean => a.commit === b.commit && a.files === b.files && a.staged === b.staged

/** Makes the worktree, with what the plan says goes; made in whole, and as the folder it leaves is, or not at all. */
export async function makeFresh(session: Pick<Session, 'cwd' | 'worktree'>, plan: PlanFresh, { commit, inside, source }: Fresh): Promise<MadeFresh | { ok: false; error: string; left?: string }> {
  let folder: string | undefined
  try {
    folder = await mkdtemp(join(tmpdir(), 'oyakata-move-'))
    const id = randomUUID()
    const packed = source?.changed.length ? await packSource(source, [commit], id, folder, true) : null
    const { folder: container, branchPrefix } = worktreeOptions(savedSettings())
    const made = await moveIn(session.cwd, { id, bundle: packed?.file ?? null, commit, changes: packed?.changes ?? null, staged: packed?.staged ?? null, branch: null, inside, branchPrefix, ...(container ? { folder: container } : {}) })
    if (!made.ok) return { ok: false, error: made.error }
    const remove = async (): Promise<{ left?: string }> => {
      await removeWorktree(made.root, made.path, made.branch, { discardChanges: true, dropBranch: true, keepBranch: false }).catch(() => {})
      return existsSync(made.path) ? { left: made.path } : {}
    }
    const nothing = await treeOf(made.root, commit)
    const wanted: Contents = { commit, files: packed?.tree ?? nothing, staged: packed?.stagedTree ?? nothing }
    const asMade = async (): Promise<boolean> => same(await contentsOf(made.path, source), wanted)
    // Nobody knows of it yet, and what it was made from is still where it was.
    if (!(await asMade().catch(() => false))) return { ok: false, error: 'The new worktree did not come out like this folder, so the conversation stays where it was.', ...(await remove()) }
    const takeBack = async (): Promise<{ left?: string }> => ((await asMade().catch(() => false)) && (await changedOnly(made.path, source).catch(() => false)) ? remove() : { left: made.path })
    if (source) {
      // Saved to while it was read: what was made may hold half of it.
      const again = await lookAtSource(session.cwd)
      if (!again.ok || again.source.state !== source.state) return { ok: false, error: 'Files changed while they were copied. Review them again before moving.', ...(await takeBack()) }
    }
    // What was set for its project is kept by the folder that was opened, and found by it as before.
    const opened = session.worktree?.openedAt ?? projectFolder(session)
    const linked = await withLinks({ ok: true, root: made.root, path: made.path, branch: made.branch, cwd: made.cwd, copied: [] }, opened, projectPreference(savedSettings(), opened)?.folders ?? [])
    const { openedAt, links } = linked.ok ? linked : {}
    return { ok: true, cwd: made.cwd, tree: { root: made.root, path: made.path, branch: made.branch, ...(openedAt ? { openedAt } : {}), ...(links ? { links } : {}) }, ...(made.emptySubmodules ? { emptySubmodules: made.emptySubmodules } : {}), takeBack }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
