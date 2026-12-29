import type { Dispatch, RefObject, SetStateAction } from 'react'
import {
  archiveSession, canUndoTabMove, canUnstackTab, folderName, isPlaceIn, keepArchivedWorkbench, parsePlace, putSessionBack, removeSession, restoreSessionMarks, sessionBefore, unarchiveSession, undoArchivedWorkbench, undoTabMove, unstackTab, vendorById,
  withoutOtherWorktrees, worktreesNotTold, worktreesToDelete, type AppState, type ArchivedWorkbench, type Session, type SessionBefore, type SessionWorktree, type TabMove, type TabStacked, type WorkbenchBefore,
} from '@oyakata/core'
import { askArchiveCommand, runArchiveCommand } from '../archiveCommandDialog'
import { archiveHasChanges } from '../archiveWorktree'
import * as terminals from '../terminalPool'
import { t } from '../i18n'
import { fileList, linksNote, sayStayed } from '../appHelpers'
import { placesNow } from '../sameProjects'

/**
 * Sessions just archived or removed, as they were (see SessionBefore), to put back with Undo; or a tab
 * just moved to another workbench, or into another pane as its own closed. A removal that took a
 * worktree's files with it is not among them: what went is not brought back.
 */
export interface SessionUndo {
  removed?: true
  sessions: SessionBefore[]
  at: number
  /** The workbench put away whole, its sessions with it (they are not among `sessions`). */
  workbench?: WorkbenchBefore
  /** The workbench deleted from the archive with these sessions. */
  archivedWorkbench?: ArchivedWorkbench
  /** The tab moved to another workbench (no session is archived or removed then). */
  moved?: TabMove
  /** The tab added to another pane, its own closed (nor then). */
  stacked?: TabStacked
}

/** Whether there is still something Undo would bring back. */
export function canUndo({ removed, sessions, at, workbench, archivedWorkbench, moved, stacked }: SessionUndo, state: AppState): boolean {
  if (stacked) return canUnstackTab(state, stacked)
  if (moved) return canUndoTabMove(state, moved)
  const archived = (id: string) => !!state.archivedWorkbenches?.some((w) => w.id === id)
  if (workbench) return archived(workbench.id)
  if (removed) return sessions.some(({ session }) => !state.sessions.some((s) => s.id === session.id)) || (!!archivedWorkbench && !archived(archivedWorkbench.id))
  return state.sessions.some((session) => session.archived && session.archivedAt === at && sessions.some((before) => before.session.id === session.id))
}

/** What was just put away, removed or moved, as the note with Undo says it. */
export function undoNote({ removed, sessions, workbench, archivedWorkbench, moved, stacked }: SessionUndo): string {
  if (stacked) return t('Added as a tab')
  if (moved) return t(moved.already && !moved.dragged ? '"{workbench}" already shows "{title}". It is no longer here.' : 'Moved "{title}" to "{workbench}"', { title: moved.title, workbench: moved.to.name })
  if (workbench) return t('Archived "{title}". You can restore it from Archived at any time.', { title: workbench.name })
  if (archivedWorkbench) return t('Removed "{title}"', { title: archivedWorkbench.name })
  const one = sessions.length === 1 ? sessions[0]!.session.title : null
  if (removed) return one !== null ? t('Removed "{title}"', { title: one }) : t('Removed {count} sessions', { count: sessions.length })
  return one !== null ? t('Archived "{title}"', { title: one }) : t('Archived {count} sessions', { count: sessions.length })
}

/** The state with it undone. A removed session comes back to the list and where it was shown, and starts again when shown. */
export function undone(state: AppState, { removed, sessions, at, workbench, archivedWorkbench, moved, stacked }: SessionUndo): AppState {
  if (stacked) return unstackTab(state, stacked)
  if (moved) return undoTabMove(state, moved)
  if (workbench) return undoArchivedWorkbench(state, workbench)
  if (removed) {
    const back = sessions.reduce(putSessionBack, state)
    return archivedWorkbench ? keepArchivedWorkbench(back, archivedWorkbench) : back
  }
  return sessions.reduce((s, { session }) => {
    if (!s.sessions.some((current) => current.id === session.id && current.archived && current.archivedAt === at)) return s
    return restoreSessionMarks(unarchiveSession(s, session.id), session)
  }, state)
}

export function createSessionRemoval(ctx: { stateRef: RefObject<AppState | null>; state: AppState; update: (fn: (s: AppState) => AppState) => void; setArchiveUndo: Dispatch<SetStateAction<SessionUndo | null>> }) {
  const { stateRef, state, update, setArchiveUndo } = ctx
  const asItWas = (session: Session): SessionBefore => sessionBefore(stateRef.current ?? state, session.id) ?? { session, index: 0, places: [] }
  const archiveSessions = (sessions: Session[]) => {
    const at = Date.now()
    const was = sessions.map(asItWas)
    for (const session of sessions) terminals.dispose(session.id)
    update((s) => sessions.reduce((next, session) => archiveSession(next, session.id, at), s))
    setArchiveUndo({ sessions: was, at })
  }
  // Removes the session from the app (its process has stopped), as it was just before, to undo.
  const removeFromState = (session: Session): SessionBefore => {
    const was = asItWas(session)
    update((s) => removeSession(s, session.id))
    return was
  }
  const offerUndo = (removed: SessionBefore[]) => {
    if (removed.length) setArchiveUndo({ removed: true, sessions: removed, at: Date.now() })
  }

  const archiveWithWorktree = async (ids: readonly string[]) => {
    if (ids.length > 1) {
      const selected = new Set(ids)
      const sessions = stateRef.current?.sessions.filter((s) => selected.has(s.id) && !s.archived && !s.draft)
      if (sessions?.length && confirm(t('Archive {count} selected sessions? Any running processes stop. Worktree files are kept.', { count: sessions.length }))) {
        archiveSessions(sessions)
      }
      return
    }
    const id = ids[0]
    if (!id) return
    const session = stateRef.current?.sessions.find((s) => s.id === id)
    if (!session || session.archived) return
    const tree = session.worktree
    const dirty = tree && await archiveHasChanges(tree, window.oyakata.worktreeHasChanges)
    const current = stateRef.current?.sessions.find((s) => s.id === id)
    if (!current || current.archived || current.worktree?.path !== tree?.path || current.worktree?.root !== tree?.root) return
    const working = terminals.mayBeWorking(id)
    const title = current.title ?? ''
    const changes = t('The worktree of "{title}" has uncommitted changes. Archiving keeps the files.', { title })
    const question = working ? t('"{title}" is working. Archive it anyway? It stops.', { title })
      : t('Archive "{title}"?', { title })
    if ((dirty || working) && !confirm(dirty ? `${changes}\n\n${question}` : question)) return
    archiveSessions([current])
  }

  /**
   * Removes a session (it stops). One in a worktree made for it takes the worktree and its branch
   * with it, unless another session works there. What that would lose (changes not committed, a
   * changed ignored file, commits in no other branch) is asked about first, before anything stops:
   * a no to the changes leaves the session as it was; a no to the commits keeps the branch. Once it
   * has stopped, all is looked at again as it is then (a session handed off from it meanwhile, a
   * commit made while the question was open), and when in doubt the worktree or branch is kept.
   * The project's archive command, when it has one, runs once the session has stopped: one that fails
   * keeps the worktree, unless the person deletes it anyway.
   * A worktree whose repository is not there does not hold the session: what is left of it is kept.
   */
  /** Removes the selected sessions one after another; each still asks about its own worktree and changes. */
  const removeSelectedWithWorktrees = async (ids: readonly string[]) => {
    if (!confirm(t('Remove {count} selected sessions? Each one that has a worktree asks before its files go.', { count: ids.length }))) return
    const removed: SessionBefore[] = []
    for (const id of ids) {
      const was = await removeOne(id)
      if (was) removed.push(was)
    }
    offerUndo(removed)
  }

  const removeWithWorktree = async (id: string) => {
    const was = await removeOne(id)
    if (was) offerUndo([was])
  }

  /** Removes a session as removeWithWorktree says; what it was when the removal can be undone. */
  const removeOne = async (id: string): Promise<SessionBefore | null> => {
    const session = (stateRef.current ?? state).sessions.find((s) => s.id === id)
    if (!session) return null
    // With those made with it in its project's other repositories, its own last.
    const placesOf = async (sessions: readonly Session[]) => (session.worktree ? placesNow(sessions) : undefined)
    const placeOf = await placesOf((stateRef.current ?? state).sessions)
    const first = worktreesToDelete((stateRef.current ?? state).sessions, session, placeOf)
    if (!first.length) {
      terminals.dispose(id)
      const was = removeFromState(session)
      sayStayed(id, worktreesNotTold((stateRef.current ?? state).sessions, session, placeOf))
      return was
    }
    // Submodules with commits or stashes that would go too, among the files under a key no file has.
    const onlyHere = new Map<string, string>()
    // So do commits on no branch; the worktree's repository is what names it.
    const detached = new Map<string, string>()
    // And what git ignores, which is not among the changes it tells of.
    const ignored = new Map<string, string>()
    const askChanges = async (files: string[]) => {
      if (!files.length) {
        alert(t('The worktree could not be deleted: {error}', { error: t('The changes could not be read from the computer.') }))
        return false
      }
      const changes = files.filter((file) => !onlyHere.has(file) && !detached.has(file) && !ignored.has(file))
      const local = files.filter((file) => ignored.has(file)).map((file) => ignored.get(file)!)
      const submodules = files.filter((file) => onlyHere.has(file)).map((file) => onlyHere.get(file)!)
      const commits = files.filter((file) => detached.has(file)).map((file) => detached.get(file)!)
      // Named by its agent and its folder too: sessions started together share the title of their request.
      const named = { title: session.title, agent: vendorById(session.vendor).label, worktree: folderName(session.worktree?.path ?? first[0]?.path ?? '') }
      const question = [
        ...(changes.length ? [t('The worktree {worktree} of {agent} for "{title}" has changes that are not committed ({files}). Delete them too?', { ...named, files: fileList(changes) })] : []),
        ...(local.length ? [t('Files that Git ignores would be lost with the worktree {worktree} of {agent} for "{title}" ({files}). Delete them too?', { ...named, files: fileList(local) })] : []),
        ...(submodules.length ? [t('Submodules in the worktree {worktree} of {agent} for "{title}" have commits or stashes that are nowhere else ({submodules}). Delete them too?', { ...named, submodules: fileList(submodules) })] : []),
        ...(commits.length ? [first.length > 1
          ? t('The worktree {worktree} of {agent} for "{title}" has commits that are on no branch in {folders}. Delete them too?', { ...named, folders: commits.join(', ') })
          : t('The worktree {worktree} of {agent} for "{title}" has commits that are on no branch. Delete them too?', named)] : []),
      ].join('\n\n')
      // A link git does not ignore is a change too.
      const links = await linksNote(first)
      return confirm(links ? `${question}\n\n${links}` : question)
    }
    // What each would lose; with more than one, a file says which repository it is in.
    const used = () => (stateRef.current ?? state).sessions.filter((s) => s.id !== id && s.cwd).map((s) => s.cwd)
    const look = async (trees: readonly SessionWorktree[]) => Promise.all(trees.map(async (tree) => {
      const found = await window.oyakata.worktreeState(tree.root, tree.path, tree.branch, used())
      const named = (file: string) => (first.length > 1 ? `${folderName(tree.root)}/${file}` : file)
      const submodules = (found.submodules ?? []).map((submodule) => {
        const key = `submodule:\0${named(submodule)}`
        onlyHere.set(key, named(submodule))
        return key
      })
      // By the latest one: a commit made since it was asked is asked about again.
      const commits = found.detached ? [`detached:\0${tree.path}\0${found.detached}`] : []
      for (const key of commits) detached.set(key, folderName(tree.root))
      const local = found.ignored.map((file) => {
        const key = `ignored:\0${named(file)}`
        ignored.set(key, named(file))
        return key
      })
      return { tree, files: [...found.changes.map(named), ...local, ...submodules, ...commits], unmerged: found.unmerged, unread: found.unread, repositoryGone: found.repositoryGone, kept: found.kept }
    }))
    // On another machine, one that cannot be deleted now, is not the app's any more, or that another session works in: the
    // session can go without it, so that one of a machine that is gone for good is not kept for ever.
    const keptThere = (found: Awaited<ReturnType<typeof look>>) => found.find((o) => o.kept)
    const leaveThere = ({ tree, kept }: Awaited<ReturnType<typeof look>>[number]) => {
      const { machine, path } = parsePlace(tree.path) ?? { machine: null, path: tree.path }
      const about = { title: session.title, machine: machine?.name ?? '', path }
      if (kept === 'used') return confirm(t('Another session works in the worktree of "{title}" on {machine}, through another path, so it is not deleted. Remove the session and keep the worktree? It stays at {path}.', about))
      if (kept === 'unsure') return confirm(t('Oyakata cannot tell whether another session works in the worktree of "{title}" on {machine}, so it is not deleted. Remove the session and keep the worktree? It stays at {path}.', about))
      return confirm(kept === 'apart'
        ? t('Oyakata could not connect to {machine}, so the worktree of "{title}" there cannot be deleted. Remove the session and keep the worktree? It stays at {path}.', about)
        : t('What is at {path} on {machine} is not the worktree Oyakata made for "{title}", so it is not deleted. Remove the session and keep what is there?', about))
    }
    // What would be lost cannot be told: nothing is deleted.
    const unread = (found: Awaited<ReturnType<typeof look>>) => {
      if (!found.some((o) => o.unread)) return false
      alert(t('The worktree could not be deleted: {error}', { error: t('The changes could not be read from the computer.') }))
      return true
    }
    const filesOf = (found: Awaited<ReturnType<typeof look>>) => found.flatMap((o) => o.files)
    // What git can still delete; and what stays of the others, said once the session is gone.
    const deletable = (found: Awaited<ReturnType<typeof look>>) => found.filter((o) => !o.repositoryGone)
    const sayLeft = (found: Awaited<ReturnType<typeof look>>) => {
      const left = found.filter((o) => o.repositoryGone?.folderLeft).map((o) => o.tree.path)
      if (left.length) alert(t('The session was removed. Its repository is not there, so these files were kept: {path}', { path: left.join(', ') }))
    }
    // Branches the user let go with their commits. One that was there before its worktree stays: nothing is asked about it.
    const agreed = new Set<string>()
    const askedAbout = new Set<string>()
    const askBranches = (found: Awaited<ReturnType<typeof look>>) => {
      const asked = found.filter(({ tree, unmerged }) => unmerged === true && !tree.keepsBranch && !askedAbout.has(tree.path)).map(({ tree }) => tree)
      if (!asked.length) return
      for (const tree of asked) askedAbout.add(tree.path)
      const yes = first.length === 1
        ? confirm(t('The branch {branch} has commits that are in no other branch. Delete it anyway?', { branch: asked[0]!.branch }))
        : confirm(t('The branch {branch} has commits that are in no other branch in {folders}. Delete it anyway?', { branch: asked[0]!.branch, folders: asked.map((tree) => folderName(tree.root)).join(', ') }))
      if (yes) for (const tree of asked) agreed.add(tree.path)
    }
    const firstLook = await look(first)
    const there = keptThere(firstLook)
    const removeAlone = (kept: NonNullable<typeof there>) => {
      if (!leaveThere(kept)) return null
      terminals.dispose(id)
      return removeFromState(session)
    }
    if (there) return removeAlone(there)
    const before = deletable(firstLook)
    if (unread(before)) return null
    const changed = filesOf(before)
    if (changed.length && !(await askChanges(changed))) return null
    askBranches(before)
    const archive = await askArchiveCommand(id, session.title).catch(() => null)
    if (!archive) {
      // Its machine was cut off since the first look: offered as if it had been then.
      const cut = keptThere(await look(first))
      if (cut) return removeAlone(cut)
      alert(t('The worktree could not be deleted: {error}', { error: t('That machine is not connected.') }))
      return null
    }
    if (!archive.go) return null
    // Its process ends first: Windows will not delete a folder in use.
    await terminals.disposeWhenStopped(id)
    // Before the last look: what the command leaves in the worktree is asked about like any change.
    if (!(await runArchiveCommand(id, session.title, archive))) return null
    // As things are now: another session may have come into the worktree meanwhile.
    const placeNow = await placesOf((stateRef.current ?? state).sessions)
    const now = stateRef.current
    const trees = now ? worktreesToDelete(now.sessions, now.sessions.find((s) => s.id === id) ?? session, placeNow) : []
    const notTold = now ? worktreesNotTold(now.sessions, now.sessions.find((s) => s.id === id) ?? session, placeNow) : []
    if (!trees.length) {
      const was = removeFromState(now?.sessions.find((s) => s.id === id) ?? session)
      sayStayed(id, notTold)
      return was
    }
    const found = await look(trees)
    const cutOff = keptThere(found)
    if (cutOff) return leaveThere(cutOff) ? removeFromState(stateRef.current?.sessions.find((s) => s.id === id) ?? session) : null
    const lost = deletable(found)
    if (unread(lost)) return null
    const changedNow = filesOf(lost)
    // Changed since it was asked (the agent wrote as it stopped): asked again; a no keeps it, stopped.
    if (changedNow.some((f) => !changed.includes(f)) && !(await askChanges(changedNow))) return null
    // Committed meanwhile: asked now. Not found out: kept unless git finds it merged.
    askBranches(lost)
    const gone: string[] = []
    // One that stays keeps the session, with what is left of its worktrees.
    const stays = () => {
      update((s) => withoutOtherWorktrees(s, id, gone))
      return null
    }
    for (const { tree, files, unmerged } of lost) {
      const dropBranch = !tree.keepsBranch && (unmerged === false || (unmerged === true && agreed.has(tree.path)))
      let removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: files.length > 0, dropBranch, used: used() })
      // Changed since it was asked (the agent wrote as it stopped): asked again; a no keeps it, stopped.
      if (!removed.ok && removed.reason === 'changes') {
        if (!(await askChanges(filesOf(await look([tree]))))) return stays()
        removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: true, dropBranch, used: used() })
      }
      if (!removed.ok && removed.reason === 'used') {
        alert(t('Another session may be working in it, so the worktree was kept.'))
        return stays()
      }
      if (!removed.ok && removed.reason === 'link') {
        alert(t('The worktree was not deleted. {path} is a link to a folder outside it and could not be removed, and deleting the worktree would delete what is in that folder too.', { path: removed.error ?? '' }))
        return stays()
      }
      if (!removed.ok) {
        const error = removed.reason === 'error' ? (removed.error ?? '') : ''
        alert(t('The worktree could not be deleted: {error}', { error: first.length > 1 ? `${folderName(tree.root)}: ${error}` : error }))
        return stays()
      }
      gone.push(tree.path)
    }
    // Nothing was deleted: it can be put back.
    if (!gone.length) {
      const was = removeFromState(stateRef.current?.sessions.find((s) => s.id === id) ?? session)
      sayLeft(found)
      sayStayed(id, notTold)
      return was
    }
    // Its worktree's files went with it: that is not undone.
    const folderGone = gone.some((path) => isPlaceIn(session.cwd, path))
    update((s) => removeSession(s, id, { folderGone }))
    sayLeft(found)
    sayStayed(id, notTold)
    return null
  }
  return { archiveSessions, archiveWithWorktree, removeOne, removeSelectedWithWorktrees, removeWithWorktree }
}
