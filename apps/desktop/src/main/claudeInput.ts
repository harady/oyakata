// What a Claude Code chat was given and has not worked through yet. Its status says "working" from
// the hook Claude Code calls as a turn begins; a message just written to it is not in that yet.
//
// A message given while Claude works goes one of two ways, and nothing in the stream names it:
//
//   - read in the turn under way: Claude Code takes in what waits as its tools are done, just before
//     it asks the model again. Never a command (`/compact`);
//   - left for a turn of its own, which begins once this one is over. That can take a while, as the
//     user's own hooks run first.
//
// So a message is known to be read only when tools were done after it was given and a reply began
// after that. Otherwise it still waits, however long its turn takes to begin.

import type { ClaudeStreamEvent } from '@oyakata/core'

/**
 * How long a message that may have been read in the turn that ended is still waited for. Claude
 * Code gives the hooks run before a turn 30 seconds by default.
 */
const MAYBE_READ_MS = 60_000

interface Given {
  command: boolean
  /** `taken-in`: tools were done since, so the next reply has read it. `maybe`: read, or still to be. */
  state: 'waiting' | 'taken-in' | 'maybe'
}

export class ClaudeInput {
  /** What was given and not seen to be read, in order. */
  private given: Given[] = []
  private inTurn = false
  /** Its tools were done and it has not begun to reply since: it takes in what waits about now. */
  private toolsDone = false
  private maybeUntil = Infinity
  /** Given something since a turn last ended. */
  private newSinceEnd = false

  wrote(text: string, now = Date.now()): void {
    this.dropRead(now)
    this.newSinceEnd = true
    const command = text.startsWith('/')
    this.given.push({ command, state: this.toolsDone && !command ? 'maybe' : 'waiting' })
  }

  saw(event: ClaudeStreamEvent, now = Date.now()): void {
    switch (event.kind) {
      case 'init':
        // A turn begins, with the first that waits. Claude Code may have put the next ones in with it.
        this.dropRead(now)
        if (!this.given.shift()) return
        for (const m of this.given) if (!m.command) m.state = 'maybe'
        this.toolsDone = false
        return this.works()
      case 'tools-done':
        this.works()
        this.toolsDone = true
        for (const m of this.given) if (!m.command) m.state = 'taken-in'
        return
      case 'text-delta':
        return this.works()
      case 'message-start':
        this.works()
        if (this.toolsDone) this.given = this.given.filter((m) => m.state !== 'taken-in')
        this.toolsDone = false
        return
      case 'turn-end':
        // A turn that did not say it began (a command's, in some versions) was the first one's.
        if (!this.inTurn) this.given.shift()
        // Stopped by the user, Claude Code may let go of what waits.
        for (const m of this.given) if (m.state === 'taken-in' || event.interrupted) m.state = 'maybe'
        this.inTurn = this.toolsDone = this.newSinceEnd = false
        this.maybeUntil = now + MAYBE_READ_MS
    }
  }

  /** Whether stopping it now could cut off something it was given. */
  underWay(now = Date.now()): boolean {
    this.dropRead(now)
    return this.inTurn || this.given.length > 0
  }

  /**
   * Whether it is in no turn and was given nothing since the last one ended. What that turn may have
   * read or let go of does not count: one left waiting for ever would keep it from being at rest.
   */
  atRest(): boolean {
    return !this.inTurn && !this.newSinceEnd
  }

  /** In a turn, seen to begin or not (one it woke up for, or was in when the app took it up). */
  private works(): void {
    this.inTurn = true
    this.maybeUntil = Infinity
  }

  private dropRead(now: number): void {
    if (now >= this.maybeUntil) this.given = this.given.filter((m) => m.state === 'waiting')
  }
}
