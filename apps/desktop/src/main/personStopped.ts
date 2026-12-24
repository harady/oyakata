// Sessions whose work the person stopped, until they next write to the agent: Auto-fix does not wake
// one about a conflict meanwhile, so that it does not take up again what the person just stopped.

const stopped = new Set<string>()

/** Whether the person stopped the session's work and has not written to its agent since. */
export function personStopped(sessionId: string): boolean {
  return stopped.has(sessionId)
}

/** The person stopped a chat's turn (its Stop button). */
export function notePersonStopped(sessionId: string): void {
  stopped.add(sessionId)
}

/** The person sent a chat a message. */
export function notePersonWrote(sessionId: string): void {
  stopped.delete(sessionId)
}

/**
 * Keys typed in a terminal: Esc alone or Ctrl+C stops its agent's work, Enter sends it something. What the
 * app types there for others comes this way too, and its Enter also ends a stop.
 */
export function notePersonKeys(sessionId: string, data: string): void {
  if (data === '\x1b' || data.includes('\x03')) stopped.add(sessionId)
  else if (data.includes('\r')) stopped.delete(sessionId)
}
