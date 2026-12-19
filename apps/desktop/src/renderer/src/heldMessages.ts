// Messages kept by the app while an agent works. They can be edited, moved or cancelled
// until the turn ends, when they are handed over
// (or at once, on Send now). Kept outside the chat view, which is not on the page while another tab
// of the pane or the terminal is shown.

import { useSyncExternalStore } from 'react'
import type { ChatAttachment } from '@oyakata/core'
import { chatTerminal } from './chatTerminal'
import { createListeners } from './listeners'
import type { QueuedMessageChange } from './queuedMessageRows'

export interface HeldMessage {
  id: number
  text: string
  vendor: string
  /**
   * Files sent with it, as copies the agent can still read when it is handed over. Kept with the
   * message, so one with files waits its turn too: going at once, it went before those typed first.
   */
  attachments?: readonly ChatAttachment[]
}

const NONE: readonly HeldMessage[] = []
const all = new Map<string, readonly HeldMessage[]>()
const listeners = createListeners()
let nextId = 1

export function heldOf(sessionId: string): readonly HeldMessage[] {
  return all.get(sessionId) ?? NONE
}

function setHeld(sessionId: string, list: readonly HeldMessage[]): void {
  if (list.length) all.set(sessionId, list)
  else all.delete(sessionId)
  listeners.tell()
}

/** Keeps a message back, after those already kept. */
export function holdMessage(sessionId: string, text: string, vendor: string, attachments: readonly ChatAttachment[] = []): void {
  setHeld(sessionId, [...heldOf(sessionId), { id: nextId++, text, vendor, ...(attachments.length ? { attachments } : {}) }])
}

/** Cancels one: it is never handed to the agent. */
export function dropHeld(sessionId: string, id: number): void {
  setHeld(sessionId, heldOf(sessionId).filter((m) => m.id !== id))
}

export function changeHeld(sessionId: string, change: QueuedMessageChange): boolean {
  const list = [...heldOf(sessionId)]
  const at = list.findIndex((m) => m.id === change.id)
  const message = list[at]
  if (!message) return false
  if (change.kind === 'edit') {
    // Its files are a message too: the words can go.
    if (!change.text.trim() && !message.attachments?.length) return false
    list[at] = { ...message, text: change.text }
  } else {
    const to = at + change.by
    if (to < 0 || to >= list.length) return false
    list[at] = list[to]!
    list[to] = message
  }
  setHeld(sessionId, list)
  return true
}

/** The messages kept back for a session, kept up to date. */
export function useHeld(sessionId: string): readonly HeldMessage[] {
  return useSyncExternalStore(listeners.subscribe, () => heldOf(sessionId))
}

/** What hands a batch over while the session's chat is on the page (it shows the messages as sent). */
type Releaser = (batch: readonly HeldMessage[]) => Promise<void>
const releasers = new Map<string, Releaser>()

/** Sets how a session's chat takes over the messages it hands over; the returned function undoes it. */
export function setReleaser(sessionId: string, releaser: Releaser): () => void {
  releasers.set(sessionId, releaser)
  return () => {
    if (releasers.get(sessionId) === releaser) releasers.delete(sessionId)
  }
}

/** Sessions whose next handing over (the turn's end) is of the first kept message only, and until when. */
const firstOnlyUntil = new Map<string, number>()
const FIRST_ONLY_MS = 15_000

/** The next time the kept messages are handed over (by the turn ending), only the first goes. */
export function releaseFirstOnly(sessionId: string): void {
  firstOnlyUntil.set(sessionId, Date.now() + FIRST_ONLY_MS)
}

/**
 * Sessions whose first message went alone: the rest wait for the turn it starts, until it has been
 * seen working (then they go when it ends) or until `until`, should it never start one.
 */
const afterFirst = new Map<string, { until: number; sawWorking: boolean }>()
const AFTER_FIRST_MS = 30_000

/** Tells that a session works or not, so that what waits for its turn knows the turn began. */
export function noteWorking(sessionId: string, working: boolean): void {
  console.log('HELD note', sessionId, working, Date.now() % 100000, JSON.stringify(afterFirst.get(sessionId) ?? null))
  const wait = afterFirst.get(sessionId)
  if (wait && working) wait.sawWorking = true
}

/** Hands the kept messages to the agent in queue order, all of them or the first `count`. Each goes once: they are taken first. */
export async function releaseHeld(sessionId: string, count?: number): Promise<void> {
  const kept = heldOf(sessionId)
  console.log('HELD release', sessionId, count, kept.length, Date.now() % 100000, JSON.stringify(afterFirst.get(sessionId) ?? null), firstOnlyUntil.has(sessionId))
  const waiting = afterFirst.get(sessionId)
  if (count === undefined && waiting) {
    // Asked again by every look at a session that is not busy yet: the turn of the first one is still to begin.
    if (!waiting.sawWorking && waiting.until > Date.now()) return
    afterFirst.delete(sessionId)
  }
  const only = firstOnlyUntil.get(sessionId)
  firstOnlyUntil.delete(sessionId)
  const limit = count ?? (only !== undefined && only > Date.now() ? 1 : undefined)
  const batch = limit === undefined ? kept : kept.slice(0, limit)
  if (!batch.length) return
  setHeld(sessionId, kept.slice(batch.length))
  if (limit !== undefined && count === undefined && kept.length > batch.length) afterFirst.set(sessionId, { until: Date.now() + AFTER_FIRST_MS, sawWorking: false })
  const releaser = releasers.get(sessionId)
  if (releaser) return releaser(batch)
  // No chat on the page to show them: the conversation shows them once they are in.
  for (const m of batch) {
    try {
      await chatTerminal().sendMessage(sessionId, m.text, m.vendor, m.attachments ?? [])
    } catch {
      // The session ended before the message arrived.
    }
  }
}
