// Workbenches put away whole once their job is done: out of the list, with how they were arranged
// kept, to look something up in later or to go on with. Their sessions are archived as any other
// (see sessionFlags.ts), and are what of them an older version knows: there they are listed one by one.
//
// Kept apart from the workbenches in use: a version that knows nothing of this would list one among
// those, and take its archived sessions out of its layout for good.

import { forgetClosedPages, isWebTab, webTabId, webTabPage, type BrowserPage } from './browserPages.ts'
import { newId } from './ids.ts'
import { clearSession, isOtherTab, panesOf, tabsOf, type LayoutNode } from './layout.ts'
import { removeWorkbench, setActiveWorkbench, type AppState, type Session, type Workbench } from './index.ts'
import type { PageNote } from './pageNotes.ts'
import type { ScheduledTask } from './scheduled.ts'
import { archiveSession, setSessionPinned, setSessionUnread, unarchiveSession } from './sessionFlags.ts'
import type { SessionStatus } from './status.ts'

/** A workbench put away, as it was, and since when. */
export interface ArchivedWorkbench extends Workbench {
  archivedAt: number
  /** The web pages it had open: a page in no workbench in use is let go (see forgetClosedPages). */
  pages?: BrowserPage[]
  /** The notes left on them. */
  pageNotes?: PageNote[]
}

/** The workbenches in use and those put away: what is true of all a person has made (their names to hide, how many there are). */
export function everyWorkbench(state: Partial<Pick<AppState, 'workbenches' | 'archivedWorkbenches'>> | null | undefined): Workbench[] {
  return [...(state?.workbenches ?? []), ...(state?.archivedWorkbenches ?? [])]
}

const tabsIn = (layout: LayoutNode): string[] => panesOf(layout).flatMap(tabsOf)

/**
 * The sessions archived with a workbench: those no other workbench shows too, asleep or not, and that
 * are not kept at work by something else (`stay`: the bots' conversations). A New session page is none.
 */
export function sessionsToArchive(state: AppState, id: string, stay: ReadonlySet<string> = new Set()): Session[] {
  const w = state.workbenches.find((x) => x.id === id)
  if (!w) return []
  const elsewhere = new Set(state.workbenches.filter((x) => x.id !== id).flatMap((x) => tabsIn(x.layout)))
  const here = new Set(tabsIn(w.layout))
  return state.sessions.filter((s) => here.has(s.id) && !elsewhere.has(s.id) && !stay.has(s.id) && !s.draft && !s.archived)
}

/** Its layout without the New session pages, which are not kept; null when that leaves nothing to put away. */
function layoutKept(state: AppState, w: Workbench): LayoutNode | null {
  const layout = state.sessions.filter((s) => s.draft).reduce((l, s) => clearSession(l, s.id), w.layout)
  return tabsIn(layout).length ? layout : null
}

/** Whether a workbench can be put away: not the last one, nor one with nothing in it. */
export function canArchiveWorkbench(state: AppState, id: string): boolean {
  const w = state.workbenches.find((x) => x.id === id)
  return !!w && state.workbenches.length > 1 && !!layoutKept(state, w)
}

/**
 * Puts a workbench away whole, with the sessions sessionsToArchive names (stopped by the app before).
 * The last one stays, as when removing one, and so does one with nothing in it, which has nothing to keep.
 */
export function archiveWorkbench(state: AppState, id: string, stay: ReadonlySet<string> = new Set(), now = Date.now()): AppState {
  const w = state.workbenches.find((x) => x.id === id)
  if (!w || state.workbenches.length <= 1) return state
  const layout = layoutKept(state, w)
  if (!layout) return state
  const tabs = tabsIn(layout)
  // Asleep, folded and the window it came from are about its place among those in use.
  const { asleep: _asleep, foldedAt: _foldedAt, from: _from, ...kept } = w
  const open = new Set(tabs.filter(isWebTab).map(webTabPage))
  const pages = (state.browserPages ?? []).filter((p) => open.has(p.id))
  const pageNotes = (state.pageNotes ?? []).filter((n) => open.has(n.pageId))
  const put: ArchivedWorkbench = { ...kept, layout, archivedAt: now, ...(pages.length ? { pages } : {}), ...(pageNotes.length ? { pageNotes } : {}) }
  const next = sessionsToArchive(state, id, stay).reduce((s, { id: sessionId }) => archiveSession(s, sessionId, now), state)
  return forgetClosedPages({ ...removeWorkbench(next, id), archivedWorkbenches: [...(state.archivedWorkbenches ?? []), put] })
}

/** What putting a workbench away would stop or hide, for the person to be asked about once, before anything stops. */
export interface ArchiveConcerns {
  /** At work, in the background too: it stops. */
  working: Session[]
  /** Waiting for the person's approval or answer: what it asked is gone with it. */
  asking: Session[]
  /** With an answer to the person they have not read: it leaves "Your turn". */
  unread: Session[]
  /** Schedules that go on in one of these chats: each is paused at its next time, and stays paused. */
  schedules: { id: string; name: string }[]
}

/** The concerns of putting `sessions` away (see sessionsToArchive); null when there is nothing to ask. Each session is named once, for the first of them. */
export function archiveConcerns(
  sessions: readonly Session[],
  statusOf: (sessionId: string) => SessionStatus,
  tasks: readonly Pick<ScheduledTask, 'id' | 'name' | 'enabled' | 'chat'>[],
): ArchiveConcerns | null {
  const concerns: ArchiveConcerns = { working: [], asking: [], unread: [], schedules: [] }
  for (const s of sessions) {
    const status = statusOf(s.id)
    if (status === 'needs-approval') concerns.asking.push(s)
    else if (status === 'working' || status === 'background') concerns.working.push(s)
    else if (s.unread && s.personReply && s.vendor !== 'shell') concerns.unread.push(s)
  }
  const ids = new Set(sessions.map((s) => s.id))
  for (const { id, name, enabled, chat } of tasks) if (enabled && chat && ids.has(chat.sessionId)) concerns.schedules.push({ id, name })
  return Object.values(concerns).some((list: readonly unknown[]) => list.length) ? concerns : null
}

/** The state without the archived workbench of this ID; its sessions are left as they are. */
export function forgetArchivedWorkbench(state: AppState, id: string): AppState {
  const { archivedWorkbenches, ...rest } = state
  const left = (archivedWorkbenches ?? []).filter((w) => w.id !== id)
  return left.length === (archivedWorkbenches ?? []).length ? state : { ...rest, ...(left.length ? { archivedWorkbenches: left } : {}) }
}

/** What of its tabs is still there: a session removed since is not, nor a page that was not kept. */
function layoutLeft(w: ArchivedWorkbench, sessionIds: ReadonlySet<string>, pages: readonly BrowserPage[]): LayoutNode {
  const pageTabs = new Set(pages.map((p) => webTabId(p.id)))
  return tabsIn(w.layout).filter((tab) => !sessionIds.has(tab) && !pageTabs.has(tab) && (isWebTab(tab) || !isOtherTab(tab))).reduce(clearSession, w.layout)
}

/**
 * Takes a workbench out of the archive and shows it, arranged as it was, with its sessions back in the
 * list; one brought back or shown elsewhere meanwhile is shown here too.
 */
export function restoreWorkbench(state: AppState, id: string, now = Date.now()): AppState {
  const put = state.archivedWorkbenches?.find((w) => w.id === id)
  if (!put) return state
  const { archivedAt: _archivedAt, pages = [], pageNotes = [], ...kept } = put
  const open = state.browserPages ?? []
  // The page of another computer taken off the list meanwhile stays closed.
  const known = (p: BrowserPage) => !p.computer || (state.settings?.otherComputers ?? []).some((c) => c.id === p.computer)
  const browserPages = [...open, ...pages.filter((p) => known(p) && !open.some((o) => o.id === p.id))]
  const layout = layoutLeft(put, new Set(state.sessions.map((s) => s.id)), browserPages)
  const notes = [...(state.pageNotes ?? []), ...pageNotes.filter((n) => !(state.pageNotes ?? []).some((o) => o.id === n.id))]
  // An ID in use again (a save put back by hand) would make two of one.
  const w: Workbench = { ...kept, layout, id: state.workbenches.some((x) => x.id === id) ? newId('wb') : id }
  // Next to the others of its group, as when it is put in one.
  const last = w.group ? state.workbenches.map((x) => x.group).lastIndexOf(w.group) : -1
  const workbenches = [...state.workbenches]
  workbenches.splice(last < 0 ? workbenches.length : last + 1, 0, w)
  const back = tabsIn(layout).reduce(unarchiveSession, forgetArchivedWorkbench(state, id))
  return setActiveWorkbench({ ...back, workbenches, ...(browserPages.length ? { browserPages } : {}), ...(notes.length ? { pageNotes: notes } : {}) }, w.id, now)
}

/**
 * A workbench as it stood just before it was put away, to bring it back there with Undo: its place in
 * the list, whether it was shown, what is not kept of it in the archive, and its sessions' marks. In memory only.
 */
export interface WorkbenchBefore {
  id: string
  name: string
  index: number
  shown: boolean
  marks: Pick<Workbench, 'asleep' | 'foldedAt' | 'from'>
  sessions: Session[]
}

/** The workbench as it stands now, to bring back later (see undoArchivedWorkbench). */
export function workbenchBefore(state: AppState, id: string, stay: ReadonlySet<string> = new Set()): WorkbenchBefore | null {
  const index = state.workbenches.findIndex((w) => w.id === id)
  const w = state.workbenches[index]
  if (!w) return null
  const marks = { ...(w.asleep ? { asleep: w.asleep } : {}), ...(w.foldedAt !== undefined ? { foldedAt: w.foldedAt } : {}), ...(w.from ? { from: w.from } : {}) }
  return { id, name: w.name, index, shown: state.activeWorkbenchId === id, marks, sessions: sessionsToArchive(state, id, stay) }
}

/** Takes a workbench just put away out of the archive again, as if it had not been: restoreWorkbench, back in its place. */
export function undoArchivedWorkbench(state: AppState, before: WorkbenchBefore, now = Date.now()): AppState {
  const restored = restoreWorkbench(state, before.id, now)
  if (restored === state) return state
  const w = restored.workbenches.find((x) => !state.workbenches.some((o) => o.id === x.id))
  if (!w) return restored
  // Not shown before, it is not now: what is shown, and when each was last used, stay as they are.
  const usedAt = state.archivedWorkbenches?.find((x) => x.id === before.id)?.usedAt
  const { usedAt: _usedAt, ...rest } = w
  const back: Workbench = { ...(before.shown ? w : { ...rest, ...(usedAt !== undefined ? { usedAt } : {}) }), ...before.marks }
  const workbenches = (before.shown ? restored : state).workbenches.filter((x) => x.id !== w.id)
  workbenches.splice(Math.min(before.index, workbenches.length), 0, back)
  const placed: AppState = { ...restored, workbenches, activeWorkbenchId: before.shown ? w.id : state.activeWorkbenchId }
  return before.sessions.reduce((s, { id, pinned, unread, unreadForAgent, yourTurnAt }) =>
    setSessionUnread(setSessionPinned(s, id, !!pinned), id, !!unread, !!unreadForAgent, yourTurnAt), placed)
}

/** Puts a workbench deleted from the archive back in it (its sessions are put back by putSessionBack). */
export function keepArchivedWorkbench(state: AppState, w: ArchivedWorkbench): AppState {
  if (state.archivedWorkbenches?.some((x) => x.id === w.id)) return state
  return { ...state, archivedWorkbenches: [...(state.archivedWorkbenches ?? []), w] }
}

/**
 * Brings sessions back to the list on their own. An archived workbench they leave with none of its
 * sessions, and with no page or file either, has nothing more to bring back: it goes from the archive.
 */
export function takeOutOfArchive(state: AppState, ids: readonly string[]): AppState {
  const next = ids.reduce(unarchiveSession, state)
  if (next === state) return state
  const archived = new Set(next.sessions.filter((s) => s.archived).map((s) => s.id))
  const emptied = (next.archivedWorkbenches ?? []).filter((w) => {
    const tabs = tabsIn(w.layout)
    return tabs.some((tab) => ids.includes(tab)) && !tabs.some((tab) => archived.has(tab) || isOtherTab(tab))
  })
  return emptied.reduce((s, w) => forgetArchivedWorkbench(s, w.id), next)
}

/** An archived workbench as the archive lists it: with those of its sessions that are archived now. */
export interface ArchivedJob {
  workbench: ArchivedWorkbench
  sessions: Session[]
}

/**
 * The archive as listed: the workbenches, the last put away first, each with its sessions in the order
 * of its tabs, and the sessions archived on their own. A session two of them held is with the last put away.
 * One whose sessions were all removed, with nothing else in it, is not listed: there is nothing to restore,
 * till Undo brings one back.
 */
export function archivedJobs(state: Pick<AppState, 'sessions' | 'archivedWorkbenches'>): { jobs: ArchivedJob[]; alone: Session[] } {
  const left = new Map(state.sessions.filter((s) => s.archived && !s.draft).map((s) => [s.id, s]))
  // Gathered once for them all: the sidebar asks for this list each time it is drawn.
  const sessionIds = new Set(state.sessions.map((s) => s.id))
  const jobs = (state.archivedWorkbenches ?? []).filter((w) => archivedWorkbenchStands(w, sessionIds)).sort((a, b) => b.archivedAt - a.archivedAt).map((workbench) => ({
    workbench,
    sessions: tabsIn(workbench.layout).flatMap((id) => {
      const session = left.get(id)
      return session && left.delete(id) ? [session] : []
    }),
  }))
  return { jobs, alone: [...left.values()] }
}

/** Whether anything of an archived workbench is left to go back to: one with nothing left is let go as the state is read. */
export function archivedWorkbenchStands(w: ArchivedWorkbench, sessionIds: ReadonlySet<string>): boolean {
  return tabsIn(layoutLeft(w, sessionIds, w.pages ?? [])).length > 0
}
