// Grok Build's status, from the record it keeps of each conversation: `events.jsonl` in the
// conversation's folder (`<GROK_HOME>/sessions/<the folder it ran in>/<conversation ID>/`), one
// JSON object a line (Grok Build 1.0.92). Read as it grows, its lines say what the hooks said,
// with nothing placed in Grok's own settings:
//
//   {"type":"turn_started", ...}                    a turn begins: working
//   {"type":"phase_changed","phase":"permission_prompt"}   it asks the user: needs approval
//   {"type":"phase_changed","phase":"tool_execution" | "streaming_text" | ...}   working on
//   {"type":"turn_ended","outcome":"completed" | ...}      the turn ended: done
//
// Each becomes the hook event of the same meaning (see status.ts), so a status is told as before.

import type { AgentHookEvent } from './status.ts'

/** The record's file name in a conversation's folder. */
export const GROK_EVENTS_FILE = 'events.jsonl'

/** The hook event a line of the record means for the status; null for one that says nothing of it. */
export function grokEventHook(line: string): AgentHookEvent | null {
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const { type, phase, outcome } = o as { type?: unknown; phase?: unknown; outcome?: unknown }
  if (type === 'turn_started') return { name: 'UserPromptSubmit' }
  if (type === 'phase_changed') {
    if (phase === 'permission_prompt') return { name: 'Notification', notificationType: 'permission_prompt' }
    // Any other phase is its work going on (after an answer to a prompt too).
    return typeof phase === 'string' ? { name: 'PreToolUse' } : null
  }
  if (type === 'turn_ended') {
    if (outcome === 'completed') return { name: 'Stop' }
    // Interrupted, declined, failed: the turn ended without completing, as its hooks said it.
    return { name: typeof outcome === 'string' && /cancel|interrupt|abort|declin/i.test(outcome) ? 'StopCancelled' : 'StopFailure' }
  }
  return null
}
