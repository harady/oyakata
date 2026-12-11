// A goal an agent keeps working toward across turns (`/goal`), as the chat shows it in one row
// above the message box: what it is, how it stands, and what can be done with it.
//
// Claude Code records its goal in the conversation (see goalMark in chat.ts): set, checked after
// each turn, met (which clears it) or cleared. It has nothing to pause a goal: /goal clear stops it.
//
// Codex keeps its goal beside the conversation: its app-server tells the app of it (thread/goal/*)
// and takes changes to it, pausing and resuming among them. A goal met stays, complete, until it is
// cleared or replaced.

import { GOAL_LIMIT, type ChatItem } from './chat.ts'

export type GoalStatus = 'active' | 'paused' | 'blocked' | 'limited' | 'complete'

/** How a goal stands, at the head of its row. */
export const GOAL_STATUS_LABEL: Readonly<Record<GoalStatus, string>> = {
  active: 'Pursuing goal',
  paused: 'Goal paused',
  blocked: 'Goal blocked',
  limited: 'Goal limited',
  complete: 'Goal met',
}

export interface AgentGoal {
  objective: string
  status: GoalStatus
  /** What its last check said (Claude Code checks it after each turn). */
  lastCheck?: string
  /** How many times it was checked and not met yet (Claude Code). */
  checks?: number
  /** Seconds spent working toward it (Codex). */
  seconds?: number
}

/**
 * The goal a Claude Code conversation works toward now, from what it recorded: none once met or
 * cleared, or once the conversation was cleared (/clear). A check names the goal too, for a
 * conversation shown from after where the goal was set.
 */
export function claudeGoal(items: readonly ChatItem[]): AgentGoal | null {
  let checks = 0
  let lastCheck: string | undefined
  let checked: string | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item?.kind !== 'notice') continue
    if (item.cleared) break
    const mark = item.goal
    if (!mark) continue
    if (mark.state === 'met' || mark.state === 'cleared') break
    if (mark.state === 'not-met') {
      checks++
      lastCheck ??= mark.reason
      checked ??= mark.objective
      continue
    }
    return goal(mark.objective, checks, lastCheck)
  }
  return checked ? goal(checked, checks, lastCheck) : null
}

function goal(objective: string, checks: number, lastCheck: string | undefined): AgentGoal {
  return { objective, status: 'active', ...(checks ? { checks } : {}), ...(lastCheck ? { lastCheck } : {}) }
}

const CODEX_STATUS: Readonly<Record<string, GoalStatus>> = {
  active: 'active',
  paused: 'paused',
  blocked: 'blocked',
  usageLimited: 'limited',
  budgetLimited: 'limited',
  complete: 'complete',
}

/** Codex's goal as its app-server gives it (a ThreadGoal); null when it is not one. */
export function codexGoal(value: unknown): AgentGoal | null {
  if (!value || typeof value !== 'object') return null
  const g = value as Record<string, unknown>
  const objective = typeof g.objective === 'string' ? g.objective.trim() : ''
  const status = typeof g.status === 'string' ? CODEX_STATUS[g.status] : undefined
  if (!objective || !status) return null
  const time = g.timeUsedSeconds
  const seconds = typeof time === 'number' && Number.isFinite(time) && time >= 1 ? Math.round(time) : 0
  return { objective: objective.slice(0, GOAL_LIMIT), status, ...(seconds ? { seconds } : {}) }
}

/**
 * A change to Codex's goal, asked from its row or typed as /goal: `set` a new one, `edit` its
 * words (keeping how it stands), pause it, resume it or clear it.
 */
export type CodexGoalChange =
  | { kind: 'set'; objective: string }
  | { kind: 'edit'; objective: string }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'clear' }

/** A change as the page asked it, checked; null when it is not one. */
export function cleanCodexGoalChange(value: unknown): CodexGoalChange | null {
  if (!value || typeof value !== 'object') return null
  const { kind, objective } = value as Record<string, unknown>
  if (kind === 'pause' || kind === 'resume' || kind === 'clear') return { kind }
  if ((kind === 'set' || kind === 'edit') && typeof objective === 'string' && objective.trim()) {
    return { kind, objective: objective.trim().slice(0, GOAL_LIMIT) }
  }
  return null
}

/**
 * What `/goal …` typed in a Codex chat asks, as Codex's own command takes it: a new goal, or
 * `clear`, `pause`, `resume`. `edit` and nothing after it open the goal's row to change its words.
 * Null for any other message.
 */
export function codexGoalCommand(text: string, attachmentCount: number): CodexGoalChange | { kind: 'open' } | null {
  if (attachmentCount) return null
  const m = /^\/goal(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!m) return null
  const words = (m[1] ?? '').trim()
  if (!words || words === 'edit') return { kind: 'open' }
  if (words === 'clear' || words === 'pause' || words === 'resume') return { kind: words }
  return { kind: 'set', objective: words.slice(0, GOAL_LIMIT) }
}

/** A short time worked toward a goal: `45s`, `12m`, `1h 30m`. */
export function goalTime(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const rest = minutes % 60
  return rest ? `${Math.floor(minutes / 60)}h ${rest}m` : `${Math.floor(minutes / 60)}h`
}
