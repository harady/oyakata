// What a Claude Code chat was given and has not worked through yet. Its status says "working" from
// the hook Claude Code calls as a turn begins; a message just written to it is not in that yet.

import type { ClaudeStreamEvent } from '@oyakata/core'

/**
 * How long after a turn Claude Code may take to begin the next one with a message it was given
 * while it worked. It may have read that message in the turn already, and then says nothing more.
 */
const NEXT_TURN_MS = 5000

export class ClaudeInput {
  /** Messages written that no turn has been seen to begin with. */
  private waiting = 0
  private inTurn = false
  /** When the waiting ones are taken as read in the turn that ended. */
  private until = Infinity

  wrote(now = Date.now()): void {
    if (now >= this.until) this.waiting = 0
    this.waiting++
    this.until = Infinity
  }

  saw(event: ClaudeStreamEvent['kind'], now = Date.now()): void {
    if (event === 'init' && this.waiting) {
      // Claude Code says it as each turn begins.
      this.waiting--
      this.inTurn = true
      this.until = Infinity
    } else if (event === 'turn-end') {
      this.inTurn = false
      if (this.waiting) this.until = now + NEXT_TURN_MS
    }
  }

  /** Whether stopping it now could cut off something it was given. */
  underWay(now = Date.now()): boolean {
    return this.inTurn || (this.waiting > 0 && now < this.until)
  }
}
