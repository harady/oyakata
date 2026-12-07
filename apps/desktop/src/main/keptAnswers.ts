// Answers kept by key, so a command is not run again for each screen that asks. One that has grown
// old can be asked for again behind the screen, the kept one standing until the new one is in.

interface Kept<T> {
  answer: Promise<T>
  /** When it was last asked for. */
  at: number
  renewing?: boolean
}

export function keptAnswers<T>() {
  const kept = new Map<string, Kept<T>>()
  return {
    get: (key: string): Promise<T> | undefined => kept.get(key)?.answer,
    set(key: string, answer: Promise<T>): void {
      kept.set(key, { answer, at: Date.now() })
    },
    delete(key: string): void {
      kept.delete(key)
    },
    /**
     * Asks again when the kept answer is `maxAge` old or more, and not already being asked; true
     * while it is being asked. A new answer takes the old one's place only when `replaces` says it
     * tells something; either way it is not asked again for another `maxAge`.
     */
    renew(key: string, maxAge: number, ask: () => Promise<T>, replaces: (fresh: T) => boolean): boolean {
      const entry = kept.get(key)
      if (!entry) return false
      if (entry.renewing) return true
      if (Date.now() - entry.at < maxAge) return false
      entry.renewing = true
      const done = (fresh?: T) => {
        entry.renewing = false
        entry.at = Date.now()
        // Asked for by hand meanwhile: that answer is the newer one, and this entry is gone.
        if (fresh !== undefined && replaces(fresh)) entry.answer = Promise.resolve(fresh)
      }
      void ask().then(done, () => done())
      return true
    },
  }
}
