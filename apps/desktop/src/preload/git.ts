// The part of the bridge (see index.ts) that is about repositories, their branches and changes.

import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { GitApi } from '../shared/api'

export const gitApi: GitApi = {
  cloneRepository: (address, parent) => ipcRenderer.invoke('git:clone', address, parent),
  cancelClone: () => ipcRenderer.invoke('git:clone-cancel'),
  onCloneProgress: (listener) => {
    const handler = (_e: IpcRendererEvent, progress: { step: string; percent: number | null }) => listener(progress)
    ipcRenderer.on('git:clone-progress', handler)
    return () => ipcRenderer.removeListener('git:clone-progress', handler)
  },
  repositoryRoot: (folder) => ipcRenderer.invoke('worktree:root', folder),
  repoSetup: (root) => ipcRenderer.invoke('worktree:repo-setup', root),
  allowRepoSetup: (root, hash) => ipcRenderer.invoke('worktree:allow-repo-setup', root, hash),
  gitMissing: () => ipcRenderer.invoke('git:missing'),
  gitHead: (folder) => ipcRenderer.invoke('folder:head', folder),
  repositoriesInside: (folders) => ipcRenderer.invoke('changes:repositories', folders),
  onFoldersElsewhere: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('changes:look-again', handler)
    return () => ipcRenderer.removeListener('changes:look-again', handler)
  },
  branchChanges: (folder, scope, comparison) => ipcRenderer.invoke('changes:list', folder, scope, comparison),
  comparisonBranches: (folder) => ipcRenderer.invoke('changes:branches', folder),
  checkoutBranches: (folder) => ipcRenderer.invoke('changes:checkout-branches', folder),
  switchBranch: (folder, name, create, working, confirmed, commit) => ipcRenderer.invoke('changes:switch', folder, name, create, working, confirmed, commit),
  comparisonCommits: (folder) => ipcRenderer.invoke('changes:commits', folder),
  commitEmail: (folder) => ipcRenderer.invoke('changes:commit-email', folder),
  changesPublishState: (folder, dialog) => ipcRenderer.invoke('changes:publish-state', folder, dialog),
  confirmHistoryChange: (folder, change, message) => ipcRenderer.invoke('changes:confirm-history', folder, change, message),
  undoLastCommit: (folder, revision) => ipcRenderer.invoke('changes:undo-commit', folder, revision),
  previewChangesRepository: (folder, revision) => ipcRenderer.invoke('changes:preview-repository', folder, revision),
  publishChangesRepository: (folder, revision, draft) => ipcRenderer.invoke('changes:publish-repository', folder, revision, draft),
  githubRepositoryOf: (folder) => ipcRenderer.invoke('changes:github-repository', folder),
  commitStagedChanges: (folder, revision, message) => ipcRenderer.invoke('changes:commit', folder, revision, message),
  commitAllChanges: (folder, revision, message) => ipcRenderer.invoke('changes:commit-all', folder, revision, message),
  pushChangesBranch: (folder, revision) => ipcRenderer.invoke('changes:push', folder, revision),
  stopChangesPush: (folder) => ipcRenderer.invoke('changes:stop-push', folder),
  changesPushProgress: (folder) => ipcRenderer.invoke('changes:push-progress', folder),
  pullChangesBranch: (folder, revision) => ipcRenderer.invoke('changes:pull', folder, revision),
  mergeChangesBranch: (folder, revision) => ipcRenderer.invoke('changes:merge-origin', folder, revision),
  previewChangesPullRequest: (folder, revision) => ipcRenderer.invoke('changes:preview-pr', folder, revision),
  publishChangesPullRequest: (folder, revision, draft) => ipcRenderer.invoke('changes:create-pr', folder, revision, draft),
  draftChangesText: (folder, revision, kind, sessionId, base) => ipcRenderer.invoke('changes:draft-text', folder, revision, kind, sessionId, base),
  changeStamps: (folder, paths) => ipcRenderer.invoke('changes:stamps', folder, paths),
  discardChangeFile: (folder, path, untracked, stamp, unkeptToo) => ipcRenderer.invoke('changes:discard', folder, path, untracked, stamp, unkeptToo),
  discardChangeFiles: (folder, files, unkeptToo) => ipcRenderer.invoke('changes:discard-all', folder, files, unkeptToo),
  stageChangeFiles: (folder, stage, files) => ipcRenderer.invoke('changes:stage-all', folder, stage, files),
  gitOperation: (folder) => ipcRenderer.invoke('changes:operation', folder),
  continueGitOperation: (folder, kind, token, withMarks) => ipcRenderer.invoke('changes:continue', folder, kind, token, withMarks),
  abortGitOperation: (folder, kind, token) => ipcRenderer.invoke('changes:abort', folder, kind, token),
  stageChangeFile: (folder, stage, path, oldPath, withMarks) => ipcRenderer.invoke('changes:stage', folder, stage, path, oldPath, withMarks),
  discardDiffHunk: (folder, path, revision, hunk, unkeptToo) => ipcRenderer.invoke('changes:discard-hunk', folder, path, revision, hunk, unkeptToo),
  stageDiffHunk: (folder, scope, path, revision, hunk) => ipcRenderer.invoke('changes:stage-hunk', folder, scope, path, revision, hunk),
  openChangePreviews: (folder, group, path, oldPath, scope, comparison, known) =>
    ipcRenderer.invoke('html-preview:open-change', folder, group, path, oldPath, scope, comparison, known),
  changeFilePath: (folder, path) => ipcRenderer.invoke('files:change-path', folder, path),
  submoduleChanges: (folder, group, path, scope, comparison, oldPath) => ipcRenderer.invoke('changes:submodule', folder, group, path, scope, comparison, oldPath),
  submoduleDiff: (folder, group, path, file, oldFile, scope, comparison, oldPath) => ipcRenderer.invoke('changes:submodule-diff', folder, group, path, file, oldFile, scope, comparison, oldPath),
  changeImages: (folder, group, path, oldPath, scope, comparison) => ipcRenderer.invoke('changes:images', folder, group, path, oldPath, scope, comparison),
  changeConflict: (folder, path) => ipcRenderer.invoke('changes:conflict', folder, path),
  conflictPlaces: (folder, path) => ipcRenderer.invoke('changes:conflict-places', folder, path),
  changeDiff: (folder, group, path, oldPath, scope, comparison, context) => ipcRenderer.invoke('changes:diff', folder, group, path, oldPath, scope, comparison, context),
}
