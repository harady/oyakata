// A turn that ended because no reply could be got: the connection or the agent's service failed,
// after the agent's own retries. Sending again is what goes on from it.

import type { AgentHookEvent } from './status.ts'
import { isRecord } from './records.ts'

/** What Claude Code's `StopFailure` hook names such a failure. A lost connection is `unknown`. */
const CLAUDE_UNREACHED = new Set(['server_error', 'overloaded', 'unknown'])

/** Codex's `codexErrorInfo` for such a failure: a name, or one name over its details. */
const CODEX_UNREACHED = new Set(['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected', 'responseTooManyFailedAttempts', 'internalServerError', 'serverOverloaded'])

/** What a hook event says: `true` the turn got no reply, `false` it is behind the session, `null` nothing. */
export function unreachedNews(event: AgentHookEvent): boolean | null {
  if (event.name === 'StopFailure') return !event.usageLimit && !event.agentId && CLAUDE_UNREACHED.has(event.error ?? '') ? true : null
  // A new turn, a finished one, or a new conversation leaves the failed one behind.
  if (event.name === 'Stop' || event.name === 'UserPromptSubmit' || event.name === 'SessionStart') return event.agentId ? null : false
  return null
}

/** Whether a failed Codex turn got no reply. A request its service refused (4xx) is not sent again. */
export function codexUnreached(info: unknown): boolean {
  if (typeof info === 'string') return CODEX_UNREACHED.has(info)
  if (!isRecord(info)) return false
  return Object.entries(info).some(([name, why]) => {
    const status = isRecord(why) && typeof why.httpStatusCode === 'number' ? why.httpStatusCode : undefined
    return CODEX_UNREACHED.has(name) && !(status !== undefined && status >= 400 && status < 500)
  })
}
