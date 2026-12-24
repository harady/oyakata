/**
 * What the main process asks a window's page to do in a session's terminal (what a phone asked,
 * messages from other sessions to type in): queued for the page to take, each answered once by
 * the page, or given up on.
 *
 * Given up on, it must never be done after all: one the page has not taken yet is taken back (a
 * page still loading would take it later, and do it while it is asked again); one it took and
 * never answered may have been done, and counts as unsure, never as not done.
 */

/** An act as its page takes it: its number, to answer it with. */
export interface QueuedAct<A> {
  n: number
  sessionId: string
  act: A
}

/** Done, not done, or 'unsure': maybe done, never said so. `why` is what the page said of one not done. */
export interface ActAnswer<Why> {
  ok: boolean | 'unsure'
  why?: Why
}

export class WindowActs<A, Why = never> {
  private readonly queued = new Map<number, QueuedAct<A>[]>()
  private readonly waiting = new Map<number, { pageId: number; taken: boolean; still?: () => boolean; done: (ok: boolean | 'unsure', why?: Why) => void }>()
  private last = 0
  private readonly takeWithinMs: number

  /** `takeWithinMs`: how long a page may take to take an act before it is taken back. */
  constructor(takeWithinMs: number) {
    this.takeWithinMs = takeWithinMs
  }

  /** Acts asked and not answered yet. */
  get size(): number {
    return this.waiting.size
  }

  /**
   * Asks a page to do an act. Not taken within the usual time: not done (taken back). Taken, not
   * answered within `ms` from now: unsure. `still`: whether it is still to be done as the page
   * comes to take it (one asked by a phone removed meanwhile is not): if not, it is not done.
   */
  ask(pageId: number, sessionId: string, act: A, ms: number, still?: () => boolean): Promise<ActAnswer<Why>> {
    return new Promise((resolve) => {
      const n = ++this.last
      const askedAt = Date.now()
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = (ok: boolean | 'unsure', why?: Why) => {
        clearTimeout(timer)
        this.waiting.delete(n)
        resolve(why === undefined ? { ok } : { ok, why })
      }
      const expire = () => {
        if (!this.waiting.get(n)?.taken) {
          this.drop(pageId, (a) => a.n === n)
          return done(false)
        }
        const left = ms - (Date.now() - askedAt)
        if (left > 0) timer = setTimeout(expire, left)
        else done('unsure')
      }
      timer = setTimeout(expire, Math.min(ms, this.takeWithinMs))
      this.waiting.set(n, { pageId, taken: false, ...(still ? { still } : {}), done })
      this.queued.set(pageId, [...(this.queued.get(pageId) ?? []), { n, sessionId, act }])
    })
  }

  /** What a page is to do now, taken once. */
  take(pageId: number): QueuedAct<A>[] {
    const acts = (this.queued.get(pageId) ?? []).filter((a) => {
      const waiting = this.waiting.get(a.n)
      if (!waiting?.still || waiting.still()) return true
      waiting.done(false)
      return false
    })
    this.queued.delete(pageId)
    for (const a of acts) {
      const waiting = this.waiting.get(a.n)
      if (waiting) waiting.taken = true
    }
    return acts
  }

  /** The page's answer; none once given up on. */
  answer(n: number, ok: boolean | 'unsure', why?: Why): void {
    this.waiting.get(n)?.done(ok, why)
  }

  /** A page gone: what it had not taken is not done; what it took and never answered, unsure. */
  pageGone(pageId: number): void {
    this.drop(pageId, () => true)
    for (const waiting of [...this.waiting.values()]) if (waiting.pageId === pageId) waiting.done(waiting.taken ? 'unsure' : false)
  }

  private drop(pageId: number, which: (a: QueuedAct<A>) => boolean): void {
    const left = (this.queued.get(pageId) ?? []).filter((a) => !which(a))
    if (left.length) this.queued.set(pageId, left)
    else this.queued.delete(pageId)
  }
}
