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

/** Claude Code's permission modes as its bottom line names them, newest wording first. */
const CLAUDE_MODES: readonly [RegExp, string][] = [
  [/⏵⏵ bypass permissions on\b/, 'bypassPermissions'],
  [/⏵⏵ auto mode on\b/, 'auto'],
  [/⏵⏵ accept edits on\b/, 'acceptEdits'],
  [/⏸ plan mode on\b/, 'plan'],
  [/⏸ manual mode on\b/, 'manual'],
]

/**
 * The permission mode Claude Code's screen shows, read from its last lines (where its
 * input box and the line under it are), or null when they do not name one.
 */
export function claudePermissionOnScreen(lines: readonly string[]): string | null {
  for (const line of lines.slice(-8).reverse()) {
    for (const [pattern, mode] of CLAUDE_MODES) if (pattern.test(line)) return mode
  }
  return null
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
