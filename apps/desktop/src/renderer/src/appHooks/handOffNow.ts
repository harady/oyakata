import type { RefObject } from 'react'
import { handOffSession, newId, type AppState, type Session, type VendorId } from '@oyakata/core'
import { buildHandoff, waitForTurnEnd } from '../handoff'
import * as terminals from '../terminalPool'
import { handingOff } from '../usageLimit'

/**
 * Hands a session's conversation to another vendor's agent, in a new session; false when it cannot be
 * read. Asked for while it is answering, it goes through once the turn ends. The brief is read first,
 * so the new session is opened with everything it needs. `unseen`: asked from a phone, so the new
 * session starts also when its pane is not on the screen.
 */
export async function handOffNow(stateRef: RefObject<AppState | null>, update: (fn: (s: AppState) => AppState) => void, session: Session, vendor: VendorId, unseen = false): Promise<boolean> {
  let done = false
  await handingOff(session.id, async () => {
    await waitForTurnEnd(terminals.statusOf, session.id)
    const brief = await buildHandoff(session)
    if (!brief) return null
    const { text, attachments } = brief
    const id = newId('s')
    const made = unseen && stateRef.current ? handOffSession(stateRef.current, session.id, vendor, id)?.session : undefined
    if (unseen && !made) return null
    update((s) => handOffSession(s, session.id, vendor, id)?.state ?? s)
    if (made) terminals.startToSend(made, text, attachments, 'phone')
    else terminals.sendWhenReady(id, text, undefined, { vendor, attachments, source: 'composer' })
    window.oyakata.countFeature('handoff')
    done = true
    return { id, vendor }
  })
  return done
}
