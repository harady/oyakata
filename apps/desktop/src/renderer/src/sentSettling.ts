// When a message sent over ssh, not in the conversation yet, stops being "not known yet whether it
// arrived" and can be put back in the box. Each message has a clock of its own: what is sent after
// it, and the agent's work on that, does not start it again.
// Times are of performance.now(), as timers are, not of the day: a change of the computer's clock counts for nothing.

import { undelivered, type ChatItem, type SentMessage } from '@oyakata/core'

/**
 * From when it is said not to be known until it counts as not delivered: with the seconds before
 * that, longer than ssh takes to find its connection gone (75 seconds, see machineStart.ts). Held
 * up on the way until then, it may still arrive, and would arrive twice if sent again.
 */
export const UNSURE_MS = 82_000

/** The messages on their way when their connection ended: they cannot arrive any more, only have arrived. */
export function connectionEnded(sent: readonly SentMessage[]): SentMessage[] {
  if (sent.every((m) => m.lost || m.gone)) return sent as SentMessage[]
  return sent.map((m) => (m.lost || m.gone ? m : { ...m, gone: true }))
}

/**
 * `waiting`, what is left of `sent` once those the conversation shows are taken out. Messages arrive
 * in the order sent, so one left before one that shows was passed: it need not wait for the agent
 * to stop working.
 */
export function markPassed(sent: readonly SentMessage[], waiting: readonly SentMessage[], items: readonly ChatItem[], now: number): SentMessage[] {
  const left = new Set(waiting.map((m) => m.id))
  const lastShown = Math.max(0, ...sent.filter((m) => !left.has(m.id)).map((m) => m.id))
  return waiting.map((m) => (m.lost || m.passed || m.id > lastShown || !undelivered(m, items) ? m : { ...m, passed: true, unsure: m.unsure ?? now }))
}

/** When the next of them is to be settled; null for none. `idle`: the agent has nothing left to take in. */
export function nextDue(sent: readonly SentMessage[], idle: boolean): number | null {
  const all = sent.flatMap((m) => dueOf(m, idle) ?? [])
  return all.length ? Math.min(...all) : null
}

/** The messages with those due by `now` said not to have been delivered, or gone if the conversation has them. */
export function settleDue(sent: readonly SentMessage[], items: readonly ChatItem[], idle: boolean, now: number): SentMessage[] {
  return sent.flatMap((m) => {
    const due = dueOf(m, idle)
    if (due === null || due > now) return [m]
    return undelivered(m, items) ? [{ ...m, lost: true }] : []
  })
}

function dueOf(m: SentMessage, idle: boolean): number | null {
  if (m.lost || !(idle || m.passed)) return null
  if (m.gone) return 0
  return m.unsure === undefined ? null : m.unsure + UNSURE_MS
}
