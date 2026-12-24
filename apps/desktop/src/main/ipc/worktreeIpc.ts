import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, normalize } from 'node:path'
import { archivedWorktreesToRemove, cleanupDays, isFolderIn, machineKey, parsePlace, parseState, repositoryPreference, withWorktreesMadeWith, worktreeOptions, worktreesToDelete, worktreeToDelete, type OtherWorktree } from '@oyakata/core'
import { appState, savedSettings } from '../appState'
import type { ArchivedWorktreesApart } from '../../shared/api'
import { placesTold } from '../../shared/placesTold'
import { archiveCommandOf, runArchiveCommand, stopArchiveCommand } from '../archiveCommand'
import { realChosenPlace } from '../drivePath'
import { isFar } from '../farFiles'
import { showsElsewhere } from '../farPages'
import { repositoryToAgree } from '../farRepositories'
import { checkFarArchived, cleanFarArchived, createFarWorktree, farRepositoryRoot, farStartingPoints, farWorktreeHasChanges, farWorktreeLinks, farWorktreeOf, farWorktreeState, listFarWorktrees, madeFarWorktree, makeFarWorktreeAgain, removeFarWorktree } from '../farWorktrees'
import { programOnPath } from '../hiddenRun'
import { takeLoginShellEnv } from '../loginShellEnv'
import { gitOnlyOffersTools } from '../macGit'
import { allowRepoSetup, readRepoSetup } from '../repoSetup'
import { quitState } from '../quit'
import { keepSetup, parseSetup, takeSetup } from '../worktreeSetups'
import { reachForFolder } from '../machineReady'
import { realPlaces, tellPlaces } from '../realPlaces'
import { ending, ptys, starting } from '../mainContext'
import { mergedPullRequestHeads, viewPullRequest } from '../pullRequests'
import { isFullPath, isLocalPath } from '../pathChecks'
import { foundTerminal, runsOnMachine } from '../sessionHost'
import { addCleanupRecord, readCleanupRecords } from '../worktreeCleanupLog'
import { submodulesEnd } from '../worktreeSubmodules'
import { othersForWorktrees, pullRequestNeedsTrust, worktreeNeedsTrust } from '../worktreeTrust'
import { checkArchivedWorktree, cleanArchivedWorktree, createWorktreeForPullRequest, createWorktrees, inRepository, listWorktrees, madeWorktree, makeWorktreeAgain, matchesCheckoutLocation, removeWorktree, repositoryRoot, startingPoints, worktreeHasChanges, worktreeLinks, worktreeOf, worktreeOptionsFrom, worktreesTogether, worktreeState, withLinks } from '../worktrees'

export function registerWorktreeIpc(ipcMain: IpcMain): void {
  // Only a definite miss can explain an empty result. No extra Git process.
  ipcMain.handle('git:missing', async () => (await takeLoginShellEnv()) &&
    (gitOnlyOffersTools() || programOnPath('git', process.platform, process.env.PATH, '.EXE;.COM') === false))
  /** Reads something of the worktrees of a folder's repository: on this computer, or on the machine the folder is on. */
  const read = <T>(here: (folder: string) => Promise<T>, there: (folder: string) => Promise<T>) => (e: IpcMainInvokeEvent, folder: unknown): Promise<T> | null => {
    if (!isFar(folder)) return isFullPath(folder) ? here(folder) : null
    showsElsewhere(e.sender)
    return there(folder)
  }
  // Worktrees for sessions (see worktrees.ts).
  ipcMain.handle('worktree:root', (_e, folder: unknown) => (isFullPath(folder) ? repositoryRoot(folder) : null))
  const preferredWorktreeBase = (root: string) => repositoryPreference(parseState(appState())?.settings, root, process.platform)?.base
  ipcMain.handle('worktree:create', async (_e, folder: unknown, options: unknown) => {
    const trusted = (options as { trusted?: unknown } | undefined)?.trusted
    if (isFar(folder)) {
      const chosen = worktreeOptionsFrom(options)
      try {
        const untrusted = await worktreeNeedsTrust(folder, typeof trusted === 'string' ? trusted : undefined)
        if (untrusted) return untrusted
        if (chosen.pullRequest === undefined) return await createFarWorktree(folder, chosen, savedSettings())
        const found = await viewPullRequest(folder, chosen.pullRequest)
        if (!found.ok) return found
        const { trustedPullRequest, agreed } = options as { trustedPullRequest?: unknown; agreed?: unknown }
        const unknown = pullRequestNeedsTrust(found.pullRequest, trustedPullRequest)
        if (unknown) return unknown
        // Its branch and commit are told to that machine: only of a repository the person agreed to.
        const agree = repositoryToAgree((await farRepositoryRoot(folder)) ?? folder, found.pullRequest.url, agreed)
        return agree ? { ok: false, error: 'The pull request could not be read.', ...(agree.repository ? { agree } : {}) } : await createFarWorktree(folder, chosen, savedSettings(), found.pullRequest)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
    if (!isFullPath(folder)) return { ok: false, error: 'No folder' }
    const untrusted = await worktreeNeedsTrust(folder, typeof trusted === 'string' ? trusted : undefined)
    if (untrusted) return untrusted
    const chosen = worktreeOptionsFrom(options)
    const { others, untrusted: leftOut } = await othersForWorktrees(folder, (options as { others?: unknown } | undefined)?.others)
    if (chosen.pullRequest === undefined) {
      const made = await createWorktrees(folder, others, chosen, preferredWorktreeBase)
      return made.ok && leftOut.length && !chosen.ownOnly ? { ...made, untrusted: leftOut } : made
    }
    // On a pull request's branch: looked up here again, as GitHub has it now (the page's copy is not trusted).
    const found = await viewPullRequest(folder, chosen.pullRequest)
    if (!found.ok) return found
    const unknown = pullRequestNeedsTrust(found.pullRequest, (options as { trustedPullRequest?: unknown }).trustedPullRequest)
    return unknown ?? withLinks(await createWorktreeForPullRequest(folder, found.pullRequest, chosen), folder, others)
  })
  ipcMain.handle('worktree:together', async (_e, folder: unknown, asked: unknown) => {
    if (!isFullPath(folder)) return { base: null, apart: [], noTree: [], untrusted: [] }
    const { others, untrusted } = await othersForWorktrees(folder, asked)
    const chosen = worktreeOptions(savedSettings()).folder
    return { ...(await worktreesTogether(folder, others, typeof chosen === 'string' && isAbsolute(chosen) ? normalize(chosen) : null)), untrusted }
  })
  ipcMain.handle('worktree:list', read(listWorktrees, listFarWorktrees))
  // The setup command a repository carries (oyakata.yaml), and allowing the one that was shown.
  ipcMain.handle('worktree:repo-setup', (_e, root: unknown) => (isFullPath(root) || isFar(root) ? readRepoSetup(root) : null))
  ipcMain.handle('worktree:allow-repo-setup', (_e, root: unknown, hash: unknown) =>
    (isFullPath(root) || isFar(root)) && typeof hash === 'string' ? allowRepoSetup(root, hash) : false)
  // Which sessions wait for it, beyond their page. One that ends as the app quits was ended by it, and did not fail.
  ipcMain.on('worktree:keep-setup', (e, sessionId: unknown, setup: unknown) => {
    if (typeof sessionId === 'string' && !quitState.agreed) keepSetup(sessionId, e.sender.id, parseSetup(setup))
  })
  ipcMain.handle('worktree:take-setup', (e, sessionId: unknown) => (typeof sessionId === 'string' ? takeSetup(sessionId, e.sender.id) : null))
  // The command to run before a session's worktree is deleted (see archiveCommand.ts).
  ipcMain.handle('worktree:archive-command', (_e, id: unknown) => (typeof id === 'string' ? archiveCommandOf(id) : null))
  ipcMain.handle('worktree:archive-command-run', (_e, id: unknown, shown: unknown) =>
    typeof id === 'string' && typeof shown === 'string' ? runArchiveCommand(id, shown) : { ok: false, why: 'changed', output: '' })
  ipcMain.handle('worktree:archive-command-stop', (_e, id: unknown) => { if (typeof id === 'string') stopArchiveCommand(id) })
  ipcMain.handle('worktree:from', read((folder) => startingPoints(folder, preferredWorktreeBase), (folder) => farStartingPoints(folder, savedSettings())))
  // A pull request named by a number, its page or `gh pr checkout`: as GitHub has it, to show before a worktree is made on it.
  ipcMain.handle('worktree:pull-request', (_e, folder: unknown, text: unknown) => viewPullRequest(folder, text))
  const onlyLocal = (folders: unknown) => (Array.isArray(folders) ? folders : []).map((folder) => (isLocalPath(folder) ? folder : null))
  ipcMain.handle('folder:real-places', (_e, folders: unknown) => realPlaces(onlyLocal(folders)))
  ipcMain.handle('folder:tell-places', (_e, folders: unknown) => tellPlaces(onlyLocal(folders)))
  ipcMain.handle('worktree:of', async (e, folder: unknown) => {
    const found = await read(worktreeOf, farWorktreeOf)(e, folder)
    return found && withWorktreesMadeWith(found, parseState(appState())?.sessions ?? [])
  })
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
    const asked = [...folders]
    const placeOf = placesTold(asked, await tellPlaces(onlyLocal(asked)))
    const physical = new Map(asked.map((folder) => [folder, placeOf(folder)]))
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
      const others = worktreesToDelete(sessions, session).slice(0, -1).filter((other) => sessionWorktree(other.root, other.path, other.branch))
      // Another session may work in it by another name of the folder: it stays, and the report says so.
      const unsure = state.sessions.some((s) => s.id !== sessionId && [s.cwd, s.worktree?.path].some((folder) => folder && physical.get(folder) === null))
      return [{ unsure, id: sessionId, title: session.title, root: realRoot, path: realPath, savedPath: path, branch, others, elsewhere: sessions.filter((s) => s.id !== sessionId).map((s) => s.cwd) }]
    })
  }
  /** The worktrees made with one, in its project's other repositories, as they are on the disk; null when one cannot be told. */
  const othersOnDisk = async ({ others, elsewhere }: { others: readonly OtherWorktree[]; elsewhere: readonly string[] }) => {
    const found: (OtherWorktree & { savedPath: string })[] = []
    for (const { root, path, branch } of others) {
      if (!isLocalPath(root) || !isLocalPath(path)) return null
      if (!existsSync(path)) continue
      const [realRoot, realPath] = await Promise.all([root, path].map((p) => realChosenPlace(p).catch(() => null)))
      if (!realRoot || !realPath || !isLocalPath(realRoot) || !isLocalPath(realPath) || !matchesCheckoutLocation(root, path, realRoot, realPath)) return null
      // Another session works in it, by another name of the folder.
      if (elsewhere.some((cwd) => isFolderIn(cwd, realPath))) return null
      found.push({ root: realRoot, path: realPath, savedPath: path, branch })
    }
    return found
  }
  /** Whether a worktree can go, with those made with it: what is in any of them keeps them all. */
  const checkWithOthers = async (tree: Awaited<ReturnType<typeof cleanupCandidates>>[number]) => {
    if (tree.unsure) return { reason: 'other' as const }
    const found = await checkArchivedWorktree(tree)
    if (!('head' in found)) return found
    const others = await othersOnDisk(tree)
    if (!others) return { reason: 'other' as const }
    const heads: string[] = []
    for (const other of others) {
      const its = await checkArchivedWorktree(other)
      if (!('head' in its)) return its
      heads.push(its.head)
    }
    return { head: found.head, others: others.map((other, i) => ({ ...other, head: heads[i]! })) }
  }
  /** Those the app made on other machines; what is in one is looked at there, by `used` for the other sessions' folders. */
  const farCleanupCandidates = (days: number) => {
    const state = parseState(appState(), { drafts: true })
    if (!state) return []
    return archivedWorktreesToRemove(state, Date.now(), days).flatMap(({ sessionId: id, root, path, branch }) => {
      const tree = madeFarWorktree(root, path, branch)
      const session = state.sessions.find((s) => s.id === id)!
      if (!tree || worktreesToDelete(state.sessions, session).length !== 1) return []
      if (ptys.has(id) || starting.has(id) || ending.has(id) || runsOnMachine(parsePlace(tree.root)!.machine!, id)) return []
      const used = state.sessions.filter((s) => s.id !== id).flatMap((s) => (s.worktree ? [s.cwd, s.worktree.path] : [s.cwd]))
      return [{ id, title: session.title, tree, used }]
    })
  }
  const wentInAt = async (root: string, branch: string, head: string) => (await mergedPullRequestHeads(root, branch).catch((): string[] => [])).includes(head)
  // Old enough to clean up: those safe to remove, and those kept because of what is in them.
  const cleanupReport = async (days: number) => {
    const ready = []
    const kept = []
    for (const tree of await cleanupCandidates(days)) {
      const found = await checkWithOthers(tree)
      const shown = { id: tree.id, title: tree.title, branch: tree.branch, path: tree.path }
      if ('head' in found) {
        const dropsBranch = await wentInAt(tree.root, tree.branch, found.head)
        ready.push({ ...shown, head: found.head, ...(dropsBranch ? { dropsBranch } : {}) })
      } else kept.push({ ...shown, reason: found.reason })
    }
    // A machine that is not connected is not connected to for this: the page says so, and offers it.
    const apart = new Map<string | null, ArchivedWorktreesApart>()
    for (const { id, title, tree, used } of farCleanupCandidates(days)) {
      const key = machineKey(tree.root)
      const found = apart.has(key) ? 'apart' : await checkFarArchived(tree, used)
      const shown = { id, title, branch: tree.branch, path: tree.path }
      if (found === 'apart') apart.set(key, { machine: parsePlace(tree.root)!.machine!, count: (apart.get(key)?.count ?? 0) + 1 })
      else if (found && 'head' in found) {
        const dropsBranch = !tree.keepBranch && (await wentInAt(tree.root, tree.branch, found.head))
        ready.push({ ...shown, head: found.head, ...(dropsBranch ? { dropsBranch } : {}) })
      } else if (found) kept.push({ ...shown, reason: found.reason })
    }
    return { ready, kept, apart: [...apart.values()] }
  }
  ipcMain.handle('worktree:cleanup-report', async (e, days: unknown) => {
    const report = await cleanupReport(cleanupDays(days))
    if (report.apart.length) showsElsewhere(e.sender)
    return { ...report, records: await readCleanupRecords() }
  })
  ipcMain.handle('worktree:cleanup', async (_e, id: unknown, head: unknown, daysAsked?: unknown) => {
    if (typeof id !== 'string' || typeof head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return false
    const days = cleanupDays(daysAsked)
    const tree = (await cleanupCandidates(days)).find((candidate) => candidate.id === id)
    if (tree?.unsure) return false
    if (!tree) {
      const found = () => farCleanupCandidates(days).find((candidate) => candidate.id === id)
      const far = found()?.tree
      if (!far) return false
      const merged = await wentInAt(far.root, far.branch, head)
      // As the sessions are now that GitHub has answered.
      const now = found()
      if (now?.tree !== far) return false
      const done = await cleanFarArchived(far, now.used, head, merged)
      if (done === 'apart') return done
      await addCleanupRecord({ at: Date.now(), title: now.title || far.branch, branch: far.branch, ...done })
      return done.removed
    }
    const stillEligible = async () => (await cleanupCandidates(days, true)).some((candidate) =>
      !candidate.unsure && candidate.id === id && candidate.root === tree.root && candidate.path === tree.path && candidate.savedPath === tree.savedPath && candidate.branch === tree.branch,
    )
    // Those made with it first: while its own is there, the session is still offered.
    if (tree.others.length) {
      const found = await checkWithOthers(tree)
      if (!('others' in found) || found.head !== head) return false
      for (const other of found.others) {
        const gone = await cleanArchivedWorktree(other, other.head, stillEligible, (candidate) => mergedPullRequestHeads(candidate.root, candidate.branch))
        if (!gone.removed) return false
      }
    }
    const removed = await cleanArchivedWorktree(tree, head, stillEligible, (candidate) => mergedPullRequestHeads(candidate.root, candidate.branch))
    await addCleanupRecord({ at: Date.now(), title: tree.title || tree.branch, branch: tree.branch, removed: removed.removed, ...(removed.branchDeleted ? { branchDeleted: true } : {}) })
    return removed.removed
  })
  ipcMain.handle('worktree:has-changes', (_e, root: unknown, path: unknown) => {
    if (isFar(root) && isFar(path)) return farWorktreeHasChanges(root, path)
    if (!isLocalPath(root) || !isLocalPath(path)) return false
    return worktreeHasChanges(root, path)
  })
  const foldersOf = (used: unknown) => (Array.isArray(used) ? used.filter((folder) => typeof folder === 'string') : [])
  ipcMain.handle('worktree:state', async (_e, root: unknown, path: unknown, branch: unknown, used: unknown) => {
    const far = madeFarWorktree(root, path, branch)
    if (far) {
      const state = await farWorktreeState(far, foldersOf(used))
      return state.kept === 'apart' && (await reachForFolder(parsePlace(far.root)!.machine!)) ? farWorktreeState(far, foldersOf(used)) : state
    }
    const tree = sessionWorktree(root, path, branch)
    return tree ? worktreeState(tree.root, tree.path, tree.branch) : { changes: [], ignored: [], unmerged: null }
  })
  ipcMain.handle('worktree:links', (_e, root: unknown, path: unknown, branch: unknown) => {
    const far = madeFarWorktree(root, path, branch)
    if (far) return farWorktreeLinks(far)
    const tree = sessionWorktree(root, path, branch)
    return tree ? worktreeLinks(tree.path) : []
  })
  // A session's worktree taken away outside the app, made again where it was: only one a session has.
  ipcMain.handle('worktree:again', async (_e, root: unknown, path: unknown, branch: unknown) => {
    const tree = parseState(appState())?.sessions.find((s) => s.worktree && s.worktree.root === root && s.worktree.path === path && s.worktree.branch === branch)?.worktree
    if (!tree) return { ok: false, error: 'Not a worktree of a session.' }
    if (isFar(tree.root)) {
      const refused = await worktreeNeedsTrust(tree.root).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
      return refused ?? makeFarWorktreeAgain(tree)
    }
    const untrusted = await worktreeNeedsTrust(tree.root)
    if (untrusted) return untrusted
    // One that was there before its session is not the app's to take away, made again or not.
    // Made side by side, in the folder of their name: the one its own is in.
    const together = tree.name ? { name: tree.name, container: dirname(tree.path) } : {}
    const end = submodulesEnd()
    const again = await makeWorktreeAgain(tree.root, tree.path, tree.branch, tree.existing ? undefined : { keepBranch: tree.keepsBranch === true, ...together }, end)
    // Those made with it too; the pane says which folder is still not there.
    if (!again.ok) return again
    const empty = [...(again.emptySubmodules ?? [])]
    for (const other of tree.others ?? []) {
      if (existsSync(other.path)) continue
      const next = await makeWorktreeAgain(other.root, other.path, other.branch, { keepBranch: false, ...together }, end)
      if (next.ok) empty.push(...inRepository(other.root, next.emptySubmodules))
    }
    return { ok: true, ...(empty.length ? { emptySubmodules: empty } : {}) }
  })
  ipcMain.handle('worktree:remove', (_e, root: unknown, path: unknown, branch: unknown, options: unknown) => {
    const o = (options ?? {}) as { discardChanges?: unknown; dropBranch?: unknown; used?: unknown }
    const far = madeFarWorktree(root, path, branch)
    if (far) return removeFarWorktree(far, { discardChanges: o.discardChanges === true, dropBranch: o.dropBranch === true }, foldersOf(o.used))
    const tree = sessionWorktree(root, path, branch)
    if (!tree) return { ok: false, reason: 'error', error: 'Not a worktree of a session' }
    // A branch that was there before its worktree is never deleted, whatever the page asks.
    return removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: o.discardChanges === true, dropBranch: o.dropBranch === true, keepBranch: tree.keepBranch === true })
  })
}
