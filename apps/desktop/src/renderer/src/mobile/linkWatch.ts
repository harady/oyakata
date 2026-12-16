// Whether the phone still reaches its computer. A phone's connection often goes without a word: the
// screen was off, or it changed from Wi-Fi to the mobile network, and nothing closes the old
// connection, so the page would show an old state as if it were live. So the page asks the computer
// for a sign of life when it has been quiet, when a request goes unanswered, and at once when the
// page is shown again or the network changes; with no answer, the connection is let go and a new
// one is made.

/** Quiet this long while the page is shown, the computer is asked whether it is there. */
export const QUIET_MS = 15_000
/** It is asked this often anyway: a relay with no place left takes a phone it has not heard from for a while as gone (see RELAY_LIMITS.phoneQuietMs). */
export const ASK_MS = 30_000
/** How long the computer has to answer that. */
export const ANSWER_MS = 4_000
/** The same when the page is shown again or the network changed: the old connection is likely gone, and someone is waiting. */
export const ANSWER_NOW_MS = 2_000

interface LinkParts {
  /** Asks the computer anything; any answer will do. */
  probe: () => Promise<unknown>
  /**
   * Bytes written to the connection and not yet gone out (a photo being sent). A question waits behind
   * them, so while they are going down, the connection is not found gone for its answer being late.
   */
  unsentBytes?: () => number
  /** Lets the connection go: what is in flight on it fails, and is asked again on a new one. */
  lose: () => void
  now?: () => number
}

export class LinkWatch {
  private readonly parts: LinkParts
  private readonly now: () => number
  private heardAt = 0
  private askedAt = 0
  private up = false
  private checking: Promise<void> | null = null

  constructor(parts: LinkParts) {
    this.parts = parts
    this.now = parts.now ?? Date.now
  }

  /** Something came from the computer. */
  heard(): void {
    this.heardAt = this.now()
    // A connection just made: what made it was asked now.
    if (!this.up) this.askedAt = this.heardAt
    this.up = true
  }

  /** When the computer was last heard from; 0: not yet. */
  lastHeard(): number {
    return this.heardAt
  }

  /** Asks whether the computer is there, and lets the connection go when nothing comes back. One at a time. */
  check(answerMs = ANSWER_MS): Promise<void> {
    this.checking ??= this.ask(answerMs).finally(() => (this.checking = null))
    return this.checking
  }

  /** Called every few seconds while the page is shown. */
  tick(): void {
    if (this.up && (this.now() - this.heardAt >= QUIET_MS || this.now() - this.askedAt >= ASK_MS)) void this.check()
  }

  private async ask(answerMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), answerMs)))
    const before = this.heardAt
    this.askedAt = this.now()
    const queued = this.parts.unsentBytes?.() ?? 0
    const answered = await Promise.race([this.parts.probe().then(() => true, () => false), late])
    clearTimeout(timer)
    if (answered) return this.heard()
    // Something else came in the meantime (a long chat still loading): it is there.
    if (this.heardAt !== before) return
    // What is queued to go out is going down (less than when asked): a slow line, not a lost one.
    if (queued > 0 && (this.parts.unsentBytes?.() ?? queued) < queued) return
    this.up = false
    this.parts.lose()
  }
}

// --- Waiting before trying again ------------------------------------------------------------------------

const waiting = new Set<() => void>()

/** Waits before trying again, or until there is reason to try now (see tryNow). */
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const go = () => {
      clearTimeout(timer)
      waiting.delete(go)
      resolve()
    }
    const timer = setTimeout(go, ms)
    waiting.add(go)
  })
}

/** Ends every wait: the page is shown again, the network changed, or the computer answered. */
export function tryNow(): void {
  for (const go of [...waiting]) go()
}
