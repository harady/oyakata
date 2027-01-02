// A card's answer typed from a phone goes step by step, each step with an ID of its own, when the
// computer takes each step once (keys-once): one sent again after its answer was lost is not typed
// again, so a card whose keys did not all get there can be answered again from where they stopped.

import type { KeyStep } from '@oyakata/core'

/** The answer a card last sent, and how far it got. */
export interface KeysTried {
  /** The steps, written out: the same answer given again goes on from where it stopped. */
  steps: string
  ids: string[]
  /** How many steps the computer said it took. */
  taken: number
  /** When it was first sent. */
  at: number
}

/**
 * How to send an answer after one that did not all get there: from which step and with which IDs;
 * `moved` when another answer would start where the selector may already be a step on; `ask` when
 * the computer is to be asked first whether the first step of the one before came.
 */
export type NextTry = { from: number; ids: string[]; at: number } | 'moved' | 'ask'

export const newKeyId = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')

export function nextTry(tried: KeysTried | undefined, steps: readonly KeyStep[], now: number, newId: () => string = newKeyId): NextTry {
  if (tried && tried.steps === JSON.stringify(steps)) return { from: tried.taken, ids: tried.ids, at: tried.at }
  if (tried && tried.taken > 0) return 'moved'
  if (tried) return 'ask'
  return { from: 0, ids: steps.map(() => newId()), at: now }
}
