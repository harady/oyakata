import type { RefObject } from 'react'
import {
  archiveConcerns, archivedJobs, archiveWorkbench, botConversationIds, canArchiveWorkbench, forgetArchivedWorkbench, restoreWorkbench, sessionsInLayout, sessionsToArchive, workbenchBefore,
  type AppState, type ArchiveConcerns, type Bot, type SessionBefore, type SessionStatus,
} from '@oyakata/core'
import * as terminals from '../terminalPool'
import { closeTabsAsking, fileList } from '../appHelpers'
import { t } from '../i18n'
import { newSessionText } from '../newSessionKept'
import type { SessionUndo } from './sessionRemoval'

/** How many sessions putting a workbench away archives, or null when it is not offered: for the last one, a bot's own and one with nothing in it. */
export function archivableSessions(state: AppState, id: string, bots: readonly Bot[]): number | null {
  if (!canArchiveWorkbench(state, id) || bots.some((b) => b.workbenchId === id)) return null
  return sessionsToArchive(state, id, botConversationIds(bots)).length
}

/** What is asked before a workbench is put away, line by line, with what a yes to each agrees to. */
function linesOf(concerns: ArchiveConcerns | null, typed: readonly string[]): { about: string[]; line: string }[] {
  const named = (list: readonly { title: string }[]) => fileList(list.map((s) => s.title))
  const { working = [], asking = [], unread = [], schedules = [] } = concerns ?? {}
  return [
    ...(working.length ? [{ about: working.map((s) => `stop:${s.id}`), line: t('Working, and will stop: {sessions}', { sessions: named(working) }) }] : []),
    ...(asking.length ? [{ about: asking.map((s) => `stop:${s.id}`), line: t('Waiting for your answer, and will stop: {sessions}', { sessions: named(asking) }) }] : []),
    ...(unread.length ? [{ about: unread.map((s) => `hide:${s.id}`), line: t('Answers you have not read yet. They leave “Your turn”: {sessions}', { sessions: named(unread) }) }] : []),
    ...(schedules.length ? [{ about: schedules.map((s) => `task:${s.id}`), line: t('Scheduled tasks that go on in its chats stop, and stay stopped even after you restore it: {tasks}', { tasks: fileList(schedules.map((s) => s.name)) }) }] : []),
    ...(typed.length ? [{ about: typed.map((id) => `typed:${id}`), line: t('What you typed on its New session page is not kept.') }] : []),
  ]
}

export function createWorkbenchArchive(ctx: {
  stateRef: RefObject<AppState | null>
  update: (fn: (s: AppState) => AppState) => void
  setArchiveUndo: (undo: SessionUndo) => void
  /** As they are when asked, not when this was made: a question may stay open for long. */
  statusOf: RefObject<(sessionId: string) => SessionStatus>
  bots: readonly Bot[]
  /** The workbenches other windows show. */
  elsewhere: ReadonlySet<string>
  removeOne: (id: string) => Promise<SessionBefore | null>
}) {
  const { stateRef, update, setArchiveUndo, statusOf, bots, elsewhere, removeOne } = ctx
  const stay = () => botConversationIds(bots)

  /**
   * Puts a workbench away whole. What that stops or hides is asked about once, by name, and so is what
   * is not saved in its files and pages; a no leaves all as it was. What came up while a question was
   * open is asked about too. Its sessions stop, and the rest is one change of the state.
   */
  const archiveWorkbenchAsked = async (id: string) => {
    const name = stateRef.current?.workbenches.find((w) => w.id === id)?.name
    if (name === undefined) return
    // Shown in another window, its files are that window's to ask about: it is put away from there.
    if (elsewhere.has(id)) {
      alert(t('"{name}" is open in another window. Archive it from that window.', { name }))
      return window.oyakata.openWindow(id)
    }
    const agreed = new Set<string>()
    /** Asks about what was not agreed to yet; false when the person says no. */
    const ask = async (): Promise<boolean> => {
      for (;;) {
        const { tasks } = await window.oyakata.scheduledTasks().catch(() => ({ tasks: [] }))
        const now = stateRef.current
        const w = now?.workbenches.find((x) => x.id === id)
        if (!now || !w || archivableSessions(now, id, bots) === null) return false
        // Without its hooks an agent may be at work while it reads as quiet; a shell that is quiet is.
        const status = (sessionId: string) => {
          const told = statusOf.current(sessionId)
          const estimated = told !== 'needs-approval' && now.sessions.find((s) => s.id === sessionId)?.vendor !== 'shell' && terminals.mayBeWorking(sessionId)
          return estimated ? 'working' : told
        }
        const typed = sessionsInLayout(w.layout).filter((s) => now.sessions.some((x) => x.id === s && x.draft) && newSessionText(s)?.trim())
        const lines = linesOf(archiveConcerns(sessionsToArchive(now, id, stay()), status, tasks), typed)
        // One agreed to be stopped may finish, or ask, meanwhile; one only not read yet may start to work.
        const known = (what: string) => agreed.has(what) || (what.startsWith('hide:') && agreed.has(what.replace('hide:', 'stop:')))
        if (lines.every(({ about }) => about.every(known))) return true
        if (!confirm([t('Archive the workbench "{name}"?', { name }), ...lines.map(({ line }) => line)].join('\n\n'))) return false
        for (const { about } of lines) for (const what of about) agreed.add(what)
      }
    }
    if (!(await ask())) return
    closeTabsAsking(() => stateRef.current, id, () => void ask().then((yes) => {
      const now = stateRef.current
      const before = yes && now && workbenchBefore(now, id, stay())
      if (!before) return
      const at = Date.now()
      for (const { id: sessionId } of before.sessions) terminals.dispose(sessionId)
      update((s) => archiveWorkbench(s, id, stay(), at))
      setArchiveUndo({ sessions: [], at, workbench: before })
    }))
  }

  /**
   * Deletes a workbench from the archive with the sessions listed under it, each asking about its own
   * worktree as when it is removed on its own. One that is kept keeps the workbench too.
   */
  const removeArchivedWorkbench = async (id: string) => {
    const job = stateRef.current && archivedJobs(stateRef.current).jobs.find((j) => j.workbench.id === id)
    if (!job) return
    const { workbench, sessions } = job
    if (!confirm(sessions.length
      ? t('Remove the archived workbench "{name}" and its sessions ({n})? Each one that has a worktree asks before its files go.', { name: workbench.name, n: sessions.length })
      : t('Remove the archived workbench "{name}"?', { name: workbench.name }))) return
    const removed: SessionBefore[] = []
    for (const session of sessions) {
      const was = await removeOne(session.id)
      if (was) removed.push(was)
    }
    const ids = new Set(sessions.map((s) => s.id))
    update((s) => (s.sessions.some((x) => ids.has(x.id)) ? s : forgetArchivedWorkbench(s, id)))
    // What went with a worktree's files is not brought back.
    if (removed.length || !sessions.length) setArchiveUndo({ removed: true, sessions: removed, at: Date.now(), archivedWorkbench: workbench })
  }

  return { archiveWorkbenchAsked, removeArchivedWorkbench, restoreArchivedWorkbench: (id: string) => update((s) => restoreWorkbench(s, id)) }
}
