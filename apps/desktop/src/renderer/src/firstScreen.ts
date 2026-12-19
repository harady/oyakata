// What can wait until the app's first screen is there: asking the agents' programs whether they are
// signed in and what is left of their usage starts several programs at once, which would compete
// with drawing the screen and starting its sessions.

/** How long the page may stay busy before what waited goes on all the same. */
const AT_MOST_MS = 2000

type Start = () => void | (() => void)

/** Holds what is put off until the first screen has been drawn and the page has nothing to do. */
export class FirstScreen {
  private done = false
  private asked = false
  private readonly waiting = new Set<() => void>()
  private readonly whenIdle: (run: () => void) => void

  constructor(whenIdle: (run: () => void) => void) {
    this.whenIdle = whenIdle
  }

  /** The screen has its sessions and panes: what waited goes on once the page is idle. */
  shown(): void {
    if (this.asked) return
    this.asked = true
    this.whenIdle(() => {
      this.done = true
      const all = [...this.waiting]
      this.waiting.clear()
      for (const run of all) run()
    })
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

export const firstScreen = new FirstScreen((run) => void requestIdleCallback(run, { timeout: AT_MOST_MS }))
