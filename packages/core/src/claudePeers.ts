// The name other Claude Code sessions use to send a message to a session.
//
// Claude Code writes a small file for each running session
// (`~/.claude/sessions/<pid>.json`) with the conversation's ID and the name
// that cross-session messages are addressed to, such as `my-project-ca`. That
// name comes from the working folder, so it does not say which Oyakata tab it
// is; Oyakata matches the conversation ID to its own sessions to show it.
//
// The format is Claude Code's own and is not documented, so a file that cannot
// be understood is skipped.

export interface ClaudePeer {
  /** Claude Code's conversation ID, the same as a session's vendorSessionId. */
  sessionId: string
  /** The name messages are addressed to. */
  name: string
  /** When Claude Code last updated the file, in milliseconds, or 0 when unknown. */
  updatedAt: number
}

/** Reads one session file. Null when it is not one, or has no name. */
export function parseClaudePeer(text: string): ClaudePeer | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const sessionId = typeof o.sessionId === 'string' ? o.sessionId : ''
  const name = typeof o.name === 'string' ? o.name.trim() : ''
  if (!sessionId || !name) return null
  const updatedAt = typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : 0
  return { sessionId, name, updatedAt }
}

/**
 * The name for a conversation. A conversation resumed after a restart can
 * have files from earlier runs; the most recently updated one is current.
 */
export function peerNameFor(peers: readonly ClaudePeer[], sessionId: string): string | null {
  let best: ClaudePeer | null = null
  for (const p of peers) {
    if (p.sessionId === sessionId && (!best || p.updatedAt >= best.updatedAt)) best = p
  }
  return best?.name ?? null
}
