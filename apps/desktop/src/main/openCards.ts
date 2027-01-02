// The cards of the app that wait for the person in a chat (a secret, the browser, a scheduled task).
// A session is the person's turn for as long as any of them waits, whatever else is answered meanwhile.

import type { SessionStatus } from '@oyakata/core'
import { pendingBrowserAccess } from './agentBrowser'
import { scheduleHereWaits } from './scheduleHere'
import { pendingSecrets } from './secrets'

/** A card whose answer the agent's command waits for, of any kind. */
export function cardWaits(sessionId: string): boolean {
  return secretOrBrowserWaits(sessionId) || scheduleHereWaits(sessionId)
}

const secretOrBrowserWaits = (sessionId: string): boolean =>
  pendingSecrets().some((r) => r.sessionId === sessionId) || pendingBrowserAccess().some((r) => r.sessionId === sessionId)

/**
 * How a session is shown and told of: its agent's status, or the person's turn while a card waits in a
 * turn under way. A turn that has ended is shown as ended, card or not: what is typed or queued would
 * otherwise wait for the card. A scheduled task's card marks its session itself (see statusWithCard).
 */
export function shownStatus(sessionId: string, status: SessionStatus): SessionStatus {
  return (status === 'working' || status === 'needs-approval') && secretOrBrowserWaits(sessionId) ? 'needs-approval' : status
}
