// Session status: what a session is doing right now, as shown in the UI.
//
// The process layer only knows "started" and "exited". Vendors that report
// more (Claude Code through its hooks) refine that into "working",
// "needs approval" and "done, waiting for you". Vendors without such a
// channel stay at "running".

import type { AppState, GridLayout, Workbench } from './index.ts'

export type SessionStatus =
  | 'not-started'
  /** The process is alive, but the agent has not reported anything (yet). */
  | 'running'
  | 'working'
  /** The agent is blocked on a permission prompt or a question. */
  | 'needs-approval'
  /** The agent finished its turn and is waiting for the next prompt. */
  | 'waiting'
  | 'exited'

export const STATUS_LABEL: Record<SessionStatus, string> = {
  'not-started': 'Not started',
  running: 'Running',
  working: 'Working',
  'needs-approval': 'Needs approval',
  waiting: 'Done, waiting for you',
  exited: 'Exited',
}

/** Short labels for tight places such as pane headers. */
export const STATUS_SHORT_LABEL: Record<SessionStatus, string> = {
  ...STATUS_LABEL,
  waiting: 'Waiting for you',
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

/**
 * A hook event reported by an agent. `name` is the vendor's event name; for
 * Claude Code these are its hook event names (`Stop`, `Notification`, ...).
 */
export interface AgentHookEvent {
  name: string
  /** Claude Code `Notification` events carry a type such as `permission_prompt`. */
  notificationType?: string
  /** Claude Code `SessionEnd` events carry a reason such as `clear` or `exit`. */
  reason?: string
}

/** Pure transition function. Unknown events leave the status unchanged. */
export function nextStatus(prev: SessionStatus, event: StatusEvent): SessionStatus {
  if (event.kind === 'spawned') return 'running'
  if (event.kind === 'exited') return 'exited'
  if (prev === 'exited' || prev === 'not-started') return prev
  if (event.kind === 'user-interrupt') {
    return prev === 'needs-approval' || prev === 'working' ? 'waiting' : prev
  }
  const { name, notificationType, reason } = event.hook
  switch (name) {
    case 'UserPromptSubmit':
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'SubagentStart':
    case 'PreCompact':
      return 'working'
    case 'PermissionRequest':
      return 'needs-approval'
    case 'Notification':
      if (notificationType === 'permission_prompt' || notificationType === 'elicitation_dialog') {
        return 'needs-approval'
      }
      // `idle_prompt` fires after the agent has been waiting for a while.
      if (notificationType === 'idle_prompt') return prev === 'needs-approval' ? prev : 'waiting'
      return prev
    case 'Stop':
    case 'StopFailure':
      return 'waiting'
    case 'SessionEnd':
      // `/clear` ends one conversation and starts the next in the same process.
      return reason === 'clear' ? 'waiting' : 'exited'
    default:
      return prev
  }
}

/** Statuses that ask the user to do something. */
export function needsAttention(status: SessionStatus): boolean {
  return status === 'needs-approval' || status === 'waiting'
}

export interface AttentionSummary {
  needsApproval: number
  waiting: number
}

function sessionsIn(layout: GridLayout): string[] {
  return [...new Set(layout.panes.filter((p): p is string => p !== null))]
}

/** Counts the sessions shown in a workbench that need the user. */
export function workbenchAttention(
  workbench: Workbench,
  statusOf: (sessionId: string) => SessionStatus,
): AttentionSummary {
  const summary: AttentionSummary = { needsApproval: 0, waiting: 0 }
  for (const id of sessionsIn(workbench.layout)) {
    const s = statusOf(id)
    if (s === 'needs-approval') summary.needsApproval++
    else if (s === 'waiting') summary.waiting++
  }
  return summary
}

/** Words for a workbench chip badge, or null when nothing needs the user. */
export function attentionLabel(summary: AttentionSummary): string | null {
  const parts: string[] = []
  if (summary.needsApproval) parts.push(`${summary.needsApproval} need${summary.needsApproval === 1 ? 's' : ''} approval`)
  if (summary.waiting) parts.push(`${summary.waiting} waiting`)
  return parts.length ? parts.join(', ') : null
}

/** Attention summary for every workbench, keyed by workbench ID. */
export function attentionByWorkbench(
  state: AppState,
  statusOf: (sessionId: string) => SessionStatus,
): Record<string, AttentionSummary> {
  return Object.fromEntries(state.workbenches.map((w) => [w.id, workbenchAttention(w, statusOf)]))
}
