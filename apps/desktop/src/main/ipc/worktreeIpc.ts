import type { IpcMain } from 'electron'
import { isAbsolute } from 'node:path'
import { archivedWorktreesToRemove, isNetworkPath, parseState, repositoryPreference, worktreeToDelete } from '@oyakata/core'
import { appState } from '../appState'
import { ending, ptys, starting } from '../mainContext'
import { viewPullRequest } from '../pullRequests'
import { foundTerminal } from '../sessionHost'
import { cleanArchivedWorktree, cleanArchivedWorktreeHead, createWorktree, createWorktreeForPullRequest, listWorktrees, madeWorktree, makeWorktreeAgain, removeWorktree, repositoryRoot, startingPoints, worktreeHasChanges, worktreeOf, worktreeOptionsFrom, worktreeState } from '../worktrees'

export function registerWorktreeIpc(ipcMain: IpcMain): void {
  // Worktrees for sessions (see worktrees.ts).
  ipcMain.handle('worktree:root', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) ? repositoryRoot(folder) : null))
  const preferredWorktreeBase = (root: string) => repositoryPreference(parseState(appState())?.settings, root, process.platform)?.base
  ipcMain.handle('worktree:create', async (_e, folder: unknown, options: unknown) => {
    if (typeof folder !== 'string' || !isAbsolute(folder)) return { ok: false, error: 'No folder' }
    const chosen = worktreeOptionsFrom(options)
    if (chosen.pullRequest === undefined) return createWorktree(folder, chosen, preferredWorktreeBase)
    // On a pull request's branch: looked up here again, as GitHub has it now (the page's copy is not trusted).
    const found = await viewPullRequest(folder, chosen.pullRequest)
    return found.ok ? createWorktreeForPullRequest(folder, found.pullRequest, chosen) : found
  })
  ipcMain.handle('worktree:list', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) ? listWorktrees(folder) : null))
  ipcMain.handle('worktree:from', (_e, folder: unknown) =>
    typeof folder === 'string' && isAbsolute(folder) ? startingPoints(folder, preferredWorktreeBase) : null,
  )
  // A pull request named by a number, its page or `gh pr checkout`: as GitHub has it, to show before a worktree is made on it.
  ipcMain.handle('worktree:pull-request', (_e, folder: unknown, text: unknown) => viewPullRequest(folder, text))
  ipcMain.handle('worktree:of', (_e, folder: unknown) => (typeof folder === 'string' && isAbsolute(folder) ? worktreeOf(folder) : null))
  // Only a worktree of the app's own, in the repository's worktree folder, on a branch of the app's own.
  const sessionWorktree = madeWorktree
  const cleanupCandidates = () => {
    const state = parseState(appState(), { drafts: true })
    if (!state) return []
    const byId = new Map(state.sessions.map((s) => [s.id, s]))
    return archivedWorktreesToRemove(state, Date.now()).flatMap(({ sessionId, root, path, branch }) => {
      const session = byId.get(sessionId)
      if (!session || ptys.has(sessionId) || starting.has(sessionId) || ending.has(sessionId) || foundTerminal(sessionId) ||
          !worktreeToDelete(state.sessions, session) || !sessionWorktree(root, path, branch)) return []
      return [{ id: sessionId, title: session.title, root, path, branch }]
    })
  }
  ipcMain.handle('worktree:cleanup-preview', async () => {
    const found = []
    for (const tree of cleanupCandidates()) {
      const head = await cleanArchivedWorktreeHead(tree)
      if (head) found.push({ id: tree.id, title: tree.title, branch: tree.branch, path: tree.path, head })
    }
    return found
  })
  ipcMain.handle('worktree:cleanup', async (_e, id: unknown, head: unknown) => {
    if (typeof id !== 'string' || typeof head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return false
    const tree = cleanupCandidates().find((candidate) => candidate.id === id)
    return tree ? cleanArchivedWorktree(tree, head, () => cleanupCandidates().some((candidate) =>
      candidate.id === id && candidate.root === tree.root && candidate.path === tree.path && candidate.branch === tree.branch,
    )) : false
  })
  ipcMain.handle('worktree:has-changes', (_e, root: unknown, path: unknown) => {
    if (typeof root !== 'string' || typeof path !== 'string' || !isAbsolute(root) || !isAbsolute(path) ||
      isNetworkPath(root) || isNetworkPath(path)) return false
    return worktreeHasChanges(root, path)
  })
  ipcMain.handle('worktree:state', (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = sessionWorktree(root, path, branch)
    return tree ? worktreeState(tree.root, tree.path, tree.branch) : { changes: [], ignored: [], unmerged: null }
  })
  // A session's worktree taken away outside the app, made again where it was: only one a session has.
  ipcMain.handle('worktree:again', (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = parseState(appState())?.sessions.find((s) => s.worktree && s.worktree.root === root && s.worktree.path === path && s.worktree.branch === branch)?.worktree
    return tree ? makeWorktreeAgain(tree.root, tree.path, tree.branch) : { ok: false, error: 'Not a worktree of a session.' }
  })
  ipcMain.handle('worktree:remove', (_e, root: unknown, path: unknown, branch: unknown, options: unknown) => {
    const tree = sessionWorktree(root, path, branch)
    if (!tree) return { ok: false, reason: 'error', error: 'Not a worktree of a session' }
    const o = (options ?? {}) as { discardChanges?: unknown; dropBranch?: unknown }
    // A branch that was there before its worktree is never deleted, whatever the page asks.
    return removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: o.discardChanges === true, dropBranch: o.dropBranch === true, keepBranch: tree.keepBranch === true })
  })
}
