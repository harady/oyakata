// A session's status (working, needs approval, waiting...), as its agent's hooks, its terminal's
// output and the keys sent to it say. It is kept where the session's process runs: by the session
// host for each terminal it runs, or by the app for one it runs itself. So the status is the same
// wherever it is shown, goes on with no window open, and is there for an app that comes back.
//
// What an agent reports comes in as an `AgentEvent`, the shape of its status hooks (core's
// AgentHookEvent): an agent spoken to in JSON rather than run in a terminal gives its news in that
// shape too, and the status follows from it the same way.
//
// A turn that ends with work the agent started in the background still going on is working in
// the background (see backgroundWork.ts): looked at again every few seconds, until that work
// ends and the agent carries on by itself. A turn that failed is over all the same: the person
// sees that it did.

import { nextStatusState, readAgentEndedMark, type SessionStatus, type StatusEvent, type TurnEnd } from '@oyakata/core'
import type { AgentEvent, StatusSource } from './api'
import { awakeTimeout } from './awakeTimer.ts'
import { TranscriptWork, type BackgroundWork } from './backgroundWork.ts'

/** A session's status, and what it is read from. */
export interface TrackedStatus {
  status: SessionStatus
  source: StatusSource
  /** Only on the transition caused by a failed or interrupted turn. */
  turnFailed?: true
  /** With `waiting`: what is to be said of the turn beside that it is over. Gone once the next one begins. */
  end?: TurnEnd
  /** With the end `limit`: when it resets (ms), when that is known. */
  resetsAt?: number
}

/**
 * Estimated from activity: how long the output stays still after a prompt before the agent counts as
 * done. Awake time (see awakeTimer.ts): an agent the computer slept with is not done for that.
 */
export const QUIET_AFTER_MS = 4000
/**
 * How long after Enter an agent whose hooks have never said anything is taken to have none: an
 * administrator's settings may turn them off. It is estimated from activity then, if it still prints
 * (within STILL_PRINTS_MS): a prompt of its own answered before its first turn runs no hook either.
 */
export const NO_HOOKS_AFTER_MS = 3000
const STILL_PRINTS_MS = 1000
/** Working in the background: how often it is looked at again whether that work goes on. */
export const BACKGROUND_LOOK_MS = 3000

type State = { status: SessionStatus; beforeSubagentAsked?: SessionStatus }

export class StatusTracker {
  private state: State = { status: 'not-started' }
  private end: TurnEnd | undefined
  private resetsAt: number | undefined
  private source: StatusSource
  private stopQuiet: (() => void) | null = null
  /** Its hooks have said something: they run. */
  private heard = false
  private stopHookWait: (() => void) | null = null
  private printedAt = 0
  private backgroundTimer: ReturnType<typeof setInterval> | null = null
  private readonly changed: (status: TrackedStatus) => void
  private readonly work: BackgroundWork
  /** The end of the last output, where the mark that the agent ended may have been cut in two. */
  private markTail = ''

  /**
   * `changed` hears each change, the first once it is `started`: never the same status twice, unless
   * more is known of how the turn ended.
   */
  constructor(source: StatusSource, changed: (status: TrackedStatus) => void, work: BackgroundWork = new TranscriptWork()) {
    this.source = source
    this.changed = changed
    this.work = work
  }

  /** Its process started. */
  started(): void {
    this.apply({ kind: 'spawned' })
  }

  current(): TrackedStatus {
    return { status: this.state.status, source: this.source, ...(this.end ? { end: this.end } : {}), ...(this.end === 'limit' && this.resetsAt ? { resetsAt: this.resetsAt } : {}) }
  }

  /** What the agent reported. Once its hooks report, they replace the activity estimate. */
  hook(event: AgentEvent): void {
    this.heard = true
    this.clearHookWait()
    this.work.noted(event)
    const events: StatusEvent[] = [{ kind: 'hook', hook: event }]
    // A turn that ended: done, or working in the background (never said as done in between).
    const ended = nextStatusState(this.state, events[0]!).status
    if (ended === 'waiting' && this.state.status !== 'waiting' && event.name !== 'StopFailure' && this.work.pending()) events.push({ kind: 'background', pending: true })
    if (this.source === 'hooks') {
      this.apply(...events)
      return
    }
    // Permission requests remain wired up in activity mode. They must not replace the
    // activity estimate for the rest of the session.
    if (this.source === 'activity' && event.name === 'PermissionRequest') {
      this.clearQuiet()
      this.apply(...events)
      return
    }
    this.source = 'hooks'
    this.clearQuiet()
    // Said even when the status stays: what it is read from has changed.
    if (!this.apply(...events)) this.changed(this.current())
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
    if (this.source === 'hooks' && !this.heard && data.includes('\r')) this.awaitHook()
  }

  /**
   * The terminal printed: for the activity estimate, the agent is still at it. The shell an agent
   * runs in says when the agent has ended (AGENT_ENDED_MARK), the shell staying open: the session
   * has ended, as when the agent says so itself, also when it went without saying (it crashed).
   */
  output(data: string): void {
    if (this.state.status !== 'exited') {
      const read = readAgentEndedMark(this.markTail, data)
      this.markTail = read.seen ? '' : read.tail
      if (read.seen) return this.exited()
    }
    this.printedAt = Date.now()
    if (this.source === 'activity' && this.state.status === 'working') this.armQuiet()
  }

  /** A permission prompt was answered from the app; the agent carries on. */
  approvalAnswered(): void {
    this.apply({ kind: 'approval-answered' })
    if (this.source === 'activity' && this.state.status === 'working') this.armQuiet()
  }

  exited(): void {
    this.clearQuiet()
    this.clearHookWait()
    this.apply({ kind: 'exited' })
  }

  /** Stops its timers, for a session whose process is gone or taken away. */
  dispose(): void {
    this.clearQuiet()
    this.clearHookWait()
    this.lookAtBackground(false)
  }

  /** True when the status changed (and was said, once, as it is after all the events). */
  private apply(...events: StatusEvent[]): boolean {
    const next = events.reduce<State>((state, event) => nextStatusState(state, event), this.state)
    const changed = next.status !== this.state.status
    const end = next.status === 'waiting' ? this.endAfter(events, changed) : undefined
    const resetsAt = end === 'limit' ? (events.map((e) => (e.kind === 'hook' ? e.hook.limitResetsAt : undefined)).find(Boolean) ?? (changed ? undefined : this.resetsAt)) : undefined
    const more = end !== this.end || resetsAt !== this.resetsAt
    this.state = next
    this.end = end
    this.resetsAt = resetsAt
    this.lookAtBackground(next.status === 'background')
    if (changed) {
      const failed = events.some((e) => e.kind === 'user-interrupt' || (e.kind === 'hook' && !e.hook.agentId &&
        ['StopFailure', 'Interrupt', 'StopCancelled'].includes(e.hook.name)))
      this.changed(failed ? { ...this.current(), turnFailed: true } : this.current())
    } else if (more) this.changed(this.current())
    return changed || more
  }

  /**
   * What is to be said of a turn that is over. An agent run as a chat says its end twice, in its
   * stream and by its hook, and only one of the two may say why: the most that was said stays.
   */
  private endAfter(events: readonly StatusEvent[], began: boolean): TurnEnd | undefined {
    const before = began ? undefined : this.end
    for (const event of events) {
      if (event.kind !== 'hook' || event.hook.agentId) continue
      if (event.hook.name === 'StopFailure') return event.hook.usageLimit || before === 'limit' ? 'limit' : 'failed'
      if (event.hook.name === 'SessionEnd') return undefined
      if (event.hook.name === 'Stop' && !before && this.work.watching?.()) return 'watching'
    }
    return before
  }

  /** While working in the background, it is looked at again every few seconds whether that work goes on. */
  private lookAtBackground(on: boolean): void {
    if (on && !this.backgroundTimer) {
      this.backgroundTimer = setInterval(() => {
        if (!this.work.pending()) this.apply({ kind: 'background', pending: false })
      }, BACKGROUND_LOOK_MS)
    } else if (!on && this.backgroundTimer) {
      clearInterval(this.backgroundTimer)
      this.backgroundTimer = null
    }
  }

  private awaitHook(): void {
    this.clearHookWait()
    this.stopHookWait = awakeTimeout(() => {
      this.stopHookWait = null
      if (Date.now() - this.printedAt > STILL_PRINTS_MS || this.state.status === 'exited') return
      this.source = 'activity'
      this.apply({ kind: 'activity', activity: 'prompt' })
      if (this.state.status === 'working') this.armQuiet()
    }, NO_HOOKS_AFTER_MS)
  }

  private clearHookWait(): void {
    this.stopHookWait?.()
    this.stopHookWait = null
  }

  private armQuiet(): void {
    this.clearQuiet()
    this.stopQuiet = awakeTimeout(() => {
      this.stopQuiet = null
      this.apply({ kind: 'activity', activity: 'quiet' })
    }, QUIET_AFTER_MS)
  }

  private clearQuiet(): void {
    this.stopQuiet?.()
    this.stopQuiet = null
  }
}
