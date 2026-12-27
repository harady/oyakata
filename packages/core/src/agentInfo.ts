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

import { codexWorkspaceSandbox } from './codexAppServer.ts'
import type { LaunchOptions } from './launch.ts'

export interface ContextUsage {
  /** Tokens the conversation takes up in the context window now. */
  used: number
  /** The size of the context window, in tokens. */
  size: number
  /** How full it is as the agent says, 0 to 100: of `limit` where there is one, else of `size`. */
  percent: number
  /**
   * The size Claude Code compacts within, in tokens, when that is not `size` or is not known to be:
   * its own shares are of this. What is shown is too (see `contextShown`).
   */
  limit?: number
  /** `limit` was worked out from the share the agent reports, not told. */
  limitAbout?: true
  /**
   * Counted just after a compaction: the conversation that is left, without what the agent sends
   * along with it (instructions, tools), which its next reply counts too.
   */
  compacted?: true
}

export interface AgentInfo {
  /** Select menus reported by the running ACP session. */
  acpOptions?: import('./acp.ts').AcpSelectOption[]
  /** The model's ID, as the agent names it. */
  model?: string
  /** The model's name for people, when the agent gives one. */
  modelName?: string
  /**
   * The model a choice made in the app set it to as it runs, by the name it gave in its answer.
   * Its replies name the one before until the next request; gone once they name another.
   */
  modelSet?: string
  effort?: string
  /** One of the vendor's permission choices (`permissionChoices`). */
  permission?: string
  /** What the running Codex server accepted, apart from the selection for a future turn. */
  codexActivePermission?: string
  codexNextPermission?: string | null
  /** The permission its conversation began with where none was chosen (see Session.workspaceIfTrusted); null when it is what Codex's settings say. */
  codexBeganWith?: string | null
  /** Codex: whether the commands of its workspace sandbox reach the network. */
  codexNetwork?: boolean
  /** Codex: what else its record says of its workspace sandbox, where that is more than its own folder. */
  codexSandbox?: import('./codexAppServer.ts').CodexOwnSandbox
  /**
   * A running Codex chat: the model, effort and speed tier its turns run with now, and what of them
   * the next turn takes, chosen while it ran (null: nothing waits for it).
   */
  codexTurnOptions?: { now: CodexTurnOptions; next: CodexTurnOptions | null }
  fast?: boolean
  context?: ContextUsage
  /** What the agent calls its conversation (an ACP agent names it as it goes). */
  title?: string
  /** Whether the agent takes images in a prompt, when it says so (an ACP agent does in its hello). */
  images?: boolean
  /** An ACP agent says in its hello that it takes more folders and can load a conversation again. */
  takesFolders?: boolean
  /** The other folders of its project it was started with, and those it was not given. */
  folders?: import('./projectFolders.ts').GivenFolders
}

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() && v.length <= 200 ? v.trim() : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)

function usage(used: number | undefined, size: number | undefined, percent?: number): ContextUsage | undefined {
  if (used === undefined || !size) return undefined
  const share = percent ?? (used / size) * 100
  return { used, size, percent: Math.max(0, Math.min(100, Math.round(share))) }
}

/**
 * The size a whole-number share is of, in tokens, as Claude Code's status line does not name it: the
 * share is of the size it compacts within, or of the full window when it does not compact on its own.
 * It fits a range of sizes: the full window when that is in it, else the roundest number there.
 * Undefined while the share is too low to tell (at 5% the range is a tenth either way, at 25% a fiftieth).
 */
function sizeOfShare(used: number, size: number, share: number): { tokens: number; about?: true } | undefined {
  if (share < 5) return undefined
  const least = (used / (share + 0.5)) * 100
  const most = (used / (share - 0.5)) * 100
  if (most >= size) return { tokens: size }
  for (const step of [100_000, 50_000, 10_000, 1000]) {
    const tokens = Math.round((used / share) * 100 / step) * step
    if (tokens >= least && tokens <= most) return { tokens, about: true }
  }
  return undefined
}

/**
 * A reading with the size known from the session's earlier one, where it does not tell its own: just
 * after a compaction, or while the share is low.
 */
export function withKnownLimit(context: ContextUsage, before: ContextUsage | undefined): ContextUsage {
  if (context.limit || !before?.limit || before.size !== context.size) return context
  const { limit, limitAbout } = before
  // The share it reports is of another size (another model, or a changed setting).
  if (!context.compacted && Math.abs((context.used / limit) * 100 - context.percent) > 1) return context
  return { ...context, percent: Math.min(100, Math.round((context.used / limit) * 100)), limit, ...(limitAbout ? { limitAbout } : {}) }
}

/** What to show of how full the context is: one size, and the share of that size. */
export function contextShown({ used, size, percent, limit, limitAbout }: ContextUsage): { used: number; size: number; percent: number; about?: true } {
  // The agent's own share, where the size was worked out from it: the two are never a point apart.
  if (limit && limitAbout) return { used, size: limit, percent, about: true }
  const of = limit ?? size
  return { used, size: of, percent: Math.min(100, Math.round((used / of) * 100)) }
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
    const size = num(window.context_window_size)
    const share = num(window.used_percentage)
    const context = usage(used, size, share)
    if (context && size) {
      // Told in a chat without a terminal (see claudeStreamStatusLine); a status line has the share only.
      const told = num(window.auto_compact_window)
      const limit = told ? { tokens: told, about: undefined } : share === undefined ? undefined : sizeOfShare(used, size, share)
      info.context = { ...context, ...(limit ? { limit: limit.tokens } : {}), ...(limit?.about ? { limitAbout: true } : {}), ...(window.compacted === true ? { compacted: true } : {}) }
    }
  }
  return Object.keys(info).length ? info : null
}

/**
 * A status line with a context window but no count of what is in it: before the first reply of a
 * run, and from a compaction until the next reply. The conversation's record may know (see
 * `claudeTokensSinceCompaction`). Null for any other.
 */
export function claudeStatusLineUncounted(payload: unknown): { conversationId: string; size: number } | null {
  const p = obj(payload)
  const window = obj(p?.context_window)
  const conversationId = str(p?.session_id)
  const size = num(window?.context_window_size)
  return window?.current_usage === null && conversationId && size ? { conversationId, size } : null
}

/**
 * The tokens left by a compaction nothing has replied to since, from the last lines of a Claude
 * Code conversation record. Null when a reply came after it (or the compaction does not say);
 * undefined when these lines hold neither, so earlier ones are to be read.
 */
export function claudeTokensSinceCompaction(lines: readonly string[]): number | null | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line.includes('"compact_boundary"') && !line.includes('"usage"')) continue
    const entry = parse(line)
    if (!entry || entry.isSidechain === true) continue
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') return num(obj(entry.compactMetadata)?.postTokens) ?? null
    const message = obj(entry.message)
    // A message Claude Code writes itself (a request that failed) counts nothing.
    if (entry.type === 'assistant' && obj(message?.usage) && message?.model !== '<synthetic>') return null
  }
  return undefined
}

/** The context window as a compaction left it. */
export function compactedContextUsage(used: number, size: number): ContextUsage | undefined {
  const context = usage(used, size)
  return context && { ...context, compacted: true }
}

/** Claude Code's permission modes as its bottom line names them, at the start of the line. */
const CLAUDE_MODES: readonly [RegExp, string][] = [
  [/^\s*⏵⏵ bypass permissions on\b/, 'bypassPermissions'],
  [/^\s*⏵⏵ auto mode on\b/, 'auto'],
  [/^\s*⏵⏵ accept edits on\b/, 'acceptEdits'],
  [/^\s*⏸ plan mode on\b/, 'plan'],
  [/^\s*⏸ manual mode on\b/, 'manual'],
  // Versions that name no mode in their default (Manual) draw only this hint there.
  [/^\s*\? for shortcuts\b/, 'manual'],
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
 * A permission mode as Claude Code names it (its hooks, its stream mode), as one of its permission
 * choices (`default` is Manual).
 */
export function claudePermissionFromHook(mode: string | undefined): string | undefined {
  if (!mode) return undefined
  if (mode === 'default') return 'manual'
  return mode in LOOSENESS ? mode : undefined
}

/** Codex's approval and sandbox policies, as one of its presets (`permissionChoices`). */
export function codexPreset(approval: unknown, sandbox: unknown): string | undefined {
  if ((sandbox === 'read-only' || sandbox === 'readOnly') && approval === 'on-request') return 'read-only'
  if ((sandbox === 'workspace-write' || sandbox === 'workspaceWrite') && approval === 'on-request') return 'workspace-write'
  if ((sandbox === 'danger-full-access' || sandbox === 'dangerFullAccess') && approval === 'never') return 'full-access'
  return undefined
}

/**
 * The preset a thread or a turn runs in, of what Codex says of it. One whose workspace requests Codex
 * reviews itself is none of them: a preset that asks, asks the person.
 */
export function codexThreadPreset(approval: unknown, sandbox: unknown, reviewer: unknown): string | undefined {
  const preset = codexPreset(approval, sandbox)
  return preset === 'workspace-write' && (reviewer === 'auto_review' || reviewer === 'guardian_subagent') ? undefined : preset
}

/** Whether a sandbox as Codex reports it lets the commands in it reach the network; undefined when it says nothing of one. */
export function codexNetwork(sandbox: unknown): boolean | undefined {
  const s = obj(sandbox)
  if (!s || !str(s.type)) return undefined
  return (s.type === 'workspaceWrite' || s.type === 'workspace-write') && (s.networkAccess === true || s.network_access === true)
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
      const preset = codexThreadPreset(str(payload.approval_policy), str(obj(payload.sandbox_policy)?.type), payload.approvals_reviewer)
      const network = codexNetwork(payload.sandbox_policy)
      if (network !== undefined) info.codexNetwork = network
      const sandbox = codexWorkspaceSandbox(payload.sandbox_policy)
      if (sandbox.writableRoots.length || sandbox.on.excludeTmpdirEnvVar || sandbox.on.excludeSlashTmp) info.codexSandbox = sandbox
      // One Codex reviews itself is none of them, and is said so: saying nothing would leave an
      // earlier preset standing, and a switch away from it unfollowed.
      if (preset) info.permission = preset
      else if (codexPreset(str(payload.approval_policy), str(obj(payload.sandbox_policy)?.type))) info.permission = 'custom'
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
  const merged: AgentInfo = { ...old, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) }
  if (next.modelSet === undefined && merged.model !== old?.model) delete merged.modelSet
  return merged
}

/**
 * The launch options that keep a change the agent made itself, so the chips show it and a
 * restart starts the agent the same way; null when nothing changed. Only a change counts:
 * the first reading of each value is what the agent was started with, which may name a
 * model differently from the chips (an alias, say) without being any other.
 * A permission mode the options already name is left as they name it: with none chosen (the
 * agent's default, `ownPermission`), the agent saying its own default mode keeps none, so the
 * chip still says Default and the next start still leaves the mode to the agent's settings.
 * So is a model chosen in the app: the agent naming the one it was set to (`modelSet`) keeps the
 * alias, or the default, that was chosen.
 */
export function followAgentChange(launch: LaunchOptions | undefined, before: AgentInfo | undefined, after: AgentInfo, ownPermission?: string): LaunchOptions | null {
  if (!before) return null
  const next: LaunchOptions = { ...launch }
  let changed = false
  for (const key of ['model', 'effort', 'permission', 'fast'] as const) {
    const was = before[key]
    let now = after[key]
    if (was === undefined || now === undefined || was === now) continue
    if (key === 'model' && now === before.modelSet) continue
    // Codex reviewing a workspace itself is no mode to start with: a start keeps to the one that
    // asks, never to a looser one chosen before.
    if (key === 'permission' && now === 'custom') now = 'workspace-write'
    if (key === 'permission' && (launch?.permission ?? ownPermission) === now) continue
    ;(next as Record<string, unknown>)[key] = now
    changed = true
  }
  return changed ? next : null
}

/** What a Codex turn runs with (see AgentInfo.codexTurnOptions); unset parts are Codex's own. */
export interface CodexTurnOptions {
  model?: string
  effort?: string
  /** An empty one: standard speed. */
  speed?: string
}
