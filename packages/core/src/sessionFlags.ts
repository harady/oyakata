// What the user marks on a session, apart from its work: pinned to the top of
// its group, unread (it finished or asked for the user while they were not
// looking), archived (put away: out of the list and every workbench, kept to
// come back to).

import { clearSession } from './layout.ts'
import type { AppState, Session, SessionStatus } from './index.ts'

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
function withFlag<K extends 'pinned' | 'unread' | 'archived'>(s: Session, key: K, on: boolean): Session {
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

/** Marks a session unread (shown in bold, counted on the taskbar) or read. */
export function setSessionUnread(state: AppState, id: string, unread: boolean): AppState {
  return updateSession(state, id, (s) => (s.archived && unread ? s : withFlag(s, 'unread', unread)))
}

/**
 * Puts a session away: it leaves the list and every workbench, and is neither pinned nor
 * unread. Its conversation is kept, so bringing it back resumes it.
 */
export function archiveSession(state: AppState, id: string): AppState {
  const next = updateSession(state, id, (s) => withFlag(withFlag(withFlag(s, 'archived', true), 'pinned', false), 'unread', false))
  if (next === state) return state
  return { ...next, workbenches: next.workbenches.map((w) => ({ ...w, layout: clearSession(w.layout, id) })) }
}

/** Brings an archived session back to the list. */
export function unarchiveSession(state: AppState, id: string): AppState {
  return updateSession(state, id, (s) => withFlag(s, 'archived', false))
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
  lastActive: Readonly<Record<string, number>>
}

/**
 * The state with the marks as kept apart from it: each session unread only if they say so (and
 * never one put away), and last active when they say (one they say nothing of keeps its own).
 * The same state when nothing changes.
 */
export function withAttentionMarks(state: AppState, marks: AttentionMarks): AppState {
  const unread = new Set(marks.unread)
  let changed = false
  const sessions = state.sessions.map((s) => {
    let next = withFlag(s, 'unread', unread.has(s.id) && !s.archived)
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
