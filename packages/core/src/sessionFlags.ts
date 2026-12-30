// What the user marks on a session, apart from its work: pinned to the top of
// its group, unread (it finished or asked for the user while they were not
// looking), archived (put away: out of the list and every workbench, kept to
// come back to).

import { farConversationHeld } from './farConversations.ts'
import { clearSession, putTabBack, tabPlace, type TabPlace } from './layout.ts'
import type { AppState, Session, SessionStatus } from './index.ts'

/** Sets when the person's turn ended, or forgets it. */
function withTurnAt(s: Session, at: number | undefined): Session {
  if (s.yourTurnAt === at) return s
  const { yourTurnAt: _yourTurnAt, ...rest } = s
  return at === undefined ? rest : { ...rest, yourTurnAt: at }
}

function updateSession(state: AppState, id: string, fn: (s: Session) => Session): AppState {
  let changed = false
  const sessions = state.sessions.map((s) => {
    if (s.id !== id) return s
    const next = fn(s)
    if (next !== s) changed = true
    return next
  })
  return changed ? { ...state, sessions } : state
}

/** Sets or clears a flag that is stored only when on. */
function withFlag<K extends 'pinned' | 'unread' | 'unreadForAgent' | 'askedByAgent' | 'personPending' | 'personReply' | 'endedMidway' | 'endedRun' | 'limitEnded' | 'turnStopped' | 'archived'>(s: Session, key: K, on: boolean): Session {
  if (Boolean(s[key]) === on) return s
  const next: Session = { ...s }
  if (on) next[key] = true
  else delete next[key]
  return next
}

/** Pins a session to the top of its group in the sidebar, or unpins it. */
export function setSessionPinned(state: AppState, id: string, pinned: boolean): AppState {
  return updateSession(state, id, (s) => withFlag(s, 'pinned', pinned))
}

/**
 * Marks a session unread (shown in bold, counted on the taskbar) or read. Unread, it is the person's
 * turn unless `forAgent` says the turn was another agent's (see delegatedTurns.ts).
 */
export function setSessionUnread(state: AppState, id: string, unread: boolean, forAgent = false, restoredTurnAt?: number): AppState {
  return updateSession(state, id, (s) => {
    if (s.archived && unread) return s
    const marked = withFlag(withFlag(withFlag(withFlag(s, 'unread', unread), 'unreadForAgent', unread && forAgent), 'endedMidway', false), 'endedRun', false)
    return withTurnAt(withFlag(marked, 'personReply', unread && !forAgent), unread && !forAgent ? restoredTurnAt ?? s.yourTurnAt : undefined)
  })
}

/** Undo restores the original recipient, including an unread mark whose recipient was unknown. */
export function restoreSessionMarks(state: AppState, before: Session): AppState {
  return updateSession(state, before.id, (s) => {
    if (s.archived) return s
    const pinned = withFlag(s, 'pinned', !!before.pinned)
    const unread = withFlag(pinned, 'unread', !!before.unread)
    const marked = withFlag(unread, 'unreadForAgent', !!before.unreadForAgent && !before.personReply)
    return withTurnAt(withFlag(withFlag(withFlag(marked, 'personReply', !!before.personReply), 'endedMidway', !!before.endedMidway), 'endedRun', !!before.endedRun), before.yourTurnAt)
  })
}

/**
 * Puts a session away: it leaves the list and every workbench, and is neither pinned nor
 * unread. Its conversation is kept, so bringing it back resumes it.
 */
export function archiveSession(state: AppState, id: string, now = Date.now()): AppState {
  const next = updateSession(state, id, (s) => {
    const put = withTurnAt(withFlag(withFlag(withFlag(withFlag(s, 'archived', true), 'pinned', false), 'unread', false), 'unreadForAgent', false), undefined)
    if (put === s) return s
    const { personReply: _reply, endedMidway: _ended, endedRun: _run, limitEnded: _limit, turnStopped: _stopped, personPending: _pending, limitWait: _wait, snooze: _snooze, ...rest } = put
    return { ...rest, archivedAt: now }
  })
  if (next === state) return state
  return { ...next, workbenches: next.workbenches.map((w) => ({ ...w, layout: clearSession(w.layout, id) })) }
}

/** Brings an archived session back to the list. */
export function unarchiveSession(state: AppState, id: string): AppState {
  return updateSession(state, id, (s) => {
    const back = withFlag(s, 'archived', false)
    if (back === s) return s
    const { archivedAt: _archivedAt, ...rest } = back
    return rest
  })
}

/**
 * A session as it was just before it was archived or removed, to put back as it was: the session
 * itself, its place in the list, and where each workbench showed it. Kept in memory only.
 */
export interface SessionBefore {
  session: Session
  index: number
  places: { workbenchId: string; place: TabPlace }[]
}

/** The session as it is now, to put back later (see putSessionBack), or null when there is none by that ID. */
export function sessionBefore(state: AppState, id: string): SessionBefore | null {
  const index = state.sessions.findIndex((s) => s.id === id)
  if (index === -1) return null
  const places = state.workbenches.flatMap((w) => {
    const place = tabPlace(w.layout, id)
    return place ? [{ workbenchId: w.id, place }] : []
  })
  return { session: state.sessions[index]!, index, places }
}

/**
 * Puts a removed session back as it was (see sessionBefore): in the list where it was, and in each
 * workbench where it was shown that is still there. Nothing changes when a session by its ID is there.
 */
export function putSessionBack(state: AppState, before: SessionBefore): AppState {
  const { session } = before
  if (state.sessions.some((s) => s.id === session.id)) return state
  const sessions = [...state.sessions]
  sessions.splice(Math.min(before.index, sessions.length), 0, session)
  return placeBack({ ...farConversationHeld(state, session), sessions }, before)
}

/** Shows a session again where it was shown before (see sessionBefore), in the workbenches still there. */
function placeBack(state: AppState, before: SessionBefore): AppState {
  const id = before.session.id
  if (!before.places.length) return state
  return {
    ...state,
    workbenches: state.workbenches.map((w) => {
      const at = before.places.find((p) => p.workbenchId === w.id)
      return at ? { ...w, layout: putTabBack(w.layout, id, at.place) } : w
    }),
  }
}

/** An archived session's own worktree becomes a cleanup candidate after this many days. */
export const ARCHIVED_WORKTREE_DAYS = 30
/** How long archived (and unused) a worktree is for the cleanup window to list it: the person picks one of these. */
export const CLEANUP_DAY_CHOICES: readonly number[] = [7, 14, 30, 90]
/** The days a request for the cleanup names, or the default for anything that is not one of the choices. */
export function cleanupDays(raw: unknown): number {
  return typeof raw === 'number' && CLEANUP_DAY_CHOICES.includes(raw) ? raw : ARCHIVED_WORKTREE_DAYS
}
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Archived sessions without the time they were archived (archived before it was noted) are taken
 * to have been archived now: their worktrees then go a month from now, never at once.
 */
export function stampArchived(state: AppState, now: number): AppState {
  if (!state.sessions.some((s) => s.archived && s.archivedAt === undefined)) return state
  return { ...state, sessions: state.sessions.map((s) => (s.archived && s.archivedAt === undefined ? { ...s, archivedAt: now } : s)) }
}

/**
 * The worktrees of archived sessions to take away: the session's own (made for it, not one there
 * already), archived and not used for ARCHIVED_WORKTREE_DAYS, and no other session working in it.
 * Whether one has changes or commits it alone has is for the caller to find out: those stay.
 */
export function archivedWorktreesToRemove(state: AppState, now: number, days = ARCHIVED_WORKTREE_DAYS): { sessionId: string; root: string; path: string; branch: string }[] {
  const due = (s: Session) =>
    s.archived === true && !!s.worktree && !s.worktree.existing && s.archivedAt !== undefined && Math.max(s.archivedAt, s.lastActiveAt ?? 0) + days * DAY_MS <= now
  const key = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase()
  return state.sessions
    .filter(due)
    .filter((s) => !state.sessions.some((o) => o.id !== s.id && !due(o) && o.worktree && key(o.worktree.path) === key(s.worktree!.path)))
    .map((s) => ({ sessionId: s.id, root: s.worktree!.root, path: s.worktree!.path, branch: s.worktree!.branch }))
}

/** Sessions the sidebar lists, and those put away (drafts are in neither). */
export function listedSessions(sessions: readonly Session[]): { listed: Session[]; archived: Session[] } {
  const started = sessions.filter((s) => !s.draft)
  return { listed: started.filter((s) => !s.archived), archived: started.filter((s) => s.archived) }
}

/** How many sessions are unread, for the taskbar. */
export function unreadCount(state: AppState): number {
  return state.sessions.filter((s) => s.unread && !s.archived && !s.draft).length
}

/** Which sessions are unread, and when each was last active, as the app keeps them apart from the state. */
export interface AttentionMarks {
  unread: readonly string[]
  /** Of the unread, those that finished a turn another agent asked for. */
  forAgent?: readonly string[]
  personPending?: readonly string[]
  personReplies?: readonly string[]
  /** Of those, the ones whose agent ended in the middle of the turn. */
  endedMidway?: readonly string[]
  /** Of those, a scheduled task's runs nobody had written in. */
  endedRuns?: readonly string[]
  /** Those whose last turn their usage limit stopped. */
  limitEnded?: readonly string[]
  turnStopped?: readonly string[]
  /** Those another agent was the last to speak to (see delegatedTurns.ts). */
  askedByAgent?: readonly string[]
  /** When a person last typed or answered in each conversation (see Session.personAt), and which conversation that is of. */
  personAt?: Readonly<Record<string, number>>
  personIn?: Readonly<Record<string, string>>
  lastActive: Readonly<Record<string, number>>
  /** Of the unread, when the person's latest turn ended (see Session.yourTurnAt). */
  yourTurnAt?: Readonly<Record<string, number>>
}

/**
 * The state with the marks as kept apart from it: each session unread only if they say so (and
 * never one put away), and last active when they say (one they say nothing of keeps its own).
 * The same state when nothing changes.
 */
export function withAttentionMarks(state: AppState, marks: AttentionMarks): AppState {
  const unread = new Set(marks.unread)
  const forAgent = new Set(marks.forAgent)
  const pending = new Set(marks.personPending)
  const replies = new Set(marks.personReplies)
  const askedByAgent = new Set(marks.askedByAgent)
  const endedMidway = new Set(marks.endedMidway)
  const endedRuns = new Set(marks.endedRuns)
  const limitEnded = new Set(marks.limitEnded)
  const turnStopped = new Set(marks.turnStopped)
  let changed = false
  const sessions = state.sessions.map((s) => {
    let next = withFlag(s, 'unread', unread.has(s.id) && !s.archived)
    next = withFlag(next, 'unreadForAgent', next.unread === true && forAgent.has(s.id) && !replies.has(s.id))
    next = withFlag(next, 'personPending', !s.archived && pending.has(s.id))
    next = withFlag(next, 'personReply', !!next.unread && replies.has(s.id))
    next = withFlag(next, 'endedMidway', !!next.personReply && endedMidway.has(s.id))
    next = withFlag(next, 'endedRun', !!next.endedMidway && endedRuns.has(s.id))
    next = withFlag(next, 'limitEnded', !s.archived && limitEnded.has(s.id))
    next = withFlag(next, 'turnStopped', !s.archived && turnStopped.has(s.id))
    next = withFlag(next, 'askedByAgent', askedByAgent.has(s.id))
    const person = marks.personAt?.[s.id]
    if (person !== undefined && person !== next.personAt) next = { ...next, personAt: person }
    const personIn = marks.personIn?.[s.id]
    if (personIn !== undefined && personIn !== next.personIn) next = { ...next, personIn }
    next = withTurnAt(next, next.unread && !next.unreadForAgent ? marks.yourTurnAt?.[s.id] : undefined)
    const at = marks.lastActive[s.id]
    if (typeof at === 'number' && Number.isFinite(at) && at !== next.lastActiveAt) next = { ...next, lastActiveAt: at }
    if (next !== s) changed = true
    return next
  })
  return changed ? { ...state, sessions } : state
}

/** Why a status change calls for the user: an agent finished its turn, or it needs them. */
export type Attention = 'finished' | 'needs-you'

/** Whether a session's status change calls for the user, and why. */
export function attentionFrom(before: SessionStatus, after: SessionStatus): Attention | null {
  if (after === 'needs-approval' && before !== 'needs-approval') return 'needs-you'
  if (before === 'working' && (after === 'waiting' || after === 'quiet')) return 'finished'
  return null
}
