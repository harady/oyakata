// A phone's answer to an item's question is given once. Told only after the session that asked has
// it, which may take its agent's start, the answer to the phone can be lost with the connection (its
// screen went off meanwhile). The phone then asks the same again, and is told what became of the
// first, not that the question was answered already. Kept in memory, for each paired phone by itself.

import type { ItemAnswerDone, ItemAnswerGiven } from '../renderer/src/itemAnswer'

/** How many are remembered for one phone, the latest. */
export const ANSWERS_REMEMBERED = 50

export class PhoneItemAnswers {
  private readonly phones = new Map<string, Map<string, Promise<ItemAnswerDone>>>()

  /** Does what gives the answer to item n's question of `askedAt`, unless this phone gave the same one before: then only what became of it is told. */
  give(phone: string, n: number, askedAt: number, given: ItemAnswerGiven, how: () => Promise<ItemAnswerDone>): Promise<ItemAnswerDone> {
    const of = this.phones.get(phone) ?? new Map<string, Promise<ItemAnswerDone>>()
    this.phones.set(phone, of)
    const key = JSON.stringify([n, askedAt, 'choice' in given ? given.choice : given.text])
    const before = of.get(key)
    if (before) return before
    const done = how()
    of.set(key, done)
    // One not kept on the item can be given again.
    const forget = () => {
      if (of.get(key) === done) of.delete(key)
    }
    done.then((r) => { if (!r.ok) forget() }, forget)
    for (const old of of.keys()) {
      if (of.size <= ANSWERS_REMEMBERED) break
      of.delete(old)
    }
    return done
  }

  /** A phone was removed: nothing of it is kept. */
  removed(phone: string): void {
    this.phones.delete(phone)
  }
}
