// Which sessions the sidebar keeps behind a project's "Show more": those quiet for a week, and those
// the user put there. Nothing is archived or stopped; a new exchange brings a session back.

import { parentsInList } from './sessionTree.ts'
import type { AppState, Session, SessionStatus } from './index.ts'

/** A session with no exchange for this long goes behind "Show more". */
export const QUIET_SESSION_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Statuses of a session at work or waiting for an approval: it stays in the list. Not 'running', which
 * is a process that has reported nothing, as an agent resumed at start up that waits at its prompt.
 */
const BUSY: readonly SessionStatus[] = ['working', 'background', 'needs-approval']

/** Whether a session has to stay in the list, however long it has been quiet. */
export function staysListed(session: Session, status: SessionStatus): boolean {
  return Boolean(session.pinned) || Boolean(session.unread) || BUSY.includes(status)
}

/**
 * Whether the user put it behind "Show more" and nothing has happened in it since. One put there
 * until a time stays until that time is dealt with (see returnDueSessions).
 */
export function putBehindMore(session: Session): boolean {
  const at = session.snooze?.at ?? session.foldedAt
  return at !== undefined && (session.lastActiveAt ?? 0) <= at
}

/**
 * Whether some session's time has come, told from the state as saved without reading all of it:
 * this is asked every few seconds, and nearly always the answer is no.
 */
export function snoozeDue(saved: unknown, now: number): boolean {
  const sessions = (saved as { sessions?: unknown } | null | undefined)?.sessions
  return Array.isArray(sessions) && sessions.some((s) => {
    const until = cleanSnooze((s as { snooze?: unknown } | null)?.snooze)?.until
    return until !== undefined && until <= now
  })
}

/** A saved `snooze`; undefined when it is not one. */
export function cleanSnooze(value: unknown): Session['snooze'] {
  const { at, until } = (value ?? {}) as { at?: unknown; until?: unknown }
  return typeof at === 'number' && typeof until === 'number' && Number.isFinite(at) && Number.isFinite(until) && at > 0 && until > 0 ? { at, until } : undefined
}

/**
 * The times offered to put a session away until. "Tomorrow" and "next Monday" are 9:00 by the
 * computer's own clock, also across a change to or from summer time.
 */
export function snoozeTimes(now: number): { hour: number; tomorrow: number; monday: number } {
  const morning = (days: number) => {
    const day = new Date(now)
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, 9, 0, 0, 0).getTime()
  }
  return { hour: now + 60 * 60 * 1000, tomorrow: morning(1), monday: morning(((8 - new Date(now).getDay()) % 7) || 7) }
}

/**
 * Takes off the times that have come. `unread`: the sessions still away because of one, to show as
 * unread; those something happened in came back then. A time is dealt with once: it is taken off
 * here, so a clock put back afterwards brings nothing back.
 */
export function returnDueSessions(state: AppState, now: number): { state: AppState; unread: string[] } {
  const due = state.sessions.filter((s) => s.snooze && s.snooze.until <= now)
  if (!due.length) return { state, unread: [] }
  const ids = new Set(due.map((s) => s.id))
  return {
    state: {
      ...state,
      sessions: state.sessions.map((s) => {
        if (!ids.has(s.id)) return s
        const { snooze: _snooze, ...rest } = s
        return rest
      }),
    },
    unread: due.filter((s) => !s.archived && putBehindMore(s)).map((s) => s.id),
  }
}

/**
 * Whether it has been quiet for a week. One with no exchange recorded is never taken to be quiet:
 * nothing says when it was last used (a plain terminal may record none).
 */
export function isQuiet(session: Session, now: number): boolean {
  return session.lastActiveAt !== undefined && now - session.lastActiveAt >= QUIET_SESSION_MS
}

/**
 * The sessions of one list to keep behind "Show more". A session with one listed under it that stays
 * in the list stays too, so that the family is not split.
 */
export function sessionsBehindMore(sessions: readonly Session[], statusOf: (id: string) => SessionStatus, now: number): Set<string> {
  const behind = new Set(
    sessions.filter((s) => !staysListed(s, statusOf(s.id)) && (putBehindMore(s) || isQuiet(s, now))).map((s) => s.id),
  )
  if (!behind.size) return behind
  const parents = parentsInList(sessions)
  const inList = sessions.filter((s) => !behind.has(s.id))
  for (const s of inList) {
    for (let at = parents.get(s.id), hops = 0; at && hops < sessions.length; at = parents.get(at), hops++) behind.delete(at)
  }
  return behind
}

/** Puts a session behind "Show more" as of `at`, until `until` when one is given, or brings it back (null). */
export function setSessionFolded(state: AppState, id: string, at: number | null, until?: number): AppState {
  if (!state.sessions.some((s) => s.id === id && (s.foldedAt !== (at ?? undefined) || s.snooze !== undefined || until !== undefined))) return state
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id) return s
      const { foldedAt: _foldedAt, snooze: _snooze, ...rest } = s
      if (at === null) return rest
      return until === undefined ? { ...rest, foldedAt: at } : { ...rest, snooze: { at, until } }
    }),
  }
}
