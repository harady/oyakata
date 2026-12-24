// The chats scheduled tasks go on in, as the app has them now (see start in scheduledTasks.ts).

import { isHere, sessionPermissionLevel, type ScheduledChat, type SessionLimit } from '@oyakata/core'
import { defaultPermission } from './agentCheck'
import { sessionById } from './appState'
import type { ChatNow } from './scheduledTasks'
import { limitSeen } from './sessionLimits'

/** A limit whose end its agent did not say is taken to hold this long. */
const LIMIT_UNSAID_MS = 5 * 60 * 60_000

const limitHolds = (limit: SessionLimit | undefined, now: number): boolean => !!limit && now < (limit.resetsAt ?? limit.stoppedAt + LIMIT_UNSAID_MS)

export async function chatNow({ sessionId, level }: ScheduledChat): Promise<ChatNow> {
  const before = sessionById(sessionId)
  const defaults = before && !before.archived && isHere(before.cwd) ? await defaultPermission(before.vendor, before.cwd, before.account?.folder) : undefined
  // Taken after the wait, as it is now.
  const session = sessionById(sessionId)
  if (!session || session.archived) return 'gone'
  if (!isHere(session.cwd)) return 'elsewhere'
  if (level !== undefined && sessionPermissionLevel(session, defaults) > level) return 'looser'
  return limitHolds(limitSeen(sessionId) ?? session.limitWait, Date.now()) ? 'limit' : 'free'
}
