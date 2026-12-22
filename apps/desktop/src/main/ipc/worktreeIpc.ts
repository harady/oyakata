import type { IpcMain } from 'electron'
import { realpath } from 'node:fs/promises'
import { archivedWorktreesToRemove, cleanupDays, parseState, repositoryPreference, worktreeToDelete } from '@oyakata/core'
import { appState } from '../appState'
import { programOnPath } from '../hiddenRun'
import { takeLoginShellEnv } from '../loginShellEnv'
import { allowRepoSetup, readRepoSetup } from '../repoSetup'
import { ending, ptys, starting } from '../mainContext'
import { mergedPullRequestHeads, viewPullRequest } from '../pullRequests'
import { isFullPath, isLocalPath } from '../pathChecks'
import { foundTerminal } from '../sessionHost'
import { addCleanupRecord, readCleanupRecords } from '../worktreeCleanupLog'
import { checkArchivedWorktree, cleanArchivedWorktree, createWorktree, createWorktreeForPullRequest, listWorktrees, madeWorktree, makeWorktreeAgain, matchesCheckoutLocation, removeWorktree, repositoryRoot, startingPoints, worktreeHasChanges, worktreeLinks, worktreeOf, worktreeOptionsFrom, worktreeState } from '../worktrees'

export function registerWorktreeIpc(ipcMain: IpcMain): void {
  // Only a definite miss can explain an empty result. No extra Git process.
  ipcMain.handle('git:missing', async () => (await takeLoginShellEnv()) &&
    programOnPath('git', process.platform, process.env.PATH, '.EXE;.COM') === false)
  // Worktrees for sessions (see worktrees.ts).
  ipcMain.handle('worktree:root', (_e, folder: unknown) => (isFullPath(folder) ? repositoryRoot(folder) : null))
  const preferredWorktreeBase = (root: string) => repositoryPreference(parseState(appState())?.settings, root, process.platform)?.base
  ipcMain.handle('worktree:create', async (_e, folder: unknown, options: unknown) => {
    if (!isFullPath(folder)) return { ok: false, error: 'No folder' }
    const chosen = worktreeOptionsFrom(options)
    if (chosen.pullRequest === undefined) return createWorktree(folder, chosen, preferredWorktreeBase)
    // On a pull request's branch: looked up here again, as GitHub has it now (the page's copy is not trusted).
    const found = await viewPullRequest(folder, chosen.pullRequest)
    return found.ok ? createWorktreeForPullRequest(folder, found.pullRequest, chosen) : found
  })
  ipcMain.handle('worktree:list', (_e, folder: unknown) => (isFullPath(folder) ? listWorktrees(folder) : null))
  // The setup command a repository carries (oyakata.yaml), and allowing the one that was shown.
  ipcMain.handle('worktree:repo-setup', (_e, root: unknown) => (isFullPath(root) ? readRepoSetup(root) : null))
  ipcMain.handle('worktree:allow-repo-setup', (_e, root: unknown, hash: unknown) =>
    isFullPath(root) && typeof hash === 'string' ? allowRepoSetup(root, hash) : false)
  ipcMain.handle('worktree:from', (_e, folder: unknown) =>
    isFullPath(folder) ? startingPoints(folder, preferredWorktreeBase) : null,
  )
  // A pull request named by a number, its page or `gh pr checkout`: as GitHub has it, to show before a worktree is made on it.
  ipcMain.handle('worktree:pull-request', (_e, folder: unknown, text: unknown) => viewPullRequest(folder, text))
  ipcMain.handle('worktree:of', (_e, folder: unknown) => (isFullPath(folder) ? worktreeOf(folder) : null))
  // Only a worktree of the app's own, in the repository's worktree folder, on a branch of the app's own.
  const sessionWorktree = madeWorktree
  const cleanupCandidates = async (days: number, requireCurrent = false) => {
    const snapshot = appState()
    const state = parseState(snapshot, { drafts: true })
    if (!state) return []
    const now = Date.now()
    const saved = new Map(state.sessions.map((s) => [s.id, s]))
    const due = archivedWorktreesToRemove(state, now, days).filter(({ sessionId, root, path, branch }) =>
      worktreeToDelete(state.sessions, saved.get(sessionId)!) && sessionWorktree(root, path, branch))
    if (!due.length) return []
    // Compare shared checkouts by their real locations too. A second session may have saved
    // the same folder under a different name (for instance the system temporary folder).
    const folders = new Set(state.sessions.flatMap((s) => s.worktree ? [s.cwd, s.worktree.path] : [s.cwd]))
    for (const tree of due) folders.add(tree.root)
    const physical = new Map(await Promise.all([...folders].filter(isLocalPath).map(async (path) =>
      [path, await realpath(path).catch(() => null)] as const)))
    const sessions = state.sessions.map((s) => ({
      ...s, cwd: physical.get(s.cwd) ?? s.cwd,
      worktree: s.worktree && { ...s.worktree, path: physical.get(s.worktree.path) ?? s.worktree.path },
    }))
    const eligible = new Set(archivedWorktreesToRemove({ ...state, sessions }, now, days).map((s) => s.sessionId))
    const byId = new Map(sessions.map((s) => [s.id, s]))
    if (requireCurrent && appState() !== snapshot) return []
    return due.flatMap(({ sessionId, root, path, branch }) => {
      const session = byId.get(sessionId)
      const realRoot = physical.get(root)
      const realPath = physical.get(path)
      if (!realRoot || !realPath || !isLocalPath(realRoot) || !isLocalPath(realPath) || !session || !eligible.has(sessionId) ||
          ptys.has(sessionId) || starting.has(sessionId) || ending.has(sessionId) || foundTerminal(sessionId) || !worktreeToDelete(sessions, session)) return []
      if (!matchesCheckoutLocation(root, path, realRoot, realPath)) return []
      return [{ id: sessionId, title: session.title, root: realRoot, path: realPath, savedPath: path, branch }]
    })
  }
  // Old enough to clean up: those safe to remove, and those kept because of what is in them.
  const cleanupReport = async (days: number) => {
    const ready = []
    const kept = []
    for (const tree of await cleanupCandidates(days)) {
      const found = await checkArchivedWorktree(tree)
      const shown = { id: tree.id, title: tree.title, branch: tree.branch, path: tree.path }
      if ('head' in found) {
        const dropsBranch = (await mergedPullRequestHeads(tree.root, tree.branch).catch((): string[] => [])).includes(found.head)
        ready.push({ ...shown, head: found.head, ...(dropsBranch ? { dropsBranch } : {}) })
      } else kept.push({ ...shown, reason: found.reason })
    }
    return { ready, kept }
  }
  ipcMain.handle('worktree:cleanup-preview', async () => (await cleanupReport(cleanupDays(undefined))).ready)
  ipcMain.handle('worktree:cleanup-report', async (_e, days: unknown) => ({ ...(await cleanupReport(cleanupDays(days))), records: await readCleanupRecords() }))
  ipcMain.handle('worktree:cleanup', async (_e, id: unknown, head: unknown, daysAsked?: unknown) => {
    if (typeof id !== 'string' || typeof head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return false
    const days = cleanupDays(daysAsked)
    const tree = (await cleanupCandidates(days)).find((candidate) => candidate.id === id)
    if (!tree) return false
    const removed = await cleanArchivedWorktree(tree, head, async () => (await cleanupCandidates(days, true)).some((candidate) =>
      candidate.id === id && candidate.root === tree.root && candidate.path === tree.path && candidate.savedPath === tree.savedPath && candidate.branch === tree.branch,
    ), (candidate) => mergedPullRequestHeads(candidate.root, candidate.branch))
    await addCleanupRecord({ at: Date.now(), title: tree.title || tree.branch, branch: tree.branch, removed: removed.removed, ...(removed.branchDeleted ? { branchDeleted: true } : {}) })
    return removed.removed
  })
  ipcMain.handle('worktree:has-changes', (_e, root: unknown, path: unknown) => {
    if (!isLocalPath(root) || !isLocalPath(path)) return false
    return worktreeHasChanges(root, path)
  })
  ipcMain.handle('worktree:state', (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = sessionWorktree(root, path, branch)
    return tree ? worktreeState(tree.root, tree.path, tree.branch) : { changes: [], ignored: [], unmerged: null }
  })
  ipcMain.handle('worktree:links', (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = sessionWorktree(root, path, branch)
    return tree ? worktreeLinks(tree.path) : []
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
