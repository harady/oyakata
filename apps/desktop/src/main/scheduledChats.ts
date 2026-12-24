// The chats scheduled tasks go on in, as the app has them now (see startInChat in scheduledTasks.ts).

import { isHere, type SessionLimit } from '@oyakata/core'
import { sessionById } from './appState'
import type { ChatNow } from './scheduledTasks'
import { agentWaits } from './sessionMail'
import { limitSeen } from './sessionLimits'

/** A limit whose end its agent did not say is taken to hold this long. */
const LIMIT_UNSAID_MS = 5 * 60 * 60_000

export const limitHolds = (limit: SessionLimit | undefined, now: number): boolean => !!limit && now < (limit.resetsAt ?? limit.stoppedAt + LIMIT_UNSAID_MS)

/** `running`: whether the session's agent runs, or is about to. */
export function chatNow(sessionId: string, running: (sessionId: string) => boolean): ChatNow {
  const session = sessionById(sessionId)
  if (!session || session.archived) return 'gone'
  if (!isHere(session.cwd)) return 'elsewhere'
  if (limitHolds(limitSeen(sessionId) ?? session.limitWait, Date.now())) return { limit: '' }
  if (!running(sessionId)) return 'ended'
  return agentWaits(sessionId) ? 'waits' : 'busy'
}
