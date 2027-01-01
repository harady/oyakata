// The cards of the app that wait for the person in a chat (a secret, the browser, a scheduled task).
// A session is the person's turn for as long as any of them waits, whatever else is answered meanwhile.

import type { SessionStatus } from '@oyakata/core'
import { pendingBrowserAccess } from './agentBrowser'
import { scheduleHereWaits } from './scheduleHere'
import { pendingSecrets } from './secrets'

export function cardWaits(sessionId: string): boolean {
  return pendingSecrets().some((r) => r.sessionId === sessionId) || pendingBrowserAccess().some((r) => r.sessionId === sessionId) || scheduleHereWaits(sessionId)
}

/** How a session is shown and told of: its agent's status, or the person's turn while a card waits. */
export function shownStatus(sessionId: string, status: SessionStatus): SessionStatus {
  return status !== 'exited' && cardWaits(sessionId) ? 'needs-approval' : status
}
