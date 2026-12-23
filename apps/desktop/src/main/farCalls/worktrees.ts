// What the app may ask of the worktrees of a repository on another machine. Runs there, with the
// same code as for a folder of this computer (worktrees.ts). A folder is asked about before a
// session is started in it, so these are not held to the sessions' folders as the calls of the
// other tables are. They read the names and branches of worktrees; what is in one is looked at,
// and one is deleted, only when it carries the mark it was given as it was made (worktreeMark.ts).

import { existsSync } from 'node:fs'
import type { RemoveWorktreeResult, WorktreeState } from '../../shared/api'
import { isLocalPath } from '../pathChecks'
import { markedWorktree, markWorktree } from '../worktreeMark'
import { createWorktree, listWorktrees, removeWorktree, repositoryRoot, sameFolder, startingPoints, worktreeHasChanges, worktreeLinks, worktreeOf, worktreeOptionsFrom, worktreeState } from '../worktrees'

/** The branches the person set for repositories there to start from, each with its repository. */
export type Bases = [root: string, base: string][]
const baseOf = (bases: unknown) => (root: string): string | undefined => (bases as Bases).find(([of]) => sameFolder(of, root))?.[1]

/** A worktree made there for the app, as its list has it, by the paths there. */
export interface MarkedTree {
  root: string
  path: string
  branch: string
  mark: string
  /** Its branch was there already: it is never deleted with the worktree. */
  keepBranch?: true
}

export const worktreeCalls = {
  'worktrees:root': (folder: unknown) => (isLocalPath(folder) ? repositoryRoot(folder) : null),
  'worktrees:list': (folder: unknown) => (isLocalPath(folder) ? listWorktrees(folder) : null),
  'worktrees:of': (folder: unknown) => (isLocalPath(folder) ? worktreeOf(folder) : null),
  'worktrees:from': (folder: unknown, bases: unknown) => (isLocalPath(folder) ? startingPoints(folder, baseOf(bases)) : null),
  'worktrees:has-changes': (root: unknown, path: unknown) => (isLocalPath(root) && isLocalPath(path) ? worktreeHasChanges(root, path) : false),
  'worktrees:create': async (folder: unknown, options: unknown, bases: unknown) => {
    if (!isLocalPath(folder)) return { ok: false, error: 'No folder' }
    const made = await createWorktree(folder, worktreeOptionsFrom(options), baseOf(bases))
    if (!made.ok) return made
    const mark = await markWorktree(made.path)
    // Without it, it could not be told from another later: it is not left behind unknown.
    if (mark) return { ...made, mark }
    await removeWorktree(made.root, made.path, made.branch, { discardChanges: true, dropBranch: true, keepBranch: made.keepsBranch === true })
    return { ok: false, error: 'The worktree could not be written to.' }
  },
  'worktrees:state': async ({ root, path, branch, mark }: MarkedTree): Promise<WorktreeState> => {
    const none: WorktreeState = { changes: [], ignored: [], unmerged: null }
    if (!existsSync(root)) return { ...none, repositoryGone: { folderLeft: existsSync(path) } }
    const found = await markedWorktree(root, path, mark)
    if (found === 'other') return { ...none, kept: 'other' }
    return found === 'gone' ? none : worktreeState(root, path, branch)
  },
  'worktrees:links': async ({ root, path, mark }: MarkedTree) => ((await markedWorktree(root, path, mark)) === 'there' ? worktreeLinks(path) : []),
  'worktrees:remove': async ({ root, path, branch, mark, keepBranch }: MarkedTree, options: { discardChanges: boolean; dropBranch: boolean }): Promise<RemoveWorktreeResult> => {
    if (!existsSync(root)) return { ok: false, reason: 'error', error: 'The repository is not there.' }
    const found = await markedWorktree(root, path, mark)
    if (found === 'other') return { ok: false, reason: 'error', error: 'What is there now is not the worktree Oyakata made.' }
    // Nothing of it is left but its branch, which may be another's by now.
    if (found === 'gone') return { ok: true, branch: 'kept' }
    return removeWorktree(root, path, branch, { discardChanges: options.discardChanges, dropBranch: options.dropBranch, keepBranch: keepBranch === true })
  },
}
