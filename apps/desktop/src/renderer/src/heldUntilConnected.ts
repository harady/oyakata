// Chats on another machine from before the app was closed, while that machine is connected to and their agents are taken
// up there. A message sent meanwhile is kept in the queue, where it can be changed or cancelled, and goes once its agent
// is there and at rest (see releaseHeld). Not there in time, or not started, it is put back in the box.

import { useSyncExternalStore } from 'react'
import { addBeforeChatDraft } from './chatDraft.ts'
import { chatTerminal } from './chatTerminal.ts'
import { dropHeld, heldOf, holdMessage, keepWhileMoving, onceNotChanging, queuePause, releaseHeld } from './heldMessages.ts'
import { createListeners } from './listeners.ts'

/** As long as what is typed into a terminal is kept (EARLY_KEYS_MS in main/earlyKeys.ts). */
const THERE_WITHIN_MS = 30_000

/** The start of each such session still under way: whether its agent was there in the end. */
const starts = new Map<string, Promise<boolean>>()
const listeners = createListeners()

/** Its status can come before its agent is taken up, and takes no message until then: nothing in its queue is handed over meanwhile. */
export function noteConnecting(sessionId: string, started: Promise<{ ok: boolean }>): void {
  const end = keepWhileMoving(sessionId)
  const there = started.then((res) => res.ok, () => false)
  starts.set(sessionId, there)
  listeners.tell()
  void there.then((ok) => {
    // Started once more meanwhile: that one is waited for.
    if (starts.get(sessionId) !== there) return
    starts.delete(sessionId)
    end()
    listeners.tell()
    if (ok) {
      noLongerWaits(sessionId)
      releaseHeld(sessionId, chatTerminal().statusOf(sessionId))
    } else giveWaitingBack(sessionId)
  })
}

/**
 * The person starts a session once more while it is still being connected to: the start before ends without its
 * agent, and what waits goes on waiting for this one. The returned function is told whether its agent runs once
 * this start is over, should it have ended before connecting.
 */
export function noteConnectingAgain(sessionId: string): (ok: boolean) => void {
  if (!starts.has(sessionId)) return () => {}
  let tell = (_res: { ok: boolean }): void => {}
  noteConnecting(sessionId, new Promise((done) => (tell = done)))
  return (ok) => tell({ ok })
}

export const useConnecting = (sessionId: string): boolean => useSyncExternalStore(listeners.subscribe, () => starts.has(sessionId))

/** The messages each such session waits with: given back together, so that a later one never goes without those before it. */
const waits = new Map<string, { ids: Set<number>; timer: ReturnType<typeof setTimeout> }>()

function noLongerWaits(sessionId: string): void {
  clearTimeout(waits.get(sessionId)?.timer)
  waits.delete(sessionId)
}

/** Puts what waits back in the box; while the person changes one of them, only once that is done. */
export function giveWaitingBack(sessionId: string): void {
  const waiting = waits.get(sessionId)
  if (!waiting) return
  onceNotChanging(sessionId, () => {
    // Its agent came after all, meanwhile.
    if (waits.get(sessionId) !== waiting) return
    noLongerWaits(sessionId)
    // Their words as they are now, had they been changed; none of one that was cancelled.
    const back = heldOf(sessionId).filter((m) => waiting.ids.has(m.id))
    for (const m of back) dropHeld(sessionId, m.id)
    // Before what is being written, and without the keyboard: the person may be typing, here or elsewhere.
    if (back.length) addBeforeChatDraft(sessionId, back.map((m) => m.text))
  })
}

/** Keeps a message until its session's agent is there; false when it is by now, or when others wait for the person before it. */
export function holdUntilConnected(sessionId: string, text: string, vendor: string, within = THERE_WITHIN_MS): boolean {
  if (!starts.has(sessionId) || queuePause(sessionId)) return false
  holdMessage(sessionId, text, vendor)
  const id = heldOf(sessionId).at(-1)?.id
  if (!id) return false
  const waiting = waits.get(sessionId)
  if (waiting) waiting.ids.add(id)
  else waits.set(sessionId, { ids: new Set([id]), timer: setTimeout(() => giveWaitingBack(sessionId), within) })
  return true
}
