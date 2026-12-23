// A phone's message goes to its session once. The phone names each with an ID of its own; when the
// connection is lost before the answer, it asks by that ID what became of the message, and one that
// had not come by then is not taken later. Kept in memory, for each paired phone by itself.

/** What became of a message: it went, it did not (and will not), or that cannot be told. */
export type MessageOutcome = 'sent' | 'not' | 'unsure'

/** How long a message is remembered. */
export const REMEMBERED_MS = 24 * 60 * 60_000
/** How many are remembered for one phone, the latest. */
export const REMEMBERED_MOST = 200

/** `ago` is said before the phone has connected: a message may be older than it makes out by as much. */
const LATE_MS = 30_000

interface Remembered {
  sessionId: string
  at: number
  /** Nothing goes on with it any more. */
  over: boolean
  outcome: Promise<MessageOutcome>
}

interface OfPhone {
  messages: Map<string, Remembered>
  /** When the latest of those forgotten came: one as old may have been among them. */
  forgotten: number
}

export const isMessageId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)

export class PhoneMessagesOnce {
  private readonly phones = new Map<string, OfPhone>()
  private readonly now: () => number
  /** Nothing from before this is known. */
  private readonly from: number

  constructor(now: () => number = Date.now) {
    this.now = now
    this.from = now()
  }

  /** Does what sends message `id`, unless that ID was seen before: then only what became of it is told. */
  send(phone: string, id: string, sessionId: string, how: () => Promise<boolean | 'unsure'>): Promise<MessageOutcome> {
    const of = this.of(phone)
    const seen = of.messages.get(id)
    // An ID is of one message: the same for another session is a mistake, and nothing is sent for it.
    if (seen) return seen.sessionId === sessionId ? seen.outcome : Promise.resolve('not')
    // Failing halfway, it may have gone.
    const outcome = how().then((ok): MessageOutcome => (ok === 'unsure' ? 'unsure' : ok ? 'sent' : 'not'), (): MessageOutcome => 'unsure')
    const entry: Remembered = { sessionId, at: this.now(), over: false, outcome }
    void outcome.then(() => (entry.over = true))
    of.messages.set(id, entry)
    this.forget(of)
    return outcome
  }

  /**
   * What became of message `id`, written `ago` ms ago, once that is known; one that has not come is
   * refused from now on. `pairedAt`: when the phone was paired, before which nothing is known of it.
   */
  settle(phone: string, id: string, sessionId: string, ago: number, pairedAt: number): Promise<MessageOutcome> {
    const of = this.of(phone)
    this.forget(of)
    const seen = of.messages.get(id)
    if (seen) return seen.sessionId === sessionId ? seen.outcome : Promise.resolve('unsure')
    const written = this.now() - ago - LATE_MS
    const known = written > Math.max(this.from, pairedAt, of.forgotten)
    const outcome = Promise.resolve<MessageOutcome>(known ? 'not' : 'unsure')
    of.messages.set(id, { sessionId, at: this.now(), over: true, outcome })
    this.forget(of)
    return outcome
  }

  /** A phone was removed: nothing of it is kept. */
  removed(phone: string): void {
    this.phones.delete(phone)
  }

  /** How many are remembered for a phone. */
  count(phone: string): number {
    return this.phones.get(phone)?.messages.size ?? 0
  }

  private of(phone: string): OfPhone {
    const known = this.phones.get(phone)
    if (known) return known
    const made: OfPhone = { messages: new Map(), forgotten: 0 }
    this.phones.set(phone, made)
    return made
  }

  /** Lets go of what is too old or too many, the first come first; never of one still going. */
  private forget(of: OfPhone): void {
    let over = of.messages.size - REMEMBERED_MOST
    for (const [id, m] of of.messages) {
      if (over <= 0 && this.now() - m.at <= REMEMBERED_MS) return
      if (!m.over) continue
      of.messages.delete(id)
      of.forgotten = Math.max(of.forgotten, m.at)
      over--
    }
  }
}
