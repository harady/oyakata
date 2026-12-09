// "Hand off": continue a conversation with another vendor's agent
// (requirement 7). The pane's options menu lists the other
// vendors; picking one opens that agent in the same folder (core: handOffSession),
// and sends it the conversation so far as its first message (core/handoff.ts).

import { handoffPrompt, reduceChat, vendorById, VENDORS, type Session, type VendorId } from '@oyakata/core'

/** The brief for the receiving agent, from the source's own conversation file. */
export async function buildHandoff(session: Session): Promise<string> {
  const read = session.vendorSessionId ? await window.oyakata.readConversation(session.vendor, session.vendorSessionId) : { entries: [], path: null }
  return handoffPrompt({ from: vendorById(session.vendor).label, items: reduceChat([], read.entries), transcriptPath: read.path, cwd: session.cwd })
}

/** The agents a conversation can be handed to: those known well, which read a brief; the others are started from the New session page. */
export function handOffTargets(vendor: VendorId) {
  return VENDORS.filter((v) => v.id !== 'shell' && !v.extra && v.id !== vendor)
}
