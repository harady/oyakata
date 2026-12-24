// The usage limits that stopped chats, for a phone's page: noted from what their agents say, so also
// while no window is open, and as a window's page has them (one handed off, or taken back there; see
// usageLimit.tsx).

import { limitAfter, type ClaudeStreamEvent, type SessionLimit, type TurnEnd } from '@oyakata/core'
import { mobileChanged } from './mobile'

const limits = new Map<string, SessionLimit>()

function put(sessionId: string, limit: SessionLimit | undefined): void {
  if (limits.get(sessionId) === limit) return
  if (limit) limits.set(sessionId, limit)
  else limits.delete(sessionId)
  mobileChanged()
}

export const limitSeen = (sessionId: string): SessionLimit | undefined => limits.get(sessionId)

/** A limit whose end its agent did not say is taken to hold this long. */
const LIMIT_UNSAID_MS = 5 * 60 * 60_000

/** Whether a limit still holds: it is kept past its reset, until the agent says it is lifted or a reply begins. */
export const limitHolds = (limit: SessionLimit | undefined, now: number): boolean => !!limit && now < (limit.resetsAt ?? limit.stoppedAt + LIMIT_UNSAID_MS)

/** How a turn ended, as its status says it: one that failed while a limit its stream told of holds was stopped by it. */
export const endWithLimit = (sessionId: string, end: TurnEnd | undefined, now = Date.now()): TurnEnd | undefined =>
  end === 'failed' && limitHolds(limitSeen(sessionId), now) ? 'limit' : end

/** What a chat's stream says. */
export function limitEvent(sessionId: string, event: ClaudeStreamEvent): void {
  if (event.kind === 'rate-limit' || event.kind === 'message-start') put(sessionId, limitAfter(limits.get(sessionId), event, Date.now()))
}

/** What the page of the window that looks after a session has; undefined when it has none any more. */
export const limitSaid = put

/** Of a session put away or gone: not told again if it comes back. */
export function forgetLimits(listed: (sessionId: string) => boolean): void {
  for (const id of limits.keys()) if (!listed(id)) limits.delete(id)
}
