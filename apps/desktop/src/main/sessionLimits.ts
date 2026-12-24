// The usage limits that stopped chats, for a phone's page: noted from what their agents say, so also
// while no window is open, and as a window's page has them (one handed off, or taken back there; see
// usageLimit.tsx).

import { limitAfter, type ClaudeStreamEvent, type SessionLimit } from '@oyakata/core'
import { mobileChanged } from './mobile'

const limits = new Map<string, SessionLimit>()

function put(sessionId: string, limit: SessionLimit | undefined): void {
  if (limits.get(sessionId) === limit) return
  if (limit) limits.set(sessionId, limit)
  else limits.delete(sessionId)
  mobileChanged()
}

export const limitSeen = (sessionId: string): SessionLimit | undefined => limits.get(sessionId)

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
