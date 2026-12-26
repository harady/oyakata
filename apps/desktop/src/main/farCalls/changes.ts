// What may be asked about the changes of a folder on another machine, and done with them. Each is the
// function that does it for a folder here, run there by the folder worker, so its own limits hold
// there too: a folder of a session, a path that stays in the repository, no filters before it is
// trusted, and nothing written unless the checkout is still as it was shown.

import { changesPublishState, checkoutBranches, commitAllChanges, commitStagedChanges, confirmHistoryChange, pullRequestFrom, mergeChangesBranch, pullChangesBranch, pushChangesBranch, changesPushProgress, stopChangesPush, switchBranch, undoLastCommit } from '../changePublish'
import { abortGitOperation, branchChanges, changeConflict, changeStamps, changeDiff, changeImages, comparisonBranches, comparisonCommits, continueGitOperation, discardChangeFile, discardDiffHunk, folderOk, gitOperation, stageChangeFile, stageDiffHunk } from '../changes'
import { discardChangeFiles, stageChangeFiles } from '../changesAtOnce'
import { commitEmail } from '../commitEmail'
import { repositoriesInside } from '../repositoriesInside'
import { submoduleChanges, submoduleDiff } from '../submoduleChanges'
import { gitHead } from '../worktrees'

/** Those that only read. */
export const changeCalls = {
  'folder:head': async (folder: unknown) => (folderOk(folder) ? gitHead(folder) : null),
  'changes:repositories': (folders: unknown) => repositoriesInside(Array.isArray(folders) ? folders.filter(folderOk) : []),
  'changes:list': branchChanges,
  'changes:branches': comparisonBranches,
  'changes:commits': comparisonCommits,
  'changes:operation': gitOperation,
  'changes:diff': changeDiff,
  'changes:submodule': submoduleChanges,
  'changes:submodule-diff': submoduleDiff,
  'changes:images': changeImages,
  'changes:conflict': changeConflict,
  'changes:stamps': changeStamps,
  'changes:commit-email': commitEmail,
  'changes:publish-state': changesPublishState,
  /** For a pull request the app makes itself (see farPullRequest.ts). */
  'changes:pull-request-from': pullRequestFrom,
  'changes:checkout-branches': checkoutBranches,
  'changes:push-progress': changesPushProgress,
}

/** Those that change the checkout, its branches or its origin, each asked for by a press of the person's. */
export const changeActions = {
  'changes:stage': stageChangeFile,
  'changes:stage-hunk': stageDiffHunk,
  'changes:stage-all': stageChangeFiles,
  'changes:discard': (folder: unknown, path: unknown, untracked: unknown, stamp: unknown) => discardChangeFile(folder, path, untracked, stamp),
  'changes:discard-all': (folder: unknown, files: unknown) => discardChangeFiles(folder, files),
  'changes:discard-hunk': discardDiffHunk,
  'changes:continue': continueGitOperation,
  'changes:abort': abortGitOperation,
  'changes:commit': commitStagedChanges,
  'changes:commit-all': commitAllChanges,
  'changes:confirm-history': confirmHistoryChange,
  'changes:undo-commit': undoLastCommit,
  'changes:push': pushChangesBranch,
  'changes:stop-push': stopChangesPush,
  'changes:pull': pullChangesBranch,
  'changes:merge-origin': mergeChangesBranch,
  'changes:switch': switchBranch,
}
