import type { IpcMain } from 'electron'
import { repositoriesInside } from '../repositoriesInside'
import { abortGitOperation, branchChanges, changeConflict, changeDiff, changeImages, comparisonBranches, comparisonCommits, continueGitOperation, discardChangeFile, gitOperation, stageChangeFile, stageDiffHunk } from '../changes'
import { changesPublishState, checkoutBranches, switchBranch, commitStagedChanges, confirmHistoryChange, draftChangesText, githubRepositoryOf, previewChangesPullRequest, previewChangesRepository, publishChangesPullRequest, publishChangesRepository, pullChangesBranch, pushChangesBranch } from '../changePublish'

export function registerChangesIpc(ipcMain: IpcMain): void {
  // What a session's folder has changed (see changes.ts). Only read.
  ipcMain.handle('changes:repositories', (_e, folders) => repositoriesInside(folders))
  ipcMain.handle('changes:list', (_e, folder, scope, comparison) => branchChanges(folder, scope, comparison))
  ipcMain.handle('changes:branches', (_e, folder) => comparisonBranches(folder))
  ipcMain.handle('changes:checkout-branches', (_e, folder) => checkoutBranches(folder))
  ipcMain.handle('changes:switch', (_e, folder, name, create, working, confirmed) => switchBranch(folder, name, create, working, confirmed))
  ipcMain.handle('changes:commits', (_e, folder) => comparisonCommits(folder))
  ipcMain.handle('changes:publish-state', (_e, folder, dialog) => changesPublishState(folder, dialog))
  ipcMain.handle('changes:confirm-history', (_e, folder, change, message) => confirmHistoryChange(folder, change, message))
  ipcMain.handle('changes:preview-repository', (_e, folder, revision) => previewChangesRepository(folder, revision))
  ipcMain.handle('changes:publish-repository', (_e, folder, revision, draft) => publishChangesRepository(folder, revision, draft))
  ipcMain.handle('changes:github-repository', (_e, folder) => githubRepositoryOf(folder))
  ipcMain.handle('changes:commit', (_e, folder, revision, message) => commitStagedChanges(folder, revision, message))
  ipcMain.handle('changes:push', (_e, folder, revision) => pushChangesBranch(folder, revision))
  ipcMain.handle('changes:pull', (_e, folder, revision) => pullChangesBranch(folder, revision))
  ipcMain.handle('changes:preview-pr', (_e, folder, revision) => previewChangesPullRequest(folder, revision))
  ipcMain.handle('changes:create-pr', (_e, folder, revision, draft) => publishChangesPullRequest(folder, revision, draft))
  ipcMain.handle('changes:draft-text', (_e, folder, revision, kind, sessionId, base) => draftChangesText(folder, revision, kind, sessionId, base))
  ipcMain.handle('changes:discard', (_e, folder, path, untracked) => discardChangeFile(folder, path, untracked))
  ipcMain.handle('changes:operation', (_e, folder) => gitOperation(folder))
  ipcMain.handle('changes:continue', (_e, folder, kind, token, withMarks) => continueGitOperation(folder, kind, token, withMarks))
  ipcMain.handle('changes:abort', (_e, folder, kind, token) => abortGitOperation(folder, kind, token))
  ipcMain.handle('changes:stage', (_e, folder, stage, path, oldPath, withMarks) => stageChangeFile(folder, stage, path, oldPath, withMarks))
  ipcMain.handle('changes:stage-hunk', (_e, folder, scope, path, revision, hunk) => stageDiffHunk(folder, scope, path, revision, hunk))
  ipcMain.handle('changes:images', (_e, folder, group, path, oldPath, scope, comparison) => changeImages(folder, group, path, oldPath, scope, comparison))
  ipcMain.handle('changes:conflict', (_e, folder, path) => changeConflict(folder, path))
  ipcMain.handle('changes:diff', (_e, folder, group, path, oldPath, scope, comparison, context) => changeDiff(folder, group, path, oldPath ?? undefined, scope, comparison, context))
}
