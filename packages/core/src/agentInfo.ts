// What a running agent says about itself: the model, effort, permission mode
// and fast mode it is using now, and how full its context window is.
//
// The chips start out showing what the session was started with. An agent can
// change these itself (Claude Code's /model, /effort and Shift+Tab; Codex's
// /model and /approvals), and the chips follow it. Each source is read here:
// - Claude Code's status line input (JSON), sent by the session's status line;
// - Claude Code's screen, whose bottom line names the permission mode;
// - Codex's conversation file, whose turn_context and token_count lines carry
//   the model, effort, approval and sandbox policies and token counts.

import type { LaunchOptions } from './launch.ts'

export interface ContextUsage {
  /** Tokens the conversation takes up in the context window now. */
  used: number
  /** The size of the context window, in tokens. */
  size: number
  /** `used` as a share of `size`, 0 to 100. */
  percent: number
}

export interface AgentInfo {
  /** The model's ID, as the agent names it. */
  model?: string
  /** The model's name for people, when the agent gives one. */
  modelName?: string
  effort?: string
  /** One of the vendor's permission choices (`permissionChoices`). */
  permission?: string
  fast?: boolean
  context?: ContextUsage
}

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() && v.length <= 200 ? v.trim() : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)

function usage(used: number | undefined, size: number | undefined, percent?: number): ContextUsage | undefined {
  if (used === undefined || !size) return undefined
  const share = percent ?? (used / size) * 100
  return { used, size, percent: Math.max(0, Math.min(100, Math.round(share))) }
}

/** Reads Claude Code's status line input. Null when it is not one. */
export function parseClaudeStatusLineInfo(payload: unknown): AgentInfo | null {
  const p = obj(payload)
  if (!p) return null
  const info: AgentInfo = {}
  const model = obj(p.model)
  if (str(model?.id)) info.model = str(model?.id)
  if (str(model?.display_name)) info.modelName = str(model?.display_name)
  const effort = str(obj(p.effort)?.level)
  if (effort) info.effort = effort
  if (typeof p.fast_mode === 'boolean') info.fast = p.fast_mode
  const window = obj(p.context_window)
  const current = obj(window?.current_usage)
  if (window && current) {
    // As Claude Code counts it: what was sent in, cached or not (the reply is not in it yet).
    const used = (num(current.input_tokens) ?? 0) + (num(current.cache_creation_input_tokens) ?? 0) + (num(current.cache_read_input_tokens) ?? 0)
    const context = usage(used, num(window.context_window_size), num(window.used_percentage))
    if (context) info.context = context
  }
  return Object.keys(info).length ? info : null
}

/** Claude Code's permission modes as its bottom line names them, at the start of the line. */
const CLAUDE_MODES: readonly [RegExp, string][] = [
  [/^\s*⏵⏵ bypass permissions on\b/, 'bypassPermissions'],
  [/^\s*⏵⏵ auto mode on\b/, 'auto'],
  [/^\s*⏵⏵ accept edits on\b/, 'acceptEdits'],
  [/^\s*⏸ plan mode on\b/, 'plan'],
  [/^\s*⏸ manual mode on\b/, 'manual'],
]

/** The rule Claude Code draws above and below its input box. */
const INPUT_RULE = /^─{8,}\s*$/

/**
 * The permission mode Claude Code's screen shows, or null. Claude Code draws it as the last
 * line of its screen, under its input box (below the box come its notices, the status line,
 * then this line). Only that line counts, and only under the box: the conversation, above the
 * box, may hold the same words (a diff, a quote).
 */
export function claudePermissionOnScreen(lines: readonly string[]): string | null {
  let last = lines.length - 1
  while (last >= 0 && !lines[last]!.trim()) last--
  if (last < 1) return null
  const ruleAbove = lines.slice(Math.max(0, last - 8), last).some((l) => INPUT_RULE.test(l))
  if (!ruleAbove) return null
  for (const [pattern, mode] of CLAUDE_MODES) if (pattern.test(lines[last]!)) return mode
  return null
}

/** Claude Code's permission modes from the strictest to the loosest. */
const LOOSENESS: Readonly<Record<string, number>> = { plan: 0, manual: 1, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 }

/**
 * Whether going from one permission mode to another asks less of the user (Plan → Manual →
 * Accept edits → Auto → Bypass). What is read off the screen may only tighten a mode; a
 * looser one waits for the agent's own word (its hooks name the mode with each prompt).
 */
export function loosensPermission(from: string, to: string): boolean {
  return (LOOSENESS[to] ?? 0) > (LOOSENESS[from] ?? 0)
}

/** A permission mode as Claude Code's hooks name it, as one of its permission choices (`default` is Manual). */
export function claudePermissionFromHook(mode: string | undefined): string | undefined {
  if (!mode) return undefined
  if (mode === 'default') return 'manual'
  return mode in LOOSENESS ? mode : undefined
}

/** Codex's approval and sandbox policies, as one of its presets (`permissionChoices`). */
function codexPreset(approval: string | undefined, sandbox: string | undefined): string | undefined {
  if (sandbox === 'read-only' && approval === 'on-request') return 'read-only'
  if (sandbox === 'workspace-write' && approval === 'on-request') return 'workspace-write'
  if (sandbox === 'danger-full-access' && approval === 'never') return 'full-access'
  return undefined
}

/** Reads the latest model, effort, permissions and context usage from lines of a Codex conversation file. */
export function codexRolloutInfo(lines: readonly string[]): AgentInfo | null {
  const info: AgentInfo = {}
  let haveTurn = false
  let haveTokens = false
  for (let i = lines.length - 1; i >= 0 && !(haveTurn && haveTokens); i--) {
    const line = lines[i]!
    if (!haveTurn && line.includes('"turn_context"')) {
      const payload = obj(parse(line)?.payload)
      if (!payload) continue
      haveTurn = true
      if (str(payload.model)) info.model = str(payload.model)
      if (str(payload.effort)) info.effort = str(payload.effort)
      const preset = codexPreset(str(payload.approval_policy), str(obj(payload.sandbox_policy)?.type))
      if (preset) info.permission = preset
    } else if (!haveTokens && line.includes('"token_count"')) {
      const tokens = obj(obj(obj(parse(line)?.payload)?.info))
      if (!tokens) continue
      haveTokens = true
      const context = usage(num(obj(tokens.last_token_usage)?.total_tokens), num(tokens.model_context_window))
      if (context) info.context = context
    }
  }
  return Object.keys(info).length ? info : null
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    return obj(JSON.parse(line))
  } catch {
    return undefined
  }
}

/** Puts newer readings over older ones; a reading without a field keeps the older value. */
export function mergeAgentInfo(old: AgentInfo | undefined, next: AgentInfo): AgentInfo {
  return { ...old, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) }
}

/**
 * The launch options that keep a change the agent made itself, so the chips show it and a
 * restart starts the agent the same way; null when nothing changed. Only a change counts:
 * the first reading of each value is what the agent was started with, which may name a
 * model differently from the chips (an alias, say) without being any other.
 */
export function followAgentChange(launch: LaunchOptions | undefined, before: AgentInfo | undefined, after: AgentInfo): LaunchOptions | null {
  if (!before) return null
  const next: LaunchOptions = { ...launch }
  let changed = false
  for (const key of ['model', 'effort', 'permission', 'fast'] as const) {
    const was = before[key]
    const now = after[key]
    if (was === undefined || now === undefined || was === now) continue
    ;(next as Record<string, unknown>)[key] = now
    changed = true
  }
  return changed ? next : null
}
