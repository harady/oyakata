import type { RefObject } from 'react'
import { handOffSession, newId, type AppState, type Session, type VendorAccount, type VendorId } from '@oyakata/core'
import { buildHandoff } from '../handoff'
import { waitForTurnEnd } from '../handOffWaiting'
import * as terminals from '../terminalPool'
import { handingOff } from '../usageLimit'

/**
 * Hands a session's conversation to another vendor's agent, in a new session: 'unreadable' when it
 * cannot be read. Asked for while it is answering, it goes through once the turn ends, unless it is
 * called off meanwhile or waits already ('not-now', see handOffWaiting.tsx). The brief is read first,
 * so the new session is opened with everything it needs. `unseen`: asked from a phone, so the new
 * session starts also when its pane is not on the screen, and it waits ten minutes at most.
 * `account`: the one the person was shown beside the agent; null is its usual one.
 */
export async function handOffNow(stateRef: RefObject<AppState | null>, update: (fn: (s: AppState) => AppState) => void, session: Session, vendor: VendorId, account: VendorAccount | null, unseen = false): Promise<'done' | 'unreadable' | 'not-now'> {
  let done: 'done' | 'unreadable' | 'not-now' = 'unreadable'
  await handingOff(session.id, async () => {
    if (!(await waitForTurnEnd(terminals.statusOf, session.id, vendor, account?.folder, unseen ? 10 * 60_000 : undefined))) {
      done = 'not-now'
      return null
    }
    const brief = await buildHandoff(session)
    if (!brief) return null
    const { text, attachments } = brief
    const id = newId('s')
    const made = unseen && stateRef.current ? handOffSession(stateRef.current, session.id, vendor, id, account)?.session : undefined
    if (unseen && !made) return null
    update((s) => handOffSession(s, session.id, vendor, id, account)?.state ?? s)
    if (made) terminals.startToSend(made, text, attachments, 'phone')
    else terminals.sendWhenReady(id, text, undefined, { vendor, attachments, source: 'composer' })
    window.oyakata.countFeature('handoff')
    done = 'done'
    return { id, vendor }
  })
  return done
}
