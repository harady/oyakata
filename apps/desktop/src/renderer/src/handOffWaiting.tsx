// A hand-off asked for while the agent is answering, or asks something: it goes through once the turn
// ends (see appHooks/handOffNow.ts). Until then a line over the session says so, with a way to call it off.

import { useSyncExternalStore } from 'react'
import { vendorById, type SessionStatus, type VendorId } from '@oyakata/core'
import { t } from './i18n'

interface Waiting { sessionId: string; vendor: VendorId; account?: string; canceled: boolean }
let waiting: readonly Waiting[] = []
const listeners = new Set<() => void>()

function put(next: readonly Waiting[]): void {
  waiting = next
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Whether a hand-off asked for now waits for the turn to end. */
export const turnUnderWay = (status: string): boolean => status === 'working' || status === 'needs-approval'

/**
 * Waits for the source's turn to end, so the brief has its whole last reply (at most `limitMs`, where
 * given; after that the conversation so far is handed over). False when it was called off, or when the
 * same hand-off waits already. Another agent or account (its folder) picked meanwhile takes the place of
 * the one before: one session takes over, not two.
 */
export async function waitForTurnEnd(statusOf: (id: string) => string, sessionId: string, vendor: VendorId, account: string | undefined, limitMs = Infinity): Promise<boolean> {
  if (waiting.some((w) => w.sessionId === sessionId && w.vendor === vendor && w.account === account)) return false
  if (!turnUnderWay(statusOf(sessionId))) return true
  for (const before of waiting.filter((w) => w.sessionId === sessionId)) cancel(before)
  const mine: Waiting = { sessionId, vendor, account, canceled: false }
  put([...waiting, mine])
  try {
    const until = Date.now() + limitMs
    while (!mine.canceled && turnUnderWay(statusOf(sessionId)) && Date.now() < until) await new Promise((r) => setTimeout(r, 1000))
    return !mine.canceled
  } finally {
    put(waiting.filter((w) => w !== mine))
  }
}

function cancel(one: Waiting): void {
  one.canceled = true
  // Gone from the screen at once, not at the next look.
  put(waiting.filter((w) => w !== one))
}

export function HandOffWaitingBar({ sessionId, status }: { sessionId: string; status: SessionStatus }) {
  const all = useSyncExternalStore(subscribe, () => waiting)
  return all.filter((one) => one.sessionId === sessionId).map((one) => (
    <div key={one.vendor} className="sign-in-bar usage-limit hand-off-waiting" role="status">
      <span>{t(status === 'needs-approval' ? 'Hands off to {agent} once you have answered and this turn ends.' : 'Hands off to {agent} once this turn ends.', { agent: vendorById(one.vendor).label })}</span>
      <button className="mini" onClick={() => cancel(one)}>{t('Cancel')}</button>
    </div>
  ))
}
