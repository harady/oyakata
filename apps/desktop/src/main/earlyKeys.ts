// Keys typed in a terminal before this app has the one that runs for it: right after an update, or while
// the connection to another machine is made again. They are kept in the order they came and given to
// the terminal once it is taken up as it runs. All or none: where it is started anew, has ended, asks
// something by then or takes too long, none are given, and the person is told.

/** Longer than a connection takes to be made on a busy computer. An Enter kept longer could answer something asked since. */
export const EARLY_KEYS_MS = 30_000
/** An Enter goes apart from what is around it: an agent takes one that comes with other text for part of a paste. */
export const ENTER_APART_MS = 100

/** What a terminal tells its program by itself: that it has the focus, or lost it. */
const FOCUS_REPORT = /^\x1b\[[IO]$/

export interface EarlyKeysParts {
  /** Writes to the terminal that runs for the session; false when there is none (any more). */
  write: (id: string, data: string) => boolean
  /** Tells the person that what they typed was not sent. */
  dropped: (id: string) => void
  later?: (then: () => void, ms: number) => () => void
}

interface Early {
  keys: string[]
  /** What was typed was let go of: what follows is too, until there is a terminal. */
  lost: boolean
  giving: boolean
  stop: () => void
}

export function createEarlyKeys({ write, dropped, later = (then, ms) => {
  const timer = setTimeout(then, ms)
  return () => clearTimeout(timer)
} }: EarlyKeysParts) {
  const early = new Map<string, Early>()

  const lose = (id: string, e: Early): void => {
    e.stop()
    e.keys = []
    e.lost = true
    dropped(id)
  }

  const give = (id: string, e: Early): void => {
    if (early.get(id) !== e) return
    for (let first = true; e.keys.length; first = false) {
      if (e.keys[0] === '\r' && !first) return void (e.stop = later(() => give(id, e), ENTER_APART_MS))
      const data = e.keys.shift()!
      if (!write(id, data)) {
        early.delete(id)
        return dropped(id)
      }
      if (data === '\r') return void (e.stop = later(() => give(id, e), ENTER_APART_MS))
    }
    early.delete(id)
  }

  return {
    /** Keeps keys for a session with no terminal yet. */
    keep(id: string, data: string): void {
      if (FOCUS_REPORT.test(data)) return
      const e = early.get(id)
      if (e) return void (e.lost || e.keys.push(data))
      const kept: Early = { keys: [data], lost: false, giving: false, stop: () => {} }
      early.set(id, kept)
      kept.stop = later(() => lose(id, kept), EARLY_KEYS_MS)
    },
    /** Keys typed while those before them are still being given go after them; false when none are. */
    follows(id: string, data: string): boolean {
      const e = early.get(id)
      if (!e?.giving) return false
      e.keys.push(data)
      return true
    },
    /** The session's terminal was taken up as it runs: it is given what was typed for it. */
    give(id: string): void {
      const e = early.get(id)
      if (!e || e.giving) return
      e.stop()
      if (e.lost) return void early.delete(id)
      e.giving = true
      give(id, e)
    },
    /** What runs for the session is not what the keys were typed for, or nothing does. */
    drop(id: string): void {
      const e = early.get(id)
      if (!e || e.giving) return
      early.delete(id)
      if (!e.lost) lose(id, e)
    },
    /** The person stopped the session: nothing is left to say. */
    forget(id: string): void {
      early.get(id)?.stop()
      early.delete(id)
    },
  }
}
