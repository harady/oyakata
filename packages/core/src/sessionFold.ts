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
 * Whether the user put it behind "Show more" and nothing has happened in it since.
 */
export function putBehindMore(session: Session): boolean {
  return session.foldedAt !== undefined && (session.lastActiveAt ?? 0) <= session.foldedAt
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

/** Puts a session behind "Show more" as of `at`, or brings it back (null). */
export function setSessionFolded(state: AppState, id: string, at: number | null): AppState {
  if (!state.sessions.some((s) => s.id === id && s.foldedAt !== (at ?? undefined))) return state
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id) return s
      const { foldedAt: _foldedAt, ...rest } = s
      return at === null ? rest : { ...rest, foldedAt: at }
    }),
  }
}
