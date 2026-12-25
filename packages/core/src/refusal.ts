// The person's "no" to a call, or their stopping it, as its result says it. The words are the agent's
// own (Claude Code's, Codex's), or the app's where it was answered there (denialMessage in approval.ts).

import type { ChatTool } from './chat.ts'

const IN_APP = /^The user declined this in Oyakata(?: and said: ([\s\S]+)|\.)$/
// Claude Code's, in its terminal, as its conversation files have them (2.1.332 to 2.1.358).
const REFUSED = /^The user doesn't want to proceed with this tool use\./
const REASON = /To tell you how to proceed, the user said:\s*([\s\S]+)$/
/** Its words where no reason was given: also those of a call stopped with Esc. Whether it ran is said further on, or beside the result, where it is known. */
const STOP = /^The user doesn't want to (?:proceed with this tool use|take this action right now)\.[^\n]*? STOP what you are doing\b/
const WHILE_RUNNING = 'this call was stopped while running'
/** What Claude Code adds for the agent, after the reason. */
const NOTE = /\n\nNote: The user's next message may contain a correction or preference\.[\s\S]*$/
/** Codex's; one its settings refuse says "rejected by user approval settings". */
const IN_CODEX = /^(?:exec command|patch) rejected by user$/

/**
 * Whether the person refused a call, with the reason they gave, or stopped it (it may have run in
 * part); 'either' when it may be both, null when they did neither. A tool of an MCP server words its
 * own failures, so what one says is taken for the person's only where Claude Code records a denial.
 */
export function refusalOf(tool: Pick<ChatTool, 'name' | 'result' | 'isError' | 'denial'>): { reason?: string; stopped?: true | 'either' } | null {
  if (!tool.isError || !tool.result || (tool.name.startsWith('mcp__') && !tool.denial)) return null
  const said = tool.result.trim()
  const inApp = IN_APP.exec(said)
  if (inApp) return inApp[1] ? { reason: inApp[1] } : {}
  if (STOP.test(said)) return tool.denial?.beforeRun ? {} : { stopped: said.includes(WHILE_RUNNING) || 'either' }
  if (REFUSED.test(said)) {
    const reason = REASON.exec(said.replace(NOTE, ''))?.[1]?.trim()
    return reason ? { reason } : {}
  }
  return IN_CODEX.test(said) ? {} : null
}
