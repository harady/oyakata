// What a phone asks for that takes a while is done once: the answer to an item's question, told only
// after the session that asked has it, and a new session, which may take its worktree first. The
// connection can be lost meanwhile (the phone's screen went off), and the computer's answer with it.
// The phone then asks the same again, and is told what became of the first. Kept in memory, for each
// paired phone by itself. (Messages to a session have phoneMessagesOnce.ts.)

/** How many are remembered for one phone, the latest. */
export const DONE_REMEMBERED = 50

export class PhoneDoneOnce {
  private readonly phones = new Map<string, Map<string, Promise<unknown>>>()

  /** Does `how`, unless this phone asked for the same (`key`, which names one kind of thing) before: then only what became of it is told. */
  do<T extends { ok: boolean }>(phone: string, key: string, how: () => Promise<T>): Promise<T> {
    const of = this.phones.get(phone) ?? new Map<string, Promise<unknown>>()
    this.phones.set(phone, of)
    const before = of.get(key)
    if (before) return before as Promise<T>
    const done = how()
    of.set(key, done)
    // What was not done can be asked for again.
    const forget = () => {
      if (of.get(key) === done) of.delete(key)
    }
    done.then((r) => { if (!r.ok) forget() }, forget)
    for (const old of of.keys()) {
      if (of.size <= DONE_REMEMBERED) break
      of.delete(old)
    }
    return done
  }

  /** A phone was removed: nothing of it is kept. */
  removed(phone: string): void {
    this.phones.delete(phone)
  }
}
