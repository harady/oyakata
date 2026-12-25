// "Your turn": the sessions waiting for the person, to answer one after another. One is waiting
// while its agent asks for approval or asks a question, or has an unread reply to the person, or ended
// before it gave one. The one that has waited longest comes first.

import { jumpItems, type JumpItem } from './jumpPalette.ts'
import type { AppState, Session, Workbench } from './index.ts'
import { sessionsInLayout } from './layout.ts'
import type { MobileSession } from './mobile.ts'
import type { SessionStatus } from './status.ts'

export interface TurnItem extends JumpItem {
  /** When it last changed to what it is doing now, as near as the app keeps it. */
  since: number
}

/**
 * Whether a session with this status, read or not, waits for the person. A question waits whoever
 * asked for the turn; a finished turn, or one its agent ended in the middle of, only if it was theirs
 * (`forAgent`: another agent's).
 */
export function isPersonsTurn(status: SessionStatus, unread: boolean, forAgent = false): boolean {
  if (status === 'needs-approval') return true
  return unread && !forAgent && (status === 'waiting' || status === 'quiet' || status === 'exited')
}

/**
 * The status the lists show of a session. After the computer was off, or the app was quit, its agent
 * has said nothing yet, or has not been started, though the last answer to the person may still be
 * unread: that is as it was before, a finished turn that waits for them. Only what is shown: the agent
 * itself is at rest and can be sent to. What it asked before it ended is gone with it, and is not a
 * reply; and one the person has answered since (`personPending`) was cut off, not finished. One whose
 * agent ended in the middle of its turn still says so. One whose workbenches (`workbenches`, all there
 * are) were all put to sleep stays out of the way.
 */
export function statusWithReply(
  session: Pick<Session, 'id' | 'vendor' | 'unread' | 'personReply' | 'personPending' | 'endedMidway'>,
  status: SessionStatus,
  workbenches: readonly Pick<Workbench, 'layout' | 'asleep'>[] = [],
): SessionStatus {
  if ((status !== 'running' && status !== 'not-started') || !session.unread || !session.personReply || session.personPending || session.vendor === 'shell') return status
  const holding = status === 'not-started' ? workbenches.filter((w) => sessionsInLayout(w.layout).includes(session.id)) : []
  return holding.length && holding.every((w) => w.asleep) ? status : session.endedMidway && status === 'not-started' ? 'exited' : 'waiting'
}

/**
 * The time "Your turn" goes by for a session: when the turn of the person's they have not looked at
 * ended, if the app kept that, else when it last changed. A question waits from when it was asked.
 */
export function turnSince(session: Pick<Session, 'yourTurnAt' | 'lastActiveAt' | 'createdAt'>, status: SessionStatus): number {
  return (status === 'needs-approval' ? undefined : session.yourTurnAt) ?? session.lastActiveAt ?? session.createdAt
}

/** Whether a note a phone was sent of a session still says something: nobody has looked at it yet, nor answered it. */
export function phoneNoteStands(session: Pick<MobileSession, 'status' | 'unread'> | undefined): boolean {
  return !!session && session.unread && session.status !== 'working'
}

/** Of the sessions phones were told of before (`noted`), those whose notes go with the next note, which is of `next`. */
export function phoneNotesDone(noted: Iterable<string>, sessions: readonly Pick<MobileSession, 'id' | 'status' | 'unread'>[], next: string): string[] {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  return [...noted].filter((id) => id !== next && !phoneNoteStands(byId.get(id)))
}

/** The status a phone shows of a session, as the computer's lists do (`statusWithReply`). */
export function phoneStatus(session: Pick<MobileSession, 'status' | 'replyWaits'>): SessionStatus {
  return session.replyWaits ? 'waiting' : session.status
}

/** Of the sessions a phone is shown, those waiting for the person, the longest waiting first. */
export function phoneTurns(sessions: readonly MobileSession[]): MobileSession[] {
  return sessions.filter((s) => s.vendor !== 'shell' && isPersonsTurn(phoneStatus(s), s.unread, s.forAgent === true)).sort((a, b) => a.since - b.since)
}

/**
 * Whether a phone may mark this session as read: a finished turn that waits for the person, and the
 * one the phone was looking at (`since`). An answer that came since is news it has not shown, and an
 * approval or a question waits until it is answered.
 */
export function phoneMayMarkRead(sessions: readonly MobileSession[], sessionId: string, since: number): boolean {
  const turn = phoneTurns(sessions).find((s) => s.id === sessionId)
  return !!turn && turn.status !== 'needs-approval' && turn.since === since
}

/** The sessions waiting for the person, the longest waiting first. Plain shells are never listed. */
export function yourTurnItems(state: AppState, statusOf: (sessionId: string) => SessionStatus): TurnItem[] {
  return jumpItems(state, statusOf, '', null)
    .filter((item) => item.session.vendor !== 'shell' && isPersonsTurn(item.status, !!item.session.unread, !item.session.personReply))
    .map((item) => ({ ...item, since: turnSince(item.session, item.status) }))
    .sort((a, b) => a.since - b.since)
}
