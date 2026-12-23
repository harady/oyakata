// When a message last went into each session, and from where: a message a phone kept while it was
// away goes by itself only if nothing else went in since the phone last heard from the computer.
// Kept in memory: of what came before the app started, nothing is known.

import type { TurnSource } from '@oyakata/core'

/** Why a message that waited does not go by itself. */
export type WaitedWhy =
  /** Written too long ago. */
  | 'late'
  /** Something else was said in the session since. */
  | 'other'
  /** The agent waits for the person's answer, and would take the message for it. */
  | 'asking'
  /** What was said since cannot be told. */
  | 'unknown'

/** A message goes by itself only this soon after it was written. */
export const WAITED_MOST_MS = 30 * 60_000

export class MessagesFrom {
  /** For each session, when each of those that write to it last did: a phone by its ID, else the kind of source. */
  private readonly last = new Map<string, Map<string, number>>()
  private readonly now: () => number
  private readonly from: number

  constructor(now: () => number = () => Date.now()) {
    this.now = now
    this.from = now()
  }

  /** A message was submitted in the app. A phone's is noted as it comes, with which phone it was (`fromPhone`). */
  submitted(sessionId: string, source: TurnSource | undefined): void {
    if (source !== 'phone') this.note(sessionId, source ?? 'background')
  }

  fromPhone(sessionId: string, phone: string): void {
    this.note(sessionId, `phone ${phone}`)
  }

  /** Whether a message of this phone may still go by itself: written `ago` ms ago, by one who last saw the session `seen` ms ago; or why not. */
  mayGo(sessionId: string, phone: string, ago: number, seen: number, asking: boolean): WaitedWhy | null {
    if (ago > WAITED_MOST_MS) return 'late'
    const since = this.now() - seen
    if (since < this.from) return 'unknown'
    for (const [who, at] of this.last.get(sessionId) ?? []) if (who !== `phone ${phone}` && at >= since) return 'other'
    return asking ? 'asking' : null
  }

  private note(sessionId: string, who: string): void {
    const of = this.last.get(sessionId) ?? new Map<string, number>()
    of.set(who, this.now())
    this.last.set(sessionId, of)
  }
}

export const messagesFrom = new MessagesFrom()
