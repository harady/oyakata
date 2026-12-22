// What can wait until the app's first screen is there: asking the agents' programs whether they are
// signed in and what is left of their usage, and `gh` for each repository's pull requests, starts
// several programs at once, which would compete with drawing the screen and starting the sessions on it.

/** How long what waits is held for the sessions on the screen at most: an agent can take long to draw, or ask something first. */
const AT_MOST_MS = 1500
const LOOK_EVERY_MS = 50
/** How long the page may stay busy before what waits goes on all the same. */
const IDLE_WITHIN_MS = 500

type Start = () => void | (() => void)

/** The time and the page's free moments, as a test gives its own. */
export interface Clock {
  now: () => number
  later: (run: () => void, ms: number) => void
  whenIdle: (run: () => void) => void
}

/** Holds what is put off until the first screen is drawn, its sessions with it. */
export class FirstScreen {
  private done = false
  private asked = false
  private readonly waiting = new Set<() => void>()
  private readonly clock: Clock

  constructor(clock: Clock) {
    this.clock = clock
  }

  /** The screen has its panes. `comingUp`: whether a session on it has still to draw its first words. */
  shown(comingUp: () => boolean): void {
    if (this.asked) return
    this.asked = true
    const until = this.clock.now() + AT_MOST_MS
    const look = () => {
      if (this.clock.now() < until && comingUp()) this.clock.later(look, LOOK_EVERY_MS)
      else this.clock.whenIdle(() => this.go())
    }
    look()
  }

  private go(): void {
    this.done = true
    const all = [...this.waiting]
    this.waiting.clear()
    for (const run of all) run()
  }

  /**
   * Runs `start` once the first screen is there; at once when it already is. For an effect: it
   * returns the cleanup, which also takes back a start still waiting.
   */
  after(start: Start): () => void {
    let end: void | (() => void)
    const run = () => {
      end = start()
    }
    if (this.done) run()
    else this.waiting.add(run)
    return () => {
      this.waiting.delete(run)
      end?.()
    }
  }
}

export const firstScreen = new FirstScreen({
  now: () => performance.now(),
  later: (run, ms) => void setTimeout(run, ms),
  whenIdle: (run) => void requestIdleCallback(run, { timeout: IDLE_WITHIN_MS }),
})
