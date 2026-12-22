// "Hand off": continue a conversation with another vendor's agent
// (requirement 7). The pane's options menu lists the other
// vendors; picking one opens that agent in the same folder (core: handOffSession),
// and sends it the conversation so far as its first message (core/handoff.ts).

import { handoffPrompt, hasChatView, reduceChat, vendorById, VENDORS, type ChatItem, type Session, type VendorId } from '@oyakata/core'

/**
 * The brief for the receiving agent (null when the conversation cannot be read now): from the source's own conversation file as the chat view reads
 * it, or, for another agent, as the main process finds it (see handoffSource.ts).
 */
export async function buildHandoff(session: Session): Promise<string | null> {
  let source: { items: readonly ChatItem[]; path: string | null }
  if (hasChatView(session.vendor)) {
    const read = session.vendorSessionId ? await window.oyakata.readConversation(session.vendor, session.vendorSessionId) : { entries: [], path: null }
    source = { items: reduceChat([], read.entries), path: read.path }
  } else {
    source = await window.oyakata.handoffSource(session.id)
  }
  // Nothing to pass on (its file gone, its chat no longer running): no brief, and no session opened for one.
  if (!source.items.length) return null
  return handoffPrompt({ from: vendorById(session.vendor).label, items: source.items, transcriptPath: source.path, cwd: session.cwd })
}

/** The agents a conversation can be handed to: those known well, which read a brief; the others are started from the New session page. */
export function handOffTargets(vendor: VendorId) {
  return VENDORS.filter((v) => v.id !== 'shell' && !v.extra && v.id !== vendor)
}

/**
 * Waits for the source's turn to end, so the brief has its whole last reply: a hand-off asked for
 * while it is answering or waiting for approval goes through once it is done (at most `limitMs`;
 * after that the conversation so far is handed over).
 */
export async function waitForTurnEnd(statusOf: (id: string) => string, id: string, limitMs = 10 * 60_000): Promise<void> {
  const until = Date.now() + limitMs
  while (['working', 'needs-approval'].includes(statusOf(id)) && Date.now() < until) await new Promise((r) => setTimeout(r, 1000))
}
