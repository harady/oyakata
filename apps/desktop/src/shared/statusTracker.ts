// A session's status (working, needs approval, waiting...), as its agent's hooks, its terminal's
// output and the keys sent to it say. It is kept where the session's process runs: by the session
// host for each terminal it runs, or by the app for one it runs itself. So the status is the same
// wherever it is shown, goes on with no window open, and is there for an app that comes back.
//
// What an agent reports comes in as an `AgentEvent`, the shape of its status hooks (core's
// AgentHookEvent): an agent spoken to in JSON rather than run in a terminal gives its news in that
// shape too, and the status follows from it the same way.

import { nextStatusState, type SessionStatus, type StatusEvent } from '@oyakata/core'
import type { AgentEvent, StatusSource } from './api'

/** A session's status, and what it is read from. */
export interface TrackedStatus {
  status: SessionStatus
  source: StatusSource
}

/** Estimated from activity: how long the output stays still after a prompt before the agent counts as done. */
export const QUIET_AFTER_MS = 4000

export class StatusTracker {
  private state: { status: SessionStatus; beforeSubagentAsked?: SessionStatus } = { status: 'not-started' }
  private source: StatusSource
  private quietTimer: ReturnType<typeof setTimeout> | null = null

  /** `changed` hears each change, never the same status twice; the first once it is `started`. */
  constructor(
    source: StatusSource,
    private readonly changed: (status: TrackedStatus) => void,
  ) {
    this.source = source
  }

  /** Its process started. */
  started(): void {
    this.apply({ kind: 'spawned' })
  }

  current(): TrackedStatus {
    return { status: this.state.status, source: this.source }
  }

  /** What the agent reported. Once its hooks report, they replace the activity estimate. */
  hook(event: AgentEvent): void {
    if (this.source === 'hooks') {
      this.apply({ kind: 'hook', hook: event })
      return
    }
    this.source = 'hooks'
    this.clearQuiet()
    // Said even when the status stays: what it is read from has changed.
    if (!this.apply({ kind: 'hook', hook: event })) this.changed(this.current())
  }

  /**
   * What is sent to the terminal: a lone Escape or Ctrl+C declines a prompt or interrupts the
   * turn (an agent sends no hook for it); Enter is a prompt, for the activity estimate.
   */
  input(data: string): void {
    if (data === '\x1b' || data === '\x03') this.apply({ kind: 'user-interrupt' })
    if (this.source === 'activity' && data.includes('\r')) {
      this.apply({ kind: 'activity', activity: 'prompt' })
      if (this.state.status === 'working') this.armQuiet()
    }
  }

  /** The terminal printed: for the activity estimate, the agent is still at it. */
  output(): void {
    if (this.source === 'activity' && this.state.status === 'working') this.armQuiet()
  }

  /** A permission prompt was answered from the app; the agent carries on. */
  approvalAnswered(): void {
    this.apply({ kind: 'approval-answered' })
  }

  exited(): void {
    this.clearQuiet()
    this.apply({ kind: 'exited' })
  }

  /** Stops its timer, for a session whose process is gone or taken away. */
  dispose(): void {
    this.clearQuiet()
  }

  /** True when the status changed (and was said). */
  private apply(event: StatusEvent): boolean {
    const next = nextStatusState(this.state, event)
    const changed = next.status !== this.state.status
    this.state = next
    if (changed) this.changed(this.current())
    return changed
  }

  private armQuiet(): void {
    this.clearQuiet()
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null
      this.apply({ kind: 'activity', activity: 'quiet' })
    }, QUIET_AFTER_MS)
  }

  private clearQuiet(): void {
    if (this.quietTimer) clearTimeout(this.quietTimer)
    this.quietTimer = null
  }
}
