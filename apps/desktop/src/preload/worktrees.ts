// The part of the bridge (see index.ts) that is about worktrees and where a session works.

import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { WorktreesApi } from '../shared/api'

export const worktreesApi: WorktreesApi = {
  sleepWorktree: (sessionId, path) => ipcRenderer.invoke('pty:sleep-worktree', sessionId, path),
  onWorktreeSlept: (listener) => {
    const handler = (_e: IpcRendererEvent, ids: string[]) => listener(ids)
    ipcRenderer.on('pty:worktree-slept', handler)
    return () => ipcRenderer.removeListener('pty:worktree-slept', handler)
  },
  worktreesTogether: (folder, others) => ipcRenderer.invoke('worktree:together', folder, others),
  createWorktree: (folder, options) => ipcRenderer.invoke('worktree:create', folder, options),
  worktreeStartingPoints: (folder) => ipcRenderer.invoke('worktree:from', folder),
  worktreePullRequest: (folder, text) => ipcRenderer.invoke('worktree:pull-request', folder, text),
  worktreeState: (root, path, branch, used) => ipcRenderer.invoke('worktree:state', root, path, branch, used),
  worktreeLinks: (root, path, branch) => ipcRenderer.invoke('worktree:links', root, path, branch),
  cleanArchivedWorktree: (id, head, days) => ipcRenderer.invoke('worktree:cleanup', id, head, days),
  archivedWorktreeReport: (days) => ipcRenderer.invoke('worktree:cleanup-report', days),
  worktreeHasChanges: (root, path) => ipcRenderer.invoke('worktree:has-changes', root, path),
  listWorktrees: (folder) => ipcRenderer.invoke('worktree:list', folder),
  terminalTrust: (vendor, folder, worktree) => ipcRenderer.invoke('terminal:trust', vendor, folder, worktree),
  realPlaces: (folders) => ipcRenderer.invoke('folder:real-places', folders),
  tellPlaces: (folders) => ipcRenderer.invoke('folder:tell-places', folders),
  worktreeOf: (folder) => ipcRenderer.invoke('worktree:of', folder),
  workLocationPlan: (sessionId, target, takes) => ipcRenderer.invoke('work-location:plan', sessionId, target, takes),
  changeWorkLocation: (sessionId, target, revision, trusted, takes) => ipcRenderer.invoke('work-location:change', sessionId, target, revision, trusted, takes),
  archiveCommand: (sessionId) => ipcRenderer.invoke('worktree:archive-command', sessionId),
  runArchiveCommand: (sessionId, shown) => ipcRenderer.invoke('worktree:archive-command-run', sessionId, shown),
  stopArchiveCommand: (sessionId) => ipcRenderer.invoke('worktree:archive-command-stop', sessionId),
  removeWorktree: (root, path, branch, options) => ipcRenderer.invoke('worktree:remove', root, path, branch, options),
  makeWorktreeAgain: (root, path, branch) => ipcRenderer.invoke('worktree:again', root, path, branch),
}
