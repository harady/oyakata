// Whether an agent is compacting its conversation now, told by its hooks: Claude Code's
// PreCompact, then PostCompact. One it gives up (nothing to summarize yet) has no PostCompact:
// a tool it calls, or anything that ends the turn, says it is over too.

import type { AgentHookEvent } from './status.ts'

const OVER = new Set(['PostCompact', 'PreToolUse', 'Stop', 'StopFailure', 'Interrupt', 'UserPromptSubmit', 'SessionEnd'])

/** What a hook event says of its session compacting: begun, over, or nothing (null). */
export function compactionNews(event: AgentHookEvent): boolean | null {
  // A subagent compacting its own conversation says nothing of the session's.
  if (event.agentId) return null
  if (event.name === 'PreCompact') return true
  return OVER.has(event.name) ? false : null
}
