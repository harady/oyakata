import type { Dispatch, RefObject, SetStateAction } from 'react'
import { archiveSession, removeSession, sessionBefore, worktreeToDelete, type AppState, type Session, type SessionBefore } from '@oyakata/core'
import * as terminals from '../terminalPool'
import { t } from '../i18n'
import { fileList, linksNote } from '../appHelpers'

/**
 * Sessions just archived or removed, as they were (see SessionBefore), to put back with Undo. A
 * removal that took a worktree's files with it is not among them: what went is not brought back.
 */
export interface SessionUndo {
  removed?: true
  sessions: SessionBefore[]
  at: number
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
    const dirty = tree && await window.oyakata.worktreeHasChanges(tree.root, tree.path).catch(() => false)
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
    const first = worktreeToDelete((stateRef.current ?? state).sessions, session)
    if (!first) {
      terminals.dispose(id)
      return removeFromState(session)
    }
    const askChanges = async (files: string[]) => {
      if (!files.length) {
        alert(t('The worktree could not be deleted: {error}', { error: t('The changes could not be read from the computer.') }))
        return false
      }
      const question = t('The worktree of "{title}" has changes that are not committed ({files}). Delete them too?', { title: session.title, files: fileList(files) })
      // A link git does not ignore is a change too.
      const links = await linksNote(first)
      return confirm(links ? `${question}\n\n${links}` : question)
    }
    // A branch that was there before its worktree stays: nothing is asked about it.
    const askBranch = () => !first.keepsBranch && confirm(t('The branch {branch} has commits that are in no other branch. Delete it anyway?', { branch: first.branch }))
    const before = await window.oyakata.worktreeState(first.root, first.path, first.branch)
    const changed = [...before.changes, ...before.ignored]
    if (changed.length && !(await askChanges(changed))) return null
    const branchAgreed = before.unmerged === true && askBranch()
    // Its process ends first: Windows will not delete a folder in use.
    await terminals.disposeWhenStopped(id)
    // As things are now: another session may have come into the worktree meanwhile.
    const now = stateRef.current
    const tree = now ? worktreeToDelete(now.sessions, now.sessions.find((s) => s.id === id) ?? session) : null
    if (!tree) return removeFromState(now?.sessions.find((s) => s.id === id) ?? session)
    const lost = await window.oyakata.worktreeState(tree.root, tree.path, tree.branch)
    const changedNow = [...lost.changes, ...lost.ignored]
    // Changed since it was asked (the agent wrote as it stopped): asked again; a no keeps it, stopped.
    if (changedNow.some((f) => !changed.includes(f)) && !(await askChanges(changedNow))) return null
    // Committed meanwhile: asked now. Not found out: kept unless git finds it merged.
    const dropBranch = !tree.keepsBranch && (lost.unmerged === false || (lost.unmerged === true && (before.unmerged === true ? branchAgreed : askBranch())))
    let removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: changedNow.length > 0, dropBranch })
    // Changed since it was asked (the agent wrote as it stopped): asked again; a no keeps it, stopped.
    if (!removed.ok && removed.reason === 'changes') {
      const again = await window.oyakata.worktreeState(tree.root, tree.path, tree.branch)
      if (!(await askChanges([...again.changes, ...again.ignored]))) return null
      removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: true, dropBranch })
    }
    if (!removed.ok && removed.reason === 'link') {
      alert(t('The worktree was not deleted. {path} is a link to a folder outside it and could not be removed, and deleting the worktree would delete what is in that folder too.', { path: removed.error ?? '' }))
      return null
    }
    if (!removed.ok) {
      alert(t('The worktree could not be deleted: {error}', { error: removed.reason === 'error' ? (removed.error ?? '') : '' }))
      return null
    }
    // Its worktree's files went with it: that is not undone.
    update((s) => removeSession(s, id))
    return null
  }
  return { archiveSessions, archiveWithWorktree, removeSelectedWithWorktrees, removeWithWorktree }
}
