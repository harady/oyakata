// Session status: what a session is doing right now, as shown in the UI.
//
// The process layer only knows "started" and "exited". Vendors that report
// more (Claude Code and Codex through their hooks) refine that into
// "working", "needs approval" and "done, waiting for you". Vendors without
// such a channel are estimated from terminal activity: "working" after a
// prompt is sent, "quiet" once the output has stopped for a while.

import type { Workbench } from './index.ts'
import { sessionsInLayout } from './layout.ts'

export type SessionStatus =
  | 'not-started'
  /** The process is alive, but the agent has not reported anything (yet). */
  | 'running'
  | 'working'
  /** The agent is blocked on a permission prompt or a question. */
  | 'needs-approval'
  /** The agent finished its turn and is waiting for the next prompt. */
  | 'waiting'
  /**
   * The agent's turn ended, but work it started in the background (a command, a subagent) goes
   * on, and it carries on by itself once that ends. It takes a prompt meanwhile.
   */
  | 'background'
  /**
   * Estimated from terminal activity: the output stopped after a prompt. The
   * agent is probably done or asking something, but it did not say which.
   */
  | 'quiet'
  | 'exited'

/**
 * The words for each status: Working, Needs you, Done and
 * Idle. "Idle" covers an agent that is running but has said nothing yet (for
 * example one resumed when the app restarted): it is waiting at its input
 * box, so calling it "running" made it look stuck. An agent that only went
 * quiet is shown as done.
 */
export const STATUS_LABEL: Record<ShownStatus, string> = {
  'not-started': 'Not started',
  running: 'Idle',
  working: 'Working',
  'needs-approval': 'Needs you',
  waiting: 'Done',
  background: 'Working in background',
  quiet: 'Done',
  exited: 'Exited',
  limit: 'Limit reached',
  failed: 'Failed',
}

/** An agent at work that has not moved for this many minutes is shown with how long. */
export const QUIET_FROM_MINUTES = 30

/** Short labels for tight places such as pane headers. */
export const STATUS_SHORT_LABEL: Record<ShownStatus, string> = { ...STATUS_LABEL, background: 'In background' }

/**
 * What is to be said of a turn that is over beside that it is: its agent's usage limit stopped it,
 * it failed, the person stopped it, or all that goes on is something the agent watches (a monitor), which may never end.
 * The session is `waiting` all the same, so it is the person's turn and they are told, as of any.
 */
export type TurnEnd = 'limit' | 'failed' | 'watching' | 'stopped'

/** A status as the lists show it. */
export type ShownStatus = SessionStatus | 'limit' | 'failed'

export function shownStatus(status: SessionStatus, end?: TurnEnd): ShownStatus {
  if (status !== 'waiting' || !end) return status
  if (end === 'watching') return 'background'
  // Stopped by the person: nothing was finished, and nothing waits to be looked at.
  return end === 'stopped' ? 'running' : end
}

/** Events that move a session between statuses. */
export type StatusEvent =
  | { kind: 'spawned' }
  | { kind: 'exited' }
  | { kind: 'hook'; hook: AgentHookEvent }
  /**
   * The user pressed Escape or Ctrl+C in the session's terminal. Claude Code
   * sends no hook when a prompt is declined or a turn is interrupted, so this
   * is the only sign that the agent stopped and is back at its input box.
   */
  | { kind: 'user-interrupt' }
  /** The user answered a permission prompt from the chat; the agent carries on. */
  | { kind: 'approval-answered' }
  /**
   * Terminal activity, for vendors without hooks: `prompt` when the user
   * presses Enter, `quiet` when the output has stopped for a while.
   */
  | { kind: 'activity'; activity: 'prompt' | 'quiet' }
  /**
   * Whether work the agent started in the background goes on (read from its conversation's
   * record): a turn that ends with some going on is working in the background. Once it has
   * ended, the agent is told and carries on by itself: working again, until its turn ends.
   */
  | { kind: 'background'; pending: boolean }

/**
 * A hook event reported by an agent. `name` is the vendor's event name.
 * Claude Code and Codex share most names (`UserPromptSubmit`, `PreToolUse`,
 * `Stop`, ...); Codex adds `Interrupt`.
 */
export interface AgentHookEvent {
  name: string
  /** Claude Code `Notification` events carry a type such as `permission_prompt`. */
  notificationType?: string
  /** Claude Code `SessionEnd` events carry a reason such as `clear` or `exit`. */
  reason?: string
  /** Claude Code's compaction hooks say whether the person asked (`/compact`) or it began by itself. */
  trigger?: 'manual' | 'auto'
  /** Claude Code `StopFailure` events name why the turn failed, such as `authentication_failed`. */
  error?: string
  /** With `StopFailure`: what stopped it is surely the plan's usage limit, not a passing one. */
  usageLimit?: true
  /** With `usageLimit`: when it resets (ms), when that is known. */
  limitResetsAt?: number
  /** Claude Code's `Stop` lists the work that goes on in the background; missing when it does not say. */
  background?: BackgroundTask[]
  /** Claude Code's `Stop` says whether the agent has planned to go on later by itself; missing when it does not say. */
  planned?: boolean
  /** Claude Code's hooks name the permission mode the session is in (`default`, `acceptEdits`, `plan`…). */
  permissionMode?: string
  /** Claude Code's `SubagentStart` and `SubagentStop` name the subagent and its kind. */
  agentId?: string
  agentType?: string
  /** Where Claude Code keeps the conversation; a subagent's record is beside it. */
  transcriptPath?: string
  /** A `UserPromptSubmit` whose prompt is a person's own words (see isPersonsPrompt). */
  byPerson?: true
}

/** Work that goes on in the background after a turn. */
export interface BackgroundTask {
  id: string
  /** It only watches for something, and may go on for as long as the session does. */
  watch?: true
}

/** Read from what the agent does, not told by a hook: it asked its model or began to write, so a turn goes on. */
export const TURN_GOES_ON = 'TurnGoesOn'

/** Pure transition function. Unknown events leave the status unchanged. */
export function nextStatus(prev: SessionStatus, event: StatusEvent): SessionStatus {
  if (event.kind === 'spawned') return 'running'
  if (event.kind === 'exited') return 'exited'
  if (prev === 'exited' || prev === 'not-started') return prev
  if (event.kind === 'user-interrupt') {
    return prev === 'needs-approval' || prev === 'working' ? 'waiting' : prev
  }
  if (event.kind === 'approval-answered') return prev === 'needs-approval' ? 'working' : prev
  if (event.kind === 'activity') {
    if (event.activity === 'prompt') return prev === 'needs-approval' ? prev : 'working'
    return prev === 'working' ? 'quiet' : prev
  }
  if (event.kind === 'background') {
    if (event.pending) return prev === 'waiting' ? 'background' : prev
    return prev === 'background' ? 'working' : prev
  }
  const { name, notificationType, reason, agentId } = event.hook
  // A subagent's own tool calls (Claude Code names the subagent on them) say nothing about the
  // session's turn: one running in the background goes on after the turn ended, and is listed
  // under the session as working by itself. What it asks of the user still counts.
  if (agentId && (name === 'PreToolUse' || name === 'PostToolUse' || name === 'PostToolUseFailure')) return prev
  switch (name) {
    case 'UserPromptSubmit':
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'SubagentStart':
      return 'working'
    // A subagent may wait for the person meanwhile.
    case TURN_GOES_ON:
      return prev === 'needs-approval' ? prev : 'working'
    // Asked for with /compact, the agent is busy till it is done. One that begins by itself is
    // not a turn: while the agent waits at its input box it ends with no Stop to follow, so the
    // status stays as it was (a turn that goes on is working already).
    case 'PreCompact':
      return event.hook.trigger === 'auto' ? prev : 'working'
    // Asked for with /compact, it was all there was to do; else the turn goes on.
    case 'PostCompact':
      return event.hook.trigger === 'manual' ? 'waiting' : prev
    case 'PermissionRequest':
      return 'needs-approval'
    case 'Notification':
      if (notificationType === 'permission_prompt' || notificationType === 'elicitation_dialog') {
        return 'needs-approval'
      }
      // `idle_prompt` fires after the agent has been waiting for a while.
      // Working in the background, it waits at its input box all the while: it still is.
      if (notificationType === 'idle_prompt') return prev === 'needs-approval' || prev === 'background' ? prev : 'waiting'
      return prev
    case 'Stop':
    case 'StopFailure':
    // Codex: the user interrupted the turn (Escape) or declined a prompt.
    case 'Interrupt':
    // Grok Build: the turn ended without completing (interrupt, declined prompt, ...).
    case 'StopCancelled':
      return 'waiting'
    case 'SessionEnd':
      // `/clear` ends one conversation and starts the next in the same process.
      return reason === 'clear' ? 'waiting' : 'exited'
    default:
      return prev
  }
}

/**
 * A session's status, and what it was before a subagent asked for a permission: once that is
 * answered (the subagent's tool runs, or the app's card is answered), the session goes back to
 * it. A subagent in the background may ask after the session's turn ended, and no turn end
 * follows to put the session back.
 */
export interface StatusState {
  status: SessionStatus
  beforeSubagentAsked?: SessionStatus
}

export function nextStatusState(state: StatusState, event: StatusEvent): StatusState {
  const before = state.beforeSubagentAsked
  if (event.kind === 'hook' && event.hook.agentId) {
    const { name } = event.hook
    if (name === 'PermissionRequest') {
      const status = nextStatus(state.status, event)
      return status === 'needs-approval' ? { status, beforeSubagentAsked: before ?? state.status } : { status }
    }
    if (before && (name === 'PostToolUse' || name === 'PostToolUseFailure')) return { status: before }
  }
  if (before && event.kind === 'approval-answered' && state.status === 'needs-approval') return { status: before }
  const status = nextStatus(state.status, event)
  return before && status === 'needs-approval' ? { status, beforeSubagentAsked: before } : { status }
}

/** Statuses that ask the user to do something. */
export function needsAttention(status: SessionStatus): boolean {
  return status === 'needs-approval' || status === 'waiting' || status === 'quiet'
}

export interface AttentionSummary {
  needsApproval: number
  waiting: number
  /** Of those waiting, the worst that a last turn ended with; none when all are simply done. */
  worst?: 'failed' | 'limit'
}

/** The two together. */
export function addAttention(a: AttentionSummary, b: AttentionSummary): AttentionSummary {
  const worst = a.worst === 'failed' || b.worst === 'failed' ? 'failed' : (a.worst ?? b.worst)
  return { needsApproval: a.needsApproval + b.needsApproval, waiting: a.waiting + b.waiting, ...(worst ? { worst } : {}) }
}

/** Counts the sessions that need the user. */
export function attentionOf(
  sessionIds: readonly string[],
  statusOf: (sessionId: string) => SessionStatus,
  endOf: (sessionId: string) => TurnEnd | undefined = () => undefined,
): AttentionSummary {
  return sessionIds.reduce<AttentionSummary>((sum, id) => {
    const status = statusOf(id)
    if (status === 'needs-approval') return addAttention(sum, { needsApproval: 1, waiting: 0 })
    if (status !== 'waiting' && status !== 'quiet') return sum
    const shown = shownStatus(status, endOf(id))
    if (shown === 'running') return sum
    return addAttention(sum, { needsApproval: 0, waiting: 1, ...(shown === 'failed' || shown === 'limit' ? { worst: shown } : {}) })
  }, { needsApproval: 0, waiting: 0 })
}

/** Counts the sessions shown in a workbench that need the user. */
export function workbenchAttention(
  workbench: Workbench,
  statusOf: (sessionId: string) => SessionStatus,
  endOf?: (sessionId: string) => TurnEnd | undefined,
): AttentionSummary {
  return attentionOf(sessionsInLayout(workbench.layout), statusOf, endOf)
}

