// What the app may ask of the worktrees of a repository on another machine: to read only. Runs
// there, with the same code as for a folder of this computer (worktrees.ts). A folder is asked about
// before a session is started in it, so these are not held to the sessions' folders as the calls of
// the other tables are: they tell the names and branches of worktrees, and nothing of any file.

import { isFullPath } from '../pathChecks'
import { listWorktrees, repositoryRoot, startingPoints, worktreeOf } from '../worktrees'

export const worktreeCalls = {
  'worktrees:root': (folder: unknown) => (isFullPath(folder) ? repositoryRoot(folder) : null),
  'worktrees:list': (folder: unknown) => (isFullPath(folder) ? listWorktrees(folder) : null),
  'worktrees:of': (folder: unknown) => (isFullPath(folder) ? worktreeOf(folder) : null),
  /** `base`: the branch the person set for that repository to start from. */
  'worktrees:from': (folder: unknown, base: unknown) => (isFullPath(folder) ? startingPoints(folder, () => (typeof base === 'string' ? base : undefined)) : null),
}
