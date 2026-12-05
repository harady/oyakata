// A reader that starts following the same conversation more often than RESTARTS_MAX times within
// RESTARTS_MS is starting it over and over (a page drawing a chat again and again): each start reads
// the file again from where the reader got to, its start if it never got the first read, and a long
// conversation read so many times a second holds up the whole app (see chatWatch.ts, which makes
// such a start wait). The log is told, at most once a minute.

const RESTARTS_MAX = 10
const RESTARTS_MS = 2000
const TELL_GAP_MS = 60_000

export class StartsOverAndOver {
  /** When each reader started lately. */
  private readonly starts = new Map<string, number[]>()
  private toldAt = -Infinity
  private readonly tell: (line: string) => void

  constructor(tell: (line: string) => void) {
    this.tell = tell
  }

  /**
   * Notes that the reader `key` starts following now; true when it has done so too often lately.
   * `label` names the conversation's session for the log, `waitMs` how long such a start waits.
   */
  note(key: string, label: () => string, waitMs: number, now = Date.now()): boolean {
    for (const [k, times] of this.starts) if (now - times.at(-1)! >= RESTARTS_MS) this.starts.delete(k)
    const times = (this.starts.get(key) ?? []).filter((t) => now - t < RESTARTS_MS)
    times.push(now)
    this.starts.set(key, times)
    if (times.length <= RESTARTS_MAX) return false
    if (now - this.toldAt >= TELL_GAP_MS) {
      this.toldAt = now
      this.tell(`A page started following the conversation of ${label()} ${times.length} times in ${RESTARTS_MS / 1000} s; each start waits ${waitMs} ms`)
    }
    return true
  }
}
