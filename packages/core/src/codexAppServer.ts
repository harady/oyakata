// Codex driven through `codex app-server`, the JSON-RPC interface OpenAI offers for building Codex
// into other products: a chat with no terminal.
//
// As for Claude Code's stream mode (claudeStream.ts), the chat keeps reading the conversation file
// Codex writes (`~/.codex/sessions/…/rollout-…-<id>.jsonl`, codexChat.ts), which app-server writes
// as the CLI does (checked with codex-cli 0.172.0). What the protocol adds is read here: the reply
// as it is written, the start and end of a turn (the session's status), what Codex asks the user
// (a command, a file change or additional access to allow, a question), the context used and the plan's limits.
//
// Messages are JSON-RPC, one per line, without the "jsonrpc" field: requests carry an `id` and a
// `method`, their answers the same `id` and a `result` or an `error`; notifications only a
// `method`. Codex asks the app too: an approval is a request from the server, answered by `id`.
//
// The format is Codex's own and changes between versions, so everything here is defensive: a line
// that cannot be understood is skipped, never fatal.

import { codexUnreached } from './unreached.ts'
import type { AskQuestion, AskSelection } from './agentPrompts.ts'
import { suggestionLabel, type ApprovalAnswer, type ApprovalRequest, type PermissionSuggestion, type TurnPermissions } from './approval.ts'
import { mcpAnswerResult, mcpAsk, type McpAsk } from './mcpAsk.ts'
import type { AgentHookEvent } from './status.ts'
import type { CommandItem } from './composerPicker.ts'
import type { LaunchOptions } from './launch.ts'
import type { AgentInfo, CodexTurnOptions } from './agentInfo.ts'
import { codexToolSummary } from './codexChat.ts'
import { wrappedCommand } from './codexWrappedCommand.ts'
import { codexOwnConfig, type CodexChosenPermission } from './codexFolderSettings.ts'
import { DETAIL_LIMIT, type CodexEditPreviews } from './codexEditPreview.ts'
export { CodexEditPreviews } from './codexEditPreview.ts'
import { codexYesIsPlain, plainMark } from './plainYes.ts'
import { isRecord, num, recordOfLine, str } from './records.ts'
import { cleanStartingPoint } from './worktrees.ts'

export type CodexReviewScope = null | string | { type: 'commit'; sha: string } | { type: 'custom'; instructions: string }
export const REVIEW_INSTRUCTIONS_MAX = 16_000

/** A review takes exactly one target. A commit is the full object ID from the history picker. */
export function codexReviewTarget(scope: unknown) {
  if (scope === null) return { type: 'uncommittedChanges' } as const
  if (typeof scope === 'string') {
    const branch = cleanStartingPoint(scope)
    return branch ? { type: 'baseBranch', branch } as const : null
  }
  if (!isRecord(scope) || Object.keys(scope).length !== 2) return null
  if (scope.type === 'commit' && typeof scope.sha === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(scope.sha)) {
    return { type: 'commit', sha: scope.sha } as const
  }
  if (scope.type === 'custom' && typeof scope.instructions === 'string') {
    const instructions = scope.instructions.trim()
    if (instructions && instructions.length <= REVIEW_INSTRUCTIONS_MAX && !instructions.includes('\0')) return { type: 'custom', instructions } as const
  }
  return null
}

type RpcId = number | string

/** Codex's compact command takes no arguments or attachments. */
export function isCodexCompactCommand(text: string, attachmentCount: number): boolean {
  return attachmentCount === 0 && text.trim() === '/compact'
}

/** /new leaves the conversation for another in the same session. Its terminal does that itself; the server knows no commands. */
export function isCodexNewCommand(text: string, attachmentCount: number): boolean {
  return attachmentCount === 0 && text.trim() === '/new'
}

/** /init is a request to the agent, which Codex's terminal writes out. */
export function isCodexInitCommand(text: string, attachmentCount: number): boolean {
  return attachmentCount === 0 && text.trim() === '/init'
}

export const CODEX_INIT_REQUEST =
  'Write an AGENTS.md for this folder: a short guide for coding agents that work in it. If there is one already, leave it as it is and tell me so. ' +
  'Otherwise look through the files first, then cover how they are laid out, the commands to build, test and run them, the coding style, how tests are written, ' +
  'and how commits and pull requests are written. Use headings, keep it under 400 words, and write only what holds here.'

/** Bare /plan toggles the mode. A request after it only turns planning on. */
export function isCodexPlanCommand(text: string, attachmentCount: number): boolean {
  return attachmentCount === 0 && text.trim() === '/plan'
}

export function planRequest(text: string): string | undefined {
  const command = text.trim()
  if (!/^\/plan\s/.test(command)) return undefined
  return command.slice(5).trimStart()
}

/** What one line from `codex app-server` says, as far as the app needs. */
export type CodexServerEvent =
  | { kind: 'response'; id: RpcId; result?: unknown; error?: string }
  | { kind: 'request-resolved'; rpcId: RpcId }
  /** `subagent`: the turn of an agent this conversation started, not of the conversation itself. */
  | { kind: 'turn-start'; threadId: string; turnId: string; subagent?: true }
  | { kind: 'line-too-large' }
  | { kind: 'turn-diff'; threadId: string; turnId: string; diff: string | null }
  /** `usageLimit`: the plan's usage limit stopped it. */
  | { kind: 'turn-end'; threadId: string; turnId: string; status: 'completed' | 'interrupted' | 'failed'; error?: string; signInFailed?: true; usageLimit?: true; unreached?: true; subagent?: true }
  | { kind: 'text-delta'; threadId?: string; itemId: string; text: string }
  /** Any item began, in any conversation: one after a command shows the command left running (see codexTasks.ts). */
  | { kind: 'item-start'; threadId: string; itemId: string }
  /** A reply began (`at`: when, by the clock of the machine Codex runs on), and was written to its end. One cut short has no end. */
  | { kind: 'reply-start'; threadId: string; itemId: string; at: number }
  | { kind: 'reply-end'; threadId: string; itemId: string }
  /** Codex took a message of the person's: one given into a turn cuts the reply being written short. */
  | { kind: 'message-taken'; threadId: string; turnId?: string }
  /**
   * A command Codex runs. `canRunOn`: one that may go on running once Codex stops waiting for it
   * (started through its unified exec, with a process to stop).
   */
  | { kind: 'command'; ended: boolean; threadId: string; itemId: string; processId?: string; canRunOn: boolean; command: string; status: string; exitCode?: number; output?: string }
  | { kind: 'command-output'; threadId: string; itemId: string; text: string }
  /** An agent this conversation started (`agentThreadId`, its own conversation) began, or ended. */
  | { kind: 'subagent'; threadId: string; agentThreadId: string; name: string; activity: 'started' | 'completed' | 'interrupted' }
  /** A whole message an agent wrote, in any conversation. */
  | { kind: 'agent-message'; threadId: string; text: string }
  /** A command or a file change to allow. */
  | { kind: 'approval'; rpcId: RpcId; threadId?: string; method: string; itemId: string; toolName: 'Shell' | 'Edit'; summary: string; detail: string; reason?: string; appWords?: ApprovalRequest['appWords']; file?: string; diffFrom?: number; diffUnavailable?: true; moreFiles?: number; grantRoot?: string; choices?: CommandChoice[]; connection?: { host: string; address: string; command?: string }; cwd?: string; /** See plainYes.ts. */ plain: ReturnType<typeof plainMark> }
  | { kind: 'permissions'; rpcId: RpcId; threadId: string; turnId: string; reason: string; permissions: CodexPermissionGrant; preview: TurnPermissions }
  /** A tool of an MCP server to allow. `forSession`: Codex takes a yes for the rest of the session too. */
  | { kind: 'mcp-approval'; rpcId: RpcId; threadId?: string; server: string; tool: string; detail: string; forSession: boolean }
  /** An MCP server asks the person for values, or to open a page (see mcpAsk.ts). */
  | { kind: 'mcp-ask'; rpcId: RpcId; threadId?: string; ask: McpAsk }
  /** An MCP server asks for something the chat has no card for, or whether a tool may run (`permission`) in a way that cannot be read: let go of, never answered for the person. */
  | { kind: 'mcp-unanswered'; rpcId: RpcId; server: string; permission: boolean }
  /** Questions to answer (request_user_input). */
  | { kind: 'question'; rpcId: RpcId; threadId?: string; itemId: string; questions: CodexQuestion[] }
  /** Anything else Codex asks that the app does not answer: declined, so Codex never waits. */
  | { kind: 'unsupported-request'; rpcId: RpcId; method: string }
  /** It began or finished compacting the conversation. */
  | { kind: 'compacting'; threadId?: string; on: boolean }
  /** It began or finished resting for a while in its turn (its sleep tool, offered in persistent mode). */
  | { kind: 'resting'; threadId: string; on: boolean; durationMs?: number }
  | { kind: 'context'; usedTokens: number; contextWindow?: number }
  /** Windows: the set-up of its sandbox that was asked for ended. */
  | { kind: 'sandbox-setup'; ok: boolean; error?: string }
  | { kind: 'rate-limits'; rateLimits: unknown }
  | { kind: 'error'; message: string }
  | { kind: 'warning'; threadId?: string; message: string; configPath?: string }
  /** An administrator's requirements do not allow the permission it was told to run in: it runs in one they do. */
  | { kind: 'permission-refused' }
  | { kind: 'mcp-call'; threadId: string; turnId: string; itemId: string; ended: boolean }
  | { kind: 'mcp-progress'; threadId: string; turnId: string; itemId: string; message: string }
  /** A request failed (the network, the service) and Codex tries again: which try, and how many at most when it says. */
  | { kind: 'retrying'; threadId?: string; attempt: number; max?: number }
  /** The conversation's goal changed (`goal`, a ThreadGoal as Codex gives it) or was cleared (null). */
  | { kind: 'goal'; threadId: string; goal: unknown }
  /** Its skills may have changed on disk: the list is asked for again (see codexSkillItems). */
  | { kind: 'skills-changed' }

export interface CodexQuestion {
  id: string
  header: string
  question: string
  options: { label: string; description?: string }[]
  /** An answer of the user's own words is taken. */
  isOther: boolean
}

/** A single plain line for a notice or a tool row, even for a verbose server. */
function shortLine(value: unknown): string {
  const text = str(value)?.replace(/\s+/g, ' ').trim() ?? ''
  return text.length > 512 ? text.slice(0, 511).replace(/[\uD800-\uDBFF]$/, '') + '…' : text
}

const MAX_LINE = 4_000_000
/** A marker from the bounded JSON-line reader, never a line from the JSON-RPC stream. */
export const CODEX_OVERLONG_LINE = '\u0000codex-overlong-line'
// Keep at most one small snapshot of the turn, even when a large rewrite is reported.
const MAX_TURN_DIFF = 512 * 1024
const rpcId = (v: unknown): RpcId | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.length <= 200 ? v : undefined)

const APPROVALS = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'execCommandApproval', 'applyPatchApproval'])
const PERMISSIONS_APPROVAL = 'item/permissions/requestApproval'
const MCP_ASKS = 'mcpServer/elicitation/request'

/**
 * Whether signing in is what a failed turn needs. A Codex nobody signed in to does not say
 * `unauthorized`: its service refuses the request, and only the HTTP status says why. Another
 * provider's 401 is about that provider's own key, which signing in to Codex does not change.
 */
function needsSignIn(error: Record<string, unknown>): boolean {
  const info = error.codexErrorInfo
  if (info === 'unauthorized') return true
  const refused = isRecord(info) && Object.values(info).some((why) => isRecord(why) && why.httpStatusCode === 401)
  return refused && /\burl: (?:https|wss):\/\/(?:api\.openai\.com|chatgpt\.com)\//.test(str(error.message) ?? '')
}

/** Reads one line from `codex app-server`. Lines the app has no use for give nothing. */
export function parseCodexServerLine(line: string, edits?: CodexEditPreviews): CodexServerEvent[] {
  if (!line) return []
  if (line === CODEX_OVERLONG_LINE || line.length > MAX_LINE) {
    edits?.clear()
    return [{ kind: 'line-too-large' }]
  }
  const o = recordOfLine(line)
  if (!o) return []
  const method = str(o.method)
  const id = rpcId(o.id)
  if (!method) {
    if (id === undefined) return []
    const error = isRecord(o.error) ? (str(o.error.message) ?? 'Failed') : undefined
    return [error ? { kind: 'response', id, error } : { kind: 'response', id, result: o.result }]
  }
  const p = isRecord(o.params) ? o.params : {}
  // A request from the server: it waits for the app's answer.
  if (id !== undefined) {
    if (APPROVALS.has(method)) return approval(id, method, p, edits)
    if (method === PERMISSIONS_APPROVAL) {
      const request = permissionsApproval(id, p)
      if (request) return [request]
    }
    if (method === MCP_ASKS) return [mcpAsked(id, p)]
    if (method === 'item/tool/requestUserInput') {
      const questions = codexQuestions(p.questions)
      if (questions.length) return [{ kind: 'question', rpcId: id, threadId: str(p.threadId), itemId: str(p.itemId) ?? '', questions }]
    }
    return [{ kind: 'unsupported-request', rpcId: id, method }]
  }
  // An inline review can start with its own marker. Other item notifications
  // continue through the regular handlers.
  if (method === 'item/started' && isRecord(p.item) && p.item.type === 'enteredReviewMode') {
    const threadId = str(p.threadId)
    const turnId = str(p.turnId)
    return threadId && turnId ? [{ kind: 'turn-start', threadId, turnId }] : []
  }
  switch (method) {
    case 'serverRequest/resolved': {
      const resolved = rpcId(p.requestId)
      return resolved === undefined ? [] : [{ kind: 'request-resolved', rpcId: resolved }]
    }
    case 'turn/started': {
      const turnId = isRecord(p.turn) ? str(p.turn.id) : undefined
      const threadId = str(p.threadId)
      return turnId && threadId ? [{ kind: 'turn-start', threadId, turnId, ...(subagentTurn(p.turn, turnId) ? { subagent: true as const } : {}) }] : []
    }
    case 'turn/diff/updated': {
      const threadId = str(p.threadId)
      const turnId = str(p.turnId)
      const diff = str(p.diff)
      if (!threadId || !turnId || diff === undefined) return []
      return [{ kind: 'turn-diff', threadId, turnId, diff: diff.length <= MAX_TURN_DIFF ? diff : null }]
    }
    case 'turn/completed': {
      edits?.read(method, p)
      const turn = isRecord(p.turn) ? p.turn : null
      const turnId = turn ? str(turn.id) : undefined
      const threadId = str(p.threadId)
      const status = turn ? str(turn.status) : undefined
      if (!turnId || !threadId || (status !== 'completed' && status !== 'interrupted' && status !== 'failed')) return []
      const error = turn && isRecord(turn.error) ? str(turn.error.message) : undefined
      const signInFailed = turn && isRecord(turn.error) && needsSignIn(turn.error)
      const usageLimit = turn && isRecord(turn.error) && turn.error.codexErrorInfo === 'usageLimitExceeded'
      return [{
        kind: 'turn-end', threadId, turnId, status,
        ...(error ? { error } : {}),
        ...(signInFailed ? { signInFailed: true as const } : {}),
        ...(usageLimit ? { usageLimit: true as const } : {}),
        ...(!signInFailed && !usageLimit && turn && isRecord(turn.error) && codexUnreached(turn.error.codexErrorInfo) ? { unreached: true as const } : {}),
        ...(subagentTurn(turn, turnId) ? { subagent: true as const } : {}),
      }]
    }
    case 'item/started':
    case 'item/completed':
      edits?.read(method, p)
      return itemEvents(method === 'item/completed', p)
    case 'item/fileChange/patchUpdated':
      edits?.read(method, p)
      return []
    case 'item/commandExecution/outputDelta': {
      const threadId = str(p.threadId)
      const itemId = str(p.itemId)
      const text = str(p.delta)
      return threadId && itemId && text ? [{ kind: 'command-output', threadId, itemId, text: text.slice(-TASK_TEXT) }] : []
    }
    case 'item/mcpToolCall/progress': {
      const threadId = str(p.threadId)
      const turnId = str(p.turnId)
      const itemId = str(p.itemId)
      const message = shortLine(p.message)
      return threadId && turnId && itemId && message ? [{ kind: 'mcp-progress', threadId, turnId, itemId, message }] : []
    }
    case 'item/plan/delta':
    case 'item/agentMessage/delta': {
      const itemId = str(p.itemId)
      const text = str(p.delta)
      const threadId = str(p.threadId)
      return itemId && text ? [{ kind: 'text-delta', ...(threadId ? { threadId } : {}), itemId, text }] : []
    }
    case 'thread/tokenUsage/updated': {
      const usage = isRecord(p.tokenUsage) ? p.tokenUsage : null
      const last = usage && isRecord(usage.last) ? usage.last : null
      const used = last ? num(last.inputTokens) : undefined
      if (used === undefined) return []
      const window = usage ? num(usage.modelContextWindow) : undefined
      return [window ? { kind: 'context', usedTokens: used, contextWindow: window } : { kind: 'context', usedTokens: used }]
    }
    case 'account/rateLimits/updated':
      return isRecord(p.rateLimits) ? [{ kind: 'rate-limits', rateLimits: p.rateLimits }] : []
    case 'skills/changed':
      return [{ kind: 'skills-changed' }]
    case 'windowsSandbox/setupCompleted': {
      const error = str(p.error)
      return [{ kind: 'sandbox-setup', ok: p.success === true, ...(error ? { error } : {}) }]
    }
    case 'thread/goal/updated':
    case 'thread/goal/cleared': {
      const threadId = str(p.threadId)
      const goal = method === 'thread/goal/updated' ? (isRecord(p.goal) ? p.goal : undefined) : null
      return threadId && goal !== undefined ? [{ kind: 'goal', threadId, goal }] : []
    }
    case 'configWarning':
    case 'warning': {
      // As codex-cli 0.180.0 says it, once for each of the settings a permission is made of.
      if (/^Configured value for `(?:approval_policy|permission_profile|sandbox_mode)` is disallowed by requirements/.test(str(p.summary) ?? str(p.message) ?? '')) return [{ kind: 'permission-refused' }]
      const message = (str(method === 'configWarning' ? p.summary : p.message) ?? '').replace(/\s+/g, ' ').trim()
      const threadId = str(p.threadId)
      const configPath = method === 'configWarning' && p.threadId == null ? str(p.path) : undefined
      if (!message || (!threadId && method !== 'configWarning')) return []
      return [{ kind: 'warning', message, ...(threadId ? { threadId } : configPath ? { configPath } : {}) }]
    }
    case 'error': {
      const message = isRecord(p.error) ? str(p.error.message) : undefined
      if (p.willRetry === true) {
        // Said as "Reconnecting... 2/5".
        const tries = message?.match(/(\d{1,3})\s*\/\s*(\d{1,3})/)
        const attempt = tries ? Number(tries[1]) : 1
        const max = tries && Number(tries[2]) >= attempt ? Number(tries[2]) : undefined
        const threadId = str(p.threadId)
        return [{ kind: 'retrying', ...(threadId ? { threadId } : {}), attempt, ...(max !== undefined ? { max } : {}) }]
      }
      return message ? [{ kind: 'error', message }] : []
    }
    default:
      return []
  }
}

/**
 * For a turn its usage limit ended: which of Codex's limits is used up, and when it resets (ms).
 * Codex says its limits (`rateLimits` of `account/rateLimits/updated`) just before such a turn
 * ends. The window used up is the one at 100%; of two, the later to reset, as both must. When
 * none is, the time its message gives ("... try again at 3:45 PM.", in this computer's time) is
 * taken. `window` is named as for Claude (`five_hour`, `seven_day`), and left out for another length.
 */
export function codexLimitReset(rateLimits: unknown, message: string | undefined, now: number): { window?: string; resetsAt?: number } {
  let used: { window?: string; resetsAt: number } | undefined
  for (const w of isRecord(rateLimits) ? [rateLimits.primary, rateLimits.secondary] : []) {
    if (!isRecord(w) || (num(w.usedPercent) ?? 0) < 100) continue
    const at = num(w.resetsAt)
    if (at === undefined || (used && used.resetsAt >= at * 1000)) continue
    const minutes = num(w.windowDurationMins)
    used = { resetsAt: at * 1000, ...(minutes === 300 ? { window: 'five_hour' } : minutes === 10080 ? { window: 'seven_day' } : {}) }
  }
  if (used) return used
  const resetsAt = message ? retryTime(message, now) : undefined
  return resetsAt === undefined ? {} : { resetsAt }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "try again at 3:45 PM." for today, "try again at Dec 13th, 2026 3:45 PM." for another day. */
const RETRY_AT = /try again at (?:([A-Z][a-z]{2}) (\d{1,2})(?:st|nd|rd|th), (\d{4}) )?(\d{1,2}):(\d{2}) ([AP]M)\./

function retryTime(message: string, now: number): number | undefined {
  const m = RETRY_AT.exec(message)
  if (!m) return undefined
  const at = new Date(now)
  if (m[1]) {
    const month = MONTHS.indexOf(m[1])
    if (month < 0) return undefined
    at.setFullYear(Number(m[3]), month, Number(m[2]))
  }
  at.setHours((Number(m[4]) % 12) + (m[6] === 'PM' ? 12 : 0), Number(m[5]), 0, 0)
  // Said to the minute: the end of that minute, when the limit is surely lifted.
  return at.getTime() + 60_000
}

/** The most of a command's output or an agent's message kept for its task (see codexTasks.ts). */
const TASK_TEXT = 16_384

/** A turn an agent started by the conversation runs: it names the turn of the conversation it came from. */
function subagentTurn(turn: unknown, turnId: string): boolean {
  const root = isRecord(turn) ? str(turn.rootTurnId) : undefined
  return !!root && root !== turnId
}

/** An item began or ended: compaction, commands, agents started and what agents wrote. */
function itemEvents(ended: boolean, p: Record<string, unknown>): CodexServerEvent[] {
  const item = isRecord(p.item) ? p.item : null
  const type = item ? str(item.type) : undefined
  if (!item || !type) return []
  const threadId = str(p.threadId)
  if (type === 'contextCompaction') return [{ kind: 'compacting', ...(threadId ? { threadId } : {}), on: !ended }]
  const itemId = str(item.id)
  if (!threadId || !itemId) return []
  const events: CodexServerEvent[] = ended ? [] : [{ kind: 'item-start', threadId, itemId }]
  if (type === 'commandExecution') {
    const processId = str(item.processId)
    // What it runs as the agent wrote it, without the shell Codex wraps it in.
    const actions = Array.isArray(item.commandActions) ? item.commandActions.flatMap((a) => isRecord(a) && typeof a.command === 'string' ? [a.command] : []) : []
    const command = (actions.length ? actions.join('; ') : str(item.command) ?? '').slice(0, 512)
    const exitCode = num(item.exitCode)
    const output = str(item.aggregatedOutput)
    events.push({
      kind: 'command', ended, threadId, itemId,
      ...(processId ? { processId } : {}),
      canRunOn: !!processId && item.source === 'unifiedExecStartup',
      command,
      status: str(item.status) ?? '',
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(output ? { output: output.slice(-TASK_TEXT) } : {}),
    })
  } else if (type === 'subAgentActivity') {
    const agentThreadId = str(item.agentThreadId)
    const activity = item.kind
    if (agentThreadId && (activity === 'started' || activity === 'completed' || activity === 'interrupted')) {
      // Its path names it as the agent that started it did: `/root/reviewer`.
      const name = (str(item.agentPath) ?? '').split('/').filter(Boolean).pop() ?? ''
      events.push({ kind: 'subagent', threadId, agentThreadId, name: name.slice(0, 512), activity })
    }
  } else if (type === 'agentMessage' && ended) {
    const text = str(item.text)
    events.push({ kind: 'reply-end', threadId, itemId })
    if (text) events.push({ kind: 'agent-message', threadId, text: text.slice(-TASK_TEXT) })
  } else if (type === 'plan' && ended) {
    events.push({ kind: 'reply-end', threadId, itemId })
  } else if (type === 'agentMessage' || type === 'plan') {
    const at = num(item.startedAtMs)
    if (at !== undefined) events.push({ kind: 'reply-start', threadId, itemId, at })
  } else if (type === 'userMessage' && !ended) {
    const turnId = str(p.turnId)
    events.push({ kind: 'message-taken', threadId, ...(turnId ? { turnId } : {}) })
  } else if (type === 'mcpToolCall') {
    const turnId = str(p.turnId)
    if (turnId) events.push({ kind: 'mcp-call', threadId, turnId, itemId, ended })
  } else if (type === 'sleep') {
    const durationMs = num(item.durationMs)
    events.push({ kind: 'resting', threadId, on: !ended, ...(durationMs !== undefined && durationMs >= 0 ? { durationMs } : {}) })
  }
  return events
}

function approval(id: RpcId, method: string, p: Record<string, unknown>, edits?: CodexEditPreviews): CodexServerEvent[] {
  const threadId = str(p.threadId)
  const itemId = str(p.itemId) ?? str(p.callId) ?? ''
  const edit = method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval'
  if (edit) {
    const reason = str(p.reason)
    const root = str(p.grantRoot)
    const preview = method === 'item/fileChange/requestApproval' ? edits?.read(method, p) : undefined
    const before = [root ? `Write access to ${root}` : undefined, reason].filter(Boolean).join('\n')
    const said = [before, preview?.detail].filter(Boolean).join('\n')
    const all = said || 'Apply the changes it made'
    const own = [...(preview?.summary || root ? [] : ['summary' as const]), ...(said ? [] : ['detail' as const])]
    const detail = clip(all, preview?.omitted)
    return [{ kind: 'approval', rpcId: id, threadId, method, itemId, toolName: 'Edit', summary: preview?.summary || root || 'File changes', detail,
      // What is said of a cut comes before it all.
      ...(preview ? { diffFrom: (before ? before.split('\n').length : 0) + (detail === all ? 0 : 1) } : {}),
      ...(root && preview ? { grantRoot: root } : {}),
      ...(preview?.moreFiles ? { moreFiles: preview.moreFiles } : {}),
      ...(!preview ? { diffUnavailable: true as const } : {}),
      ...(preview?.file ? { file: preview.file } : {}), ...(own.length ? { appWords: own } : {}), plain: {} }]
  }
  const raw = p.command
  const command = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.filter((c): c is string => typeof c === 'string').join(' ') : ''
  const connection = connectionOf(p.networkApprovalContext)
  if (connection) {
    // A connection is asked for: named by its host, with the reason, and the command that asked for it last, as a yes may run it again.
    if (p.availableDecisions != null && (!Array.isArray(p.availableDecisions) || !p.availableDecisions.includes('accept'))) {
      return [{ kind: 'unsupported-request', rpcId: id, method }]
    }
    const choices = Array.isArray(p.availableDecisions) ? (p.availableDecisions.includes('acceptForSession') ? ['acceptForSession' as const] : []) : undefined
    return [{ kind: 'approval', rpcId: id, threadId, method, itemId, toolName: 'Shell', summary: connection.host, detail: clip(str(p.reason) ?? ''), choices,
      connection: { ...connection, ...(command.trim() ? { command: clip(command) } : {}) }, ...(str(p.cwd)?.trim() ? { cwd: str(p.cwd)!.trim() } : {}), plain: {} }]
  }
  // The heading says what is inside a shell's call where that is certain; the frame below, always all of it.
  const inside = Array.isArray(raw) || typeof raw === 'string' ? wrappedCommand(Array.isArray(raw) ? raw.map(String) : raw) : null
  const shown = command ? codexToolSummary('shell', JSON.stringify({ command: inside ?? command })).summary || command : 'A command'
  // The reason is the agent's words on the command, and never stands in the command's frame.
  const reason = str(p.reason)?.trim() ? clip(str(p.reason)!) : undefined
  const detail = clip(command || shown)
  // Only the server's choices authorize a lasting rule. Do not infer one from the command.
  if (p.availableDecisions != null && (!Array.isArray(p.availableDecisions) || !p.availableDecisions.includes('accept'))) {
    return [{ kind: 'unsupported-request', rpcId: id, method }]
  }
  const choices = Array.isArray(p.availableDecisions) ? commandChoices(p.availableDecisions, p.proposedExecpolicyAmendment) : undefined
  const cwd = str(p.cwd)?.trim()
  return [{ kind: 'approval', rpcId: id, threadId, method, itemId, toolName: 'Shell', summary: shown, detail, ...(reason ? { reason } : {}), ...(command ? {} : { appWords: ['summary', 'detail'] as const }), choices, ...(cwd ? { cwd } : {}),
    plain: plainMark(codexYesIsPlain(method, p, { summary: shown, detail, ...(reason ? { reason } : {}) }), { at: str(p.cwd) }) }]
}

/**
 * The host a connection is asked for and its kind, made into an address from those alone. A character
 * that shows nothing is written as its code, and a host not all in ASCII is followed by the form it is
 * reached by, so that a host is never read as another.
 */
function connectionOf(context: unknown): { host: string; address: string } | null {
  if (!isRecord(context)) return null
  const raw = str(context.host)?.trim()
  if (!raw) return null
  const seen = raw.replace(/[\p{Cc}\p{Cf}\p{Z}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase()}}`)
  const ascii = /^[\x21-\x7e]*$/.test(seen) ? undefined : asciiHost(raw)
  const host = ascii && ascii !== seen ? `${seen} (${ascii})` : seen
  const scheme = ({ http: 'http', https: 'https', socks5Tcp: 'socks5-tcp', socks5Udp: 'socks5-udp' } as Record<string, string>)[str(context.protocol) ?? '']
  return { host, address: scheme ? `${scheme}://${host}` : host }
}

/** The ASCII form a host is reached by, if it has one. */
function asciiHost(host: string): string | undefined {
  try { return new URL(`http://${host}`).host || undefined } catch { return undefined }
}

type CommandChoice = 'acceptForSession' | { acceptWithExecpolicyAmendment: { execpolicy_amendment: string[] } }

/** Keep the exact arguments for the reply. Skip empty, multiline or invisible control arguments. */
function commandChoices(decisions: unknown[], proposed: unknown): CommandChoice[] {
  const choices: CommandChoice[] = []
  for (const decision of decisions) {
    if (decision === 'acceptForSession') choices.push(decision)
    if (!isRecord(decision) || !isRecord(decision.acceptWithExecpolicyAmendment)) continue
    const prefix = decision.acceptWithExecpolicyAmendment.execpolicy_amendment
    if (!Array.isArray(prefix) || !prefix.length || !prefix.every((arg): arg is string =>
      typeof arg === 'string' && arg.trim() !== '' && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(arg))) continue
    if (proposed != null && (!Array.isArray(proposed) || proposed.length !== prefix.length || prefix.some((arg, i) => arg !== proposed[i]))) continue
    choices.push({ acceptWithExecpolicyAmendment: { execpolicy_amendment: prefix } })
  }
  return choices
}

const clip = (text: string, omitted?: number) => {
  const more = text.length + (omitted ?? 0) - DETAIL_LIMIT
  if (more <= 0) return text
  const prefix = text.slice(0, DETAIL_LIMIT)
  const notice = '… (' + more + ' more characters)'
  // On an edit card the end of the diff is below the scroll area.
  return omitted === undefined ? prefix + '\n' + notice : notice + '\n' + prefix
}

type PermissionPath = { access: 'read' | 'write'; path: { type: 'path'; path: string } }
type CodexPermissionGrant = {
  network?: { enabled: true }
  fileSystem?: { read: string[] | null; write: string[] | null; entries?: PermissionPath[] }
}

/** Only concrete absolute paths can be approved. Keep their spelling as sent by the server. */
function permissionPath(value: unknown): value is string {
  return typeof value === 'string' && /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(value) &&
    !/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(value)
}

function permissionPaths(value: unknown): string[] | undefined {
  if (value == null) return []
  return Array.isArray(value) && value.every(permissionPath) ? value : undefined
}

function permissionsApproval(rpcId: RpcId, p: Record<string, unknown>): Extract<CodexServerEvent, { kind: 'permissions' }> | null {
  const { threadId, turnId } = p
  const requested = p.permissions
  if (typeof threadId !== 'string' || !threadId || typeof turnId !== 'string' || !turnId || !isRecord(requested)) return null
  const preview: TurnPermissions = { network: false, read: [], write: [] }
  const permissions: CodexPermissionGrant = {}
  if (requested.network != null) {
    const network = requested.network
    if (!isRecord(network) || (network.enabled != null && typeof network.enabled !== 'boolean')) return null
    if (network.enabled === true) {
      permissions.network = { enabled: true }
      preview.network = true
    }
  }
  if (requested.fileSystem != null) {
    const fs = requested.fileSystem
    if (!isRecord(fs)) return null
    const read = permissionPaths(fs.read)
    const write = permissionPaths(fs.write)
    if (!read || !write || (fs.entries != null && !Array.isArray(fs.entries))) return null
    const entries: PermissionPath[] = []
    for (const entry of fs.entries ?? []) {
      if (!isRecord(entry) || (entry.access !== 'read' && entry.access !== 'write') ||
        !isRecord(entry.path) || entry.path.type !== 'path' || !permissionPath(entry.path.path)) return null
      entries.push({ access: entry.access, path: { type: 'path', path: entry.path.path } })
    }
    // The protocol can describe the same path in the old lists and in the new entries.
    const seen = { read: new Set(read), write: new Set(write) }
    for (const entry of entries) seen[entry.access].add(entry.path.path)
    preview.read = [...seen.read]
    preview.write = [...seen.write]
    if (preview.read.length || preview.write.length) {
      permissions.fileSystem = { read: read.length ? read : null, write: write.length ? write : null, ...(entries.length ? { entries } : {}) }
    }
  }
  if (!permissions.network && !permissions.fileSystem) return null
  return { kind: 'permissions', rpcId, threadId, turnId, reason: clip(str(p.reason)?.trim() ?? ''), permissions, preview }
}

function codexQuestions(raw: unknown): CodexQuestion[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isRecord).flatMap((q) => {
    const id = str(q.id)
    const question = str(q.question)
    if (!id || !question || q.isSecret === true) return []
    const options = (Array.isArray(q.options) ? q.options : [])
      .filter(isRecord)
      .flatMap((o) => (str(o.label) ? [{ label: str(o.label)!, ...(str(o.description) ? { description: str(o.description)! } : {}) }] : []))
    return [{ id, header: str(q.header) ?? '', question, options, isOther: q.isOther === true }]
  })
}

/** The server Codex itself keeps for the services connected to the account: its requests name the service. */
const CODEX_APPS_SERVER = 'codex_apps'

/**
 * What an MCP server asks through Codex. Codex asks the same way whether a tool of the server may
 * run: a request with a mark and nothing to fill in. It marks other requests too, with what they are
 * about beside the form (a sign-in to a site, a plugin to install). Only one with no mark is shown as a
 * plain question: any other than a tool's is let go of, with fields or without. Only Codex's own
 * server is shown by another name than its own.
 */
function mcpAsked(id: RpcId, p: Record<string, unknown>): CodexServerEvent {
  const meta = isRecord(p._meta) ? p._meta : {}
  const server = (p.serverName === CODEX_APPS_SERVER && shortLine(meta.connector_name)) || shortLine(p.serverName) || 'MCP'
  if (meta.codex_approval_kind == null) {
    const ask = mcpAsk({ server, message: p.message, mode: p.mode, url: p.url, requestedSchema: p.requestedSchema })
    return ask ? { kind: 'mcp-ask', rpcId: id, threadId: str(p.threadId), ask } : { kind: 'mcp-unanswered', rpcId: id, server, permission: false }
  }
  const tool = shortLine(meta.tool_name)
  const nothingToFillIn = p.mode === 'form' && isRecord(p.requestedSchema) && isRecord(p.requestedSchema.properties) && !Object.keys(p.requestedSchema.properties).length
  if (meta.codex_approval_kind !== 'mcp_tool_call' || !nothingToFillIn || !tool) return { kind: 'mcp-unanswered', rpcId: id, server, permission: meta.codex_approval_kind === 'mcp_tool_call' }
  const given = meta.tool_params
  const nothing = given == null || (isRecord(given) && !Object.keys(given).length)
  const persist = Array.isArray(meta.persist) ? meta.persist : [meta.persist]
  return { kind: 'mcp-approval', rpcId: id, threadId: str(p.threadId), server, tool, detail: nothing ? '' : clip(JSON.stringify(given, null, 2)), forSession: persist.includes('session') }
}

/** The status event a protocol event stands for, in the shape the hooks report (see claudeStream.ts). */
export function codexServerStatusEvent(event: CodexServerEvent): AgentHookEvent | null {
  // An agent it started ending its turn leaves the conversation's own turn going.
  if ((event.kind === 'turn-start' || event.kind === 'turn-end') && event.subagent) return null
  if (event.kind === 'turn-start') return { name: 'UserPromptSubmit' }
  if (event.kind === 'turn-end') return { name: event.status === 'interrupted' ? 'Interrupt' : event.status === 'failed' ? 'StopFailure' : 'Stop', ...(event.usageLimit ? { usageLimit: true as const } : {}) }
  if (event.kind === 'approval' || event.kind === 'permissions' || event.kind === 'mcp-approval') return { name: 'Notification', notificationType: 'permission_prompt' }
  if (event.kind === 'question') return { name: 'Notification', notificationType: 'elicitation_dialog' }
  return null
}

// --- Asked of the user, answered from the chat ---

const ALLOW_FOR_SESSION: PermissionSuggestion = { label: "Yes, and don't ask again this session", update: { codexDecision: 'acceptForSession' } }
const ALLOW_HOST_FOR_SESSION: PermissionSuggestion = { label: "Yes, and don't ask again this session for this host", update: { codexDecision: 'acceptForSession' } }

export type CodexServerAsk = Extract<CodexServerEvent, { kind: 'approval' | 'permissions' | 'mcp-approval' | 'mcp-ask' | 'question' }>

// A server without a decision list keeps the older session option.
function choicesFor(ask: Extract<CodexServerAsk, { kind: 'approval' }>): CommandChoice[] {
  return ask.choices ?? ['acceptForSession']
}

function commandSuggestion(choice: CommandChoice, connection: boolean): PermissionSuggestion {
  if (choice === 'acceptForSession') return connection ? ALLOW_HOST_FOR_SESSION : ALLOW_FOR_SESSION
  const args = choice.acceptWithExecpolicyAmendment.execpolicy_amendment
  const prefix = args.map((arg) => /[\s"'“”]/u.test(arg) ? JSON.stringify(arg) : arg).join(' ')
  const label = `Yes, and don't ask again for commands that start with “${prefix}” (saved in Codex settings across chats and folders)`
  return { label, update: { codexPrefix: prefix } }
}

/** The chat's approval for what Codex asks (see claudeStreamApproval). */
export function codexServerApproval(id: string, sessionId: string, ask: CodexServerAsk): ApprovalRequest {
  if (ask.kind === 'permissions') {
    return { id, sessionId, toolName: 'Additional permissions', summary: '', detail: ask.reason, suggestions: [], answerInTerminal: false, viaStream: true, turnPermissions: ask.preview }
  }
  if (ask.kind === 'mcp-approval') {
    // Named as its row in the chat is (see codexToolSummary).
    const toolName = `${ask.server} ${ask.tool}`
    const update = { type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName }] }
    return { id, sessionId, toolName, summary: '', detail: ask.detail, suggestions: ask.forSession ? [{ label: suggestionLabel(update) ?? '', update }] : [], answerInTerminal: false, viaStream: true }
  }
  if (ask.kind === 'mcp-ask') {
    return { id, sessionId, toolName: ask.ask.server, summary: ask.ask.message, detail: '', suggestions: [], answerInTerminal: false, viaStream: true, mcpAsk: ask.ask }
  }
  if (ask.kind === 'question') {
    const questions: AskQuestion[] = ask.questions.map((q) => ({
      question: q.question,
      ...(q.header ? { header: q.header } : {}),
      options: q.options.map((o) => ({ label: o.label, ...(o.description ? { description: o.description } : {}) })),
      multiSelect: false,
    }))
    return { id, sessionId, toolName: 'request_user_input', summary: questions[0]?.question ?? '', detail: '', suggestions: [], answerInTerminal: false, viaStream: true, questions }
  }
  const suggestions = choicesFor(ask).map((choice) => commandSuggestion(choice, !!ask.connection))
  return { id, sessionId, toolName: ask.toolName, summary: ask.summary, detail: ask.detail, ...(ask.reason ? { reason: ask.reason } : {}), ...(ask.appWords ? { appWords: ask.appWords } : {}), ...(ask.file ? { file: ask.file } : {}), ...(ask.diffFrom !== undefined ? { diffFrom: ask.diffFrom } : {}),
    ...(ask.grantRoot ? { grantRoot: ask.grantRoot } : {}),
    ...(ask.moreFiles ? { moreFiles: ask.moreFiles } : {}),
    ...(ask.diffUnavailable ? { diffUnavailable: ask.diffUnavailable } : {}),
    ...(ask.connection ? { connection: ask.connection } : {}), ...(ask.cwd ? { runsIn: ask.cwd } : {}), suggestions, answerInTerminal: false, viaStream: true, ...ask.plain }
}

/** The line that answers what Codex asked. No answer declines it, so Codex never waits on the app. */
export function codexServerAnswerLine(ask: CodexServerAsk, answer: ApprovalAnswer | null): string {
  if (ask.kind === 'permissions') {
    const permissions = answer?.behavior === 'allow' && answer.suggestion === undefined ? ask.permissions : {}
    return JSON.stringify({ id: ask.rpcId, result: { permissions, scope: 'turn' } })
  }
  if (ask.kind === 'mcp-approval') {
    if (!answer) return codexMcpLetGoLine(ask.rpcId)
    const once = answer.behavior === 'allow' && answer.suggestion === undefined
    const session = answer.behavior === 'allow' && answer.suggestion === 0 && ask.forSession
    if (!once && !session) return JSON.stringify({ id: ask.rpcId, result: { action: 'decline', content: null, _meta: null } })
    return JSON.stringify({ id: ask.rpcId, result: { action: 'accept', content: {}, _meta: session ? { persist: 'session' } : null } })
  }
  if (ask.kind === 'mcp-ask') {
    if (!answer) return codexMcpLetGoLine(ask.rpcId)
    return JSON.stringify({ id: ask.rpcId, result: { content: null, _meta: null, ...mcpAnswerResult(ask.ask, answer.behavior === 'mcp' ? answer.answer : null) } })
  }
  if (ask.kind === 'question') {
    const answers: Record<string, { answers: string[] }> = {}
    if (answer?.behavior === 'answer') {
      ask.questions.forEach((q, i) => {
        const s: AskSelection | undefined = answer.selections[i]
        if (!s) return
        const chosen = s.indices.map((n) => q.options[n]?.label).filter((l): l is string => !!l)
        if (s.other?.trim()) chosen.push(s.other.trim())
        if (chosen.length) answers[q.id] = { answers: chosen }
      })
    }
    return JSON.stringify({ id: ask.rpcId, result: { answers } })
  }
  const legacy = ask.method === 'execCommandApproval' || ask.method === 'applyPatchApproval'
  // "No" declines this command. "cancel" would also interrupt the turn.
  let decision: CommandChoice | 'accept' | 'decline' = 'decline'
  if (answer?.behavior === 'allow') {
    if (answer.suggestion === undefined && !answer.saveCodexRule) decision = 'accept'
    else if (answer.suggestion !== undefined && Number.isInteger(answer.suggestion)) {
      // An older card can return an index alone. Never turn that into a persistent grant.
      const choice = choicesFor(ask)[answer.suggestion]
      if (choice === 'acceptForSession' && !answer.saveCodexRule) decision = choice
      if (typeof choice === 'object' && answer.saveCodexRule === true) decision = choice
    }
  }
  const legacyDecision = decision === 'accept' ? 'approved' : decision === 'acceptForSession' ? 'approved_for_session' : 'denied'
  return JSON.stringify({ id: ask.rpcId, result: { decision: legacy ? legacyDecision : decision } })
}

/** Lets go of what an MCP server asked. Codex and the server hear that nobody answered, not that the person said no. */
export function codexMcpLetGoLine(id: RpcId): string {
  return JSON.stringify({ id, result: { action: 'cancel', content: null, _meta: { codex_approval_cancellation_reason: 'interrupted' } } })
}

/** Declines a request the app does not answer. */
export function codexServerDeclineLine(id: RpcId, method: string): string {
  if (method === PERMISSIONS_APPROVAL) return JSON.stringify({ id, result: { permissions: {}, scope: 'turn' } })
  return JSON.stringify({ id, error: { code: -32601, message: `Oyakata does not answer ${method}` } })
}

/**
 * Whether a conversation, as the app-server reads it back (`thread/read`), is at rest: idle, or
 * stopped by an error such as a usage limit. Codex keeps `systemError` until a turn starts again
 * and takes a new turn in it, so a conversation left there takes messages as an idle one does.
 */
export function codexThreadAtRest(status: unknown): boolean {
  const type = status && typeof status === 'object' ? (status as { type?: unknown }).type : undefined
  return type === 'idle' || type === 'systemError'
}

/** Whether a conversation, as `thread/read` gives its status, has a turn under way. */
export function codexThreadActive(status: unknown): boolean {
  return isRecord(status) && status.type === 'active'
}

/**
 * The turn that a line of the app-server's tells of: what the agent does in it, begun or being written.
 * Not a command's output, which can still come once the turn that started it is over.
 */
export function codexTurnNamed(line: string): { threadId: string; turnId: string } | null {
  const said = /"method":\s*"item\/(?:started|(?:agentMessage|plan|reasoning)\/)/.test(line) ? recordOfLine(line) : null
  if (!said || !isRecord(said.params)) return null
  const threadId = str(said.params.threadId)
  const turnId = str(said.params.turnId)
  return threadId && turnId ? { threadId, turnId } : null
}

/** Whether a session runs Codex through its app-server: a Codex session started as a chat with no terminal. */
export function usesCodexAppServer(session: { vendor: string; chatOnly?: true }): boolean {
  return session.vendor === 'codex' && session.chatOnly === true
}

// --- What the app sends ---

/** How the app asks: an ID for each request, to match its answer. */
export function codexRequestLine(id: number, method: string, params?: Record<string, unknown>): string {
  return JSON.stringify({ id, method, params })
}

/** The first two lines: who the app is, then that it is ready. */
export function codexInitializeLines(id: number, version: string, experimental = false): string[] {
  return [codexRequestLine(id, 'initialize', {
    clientInfo: { name: 'oyakata', title: 'Oyakata', version },
    ...(experimental ? { capabilities: { experimentalApi: true } } : {}),
  }), JSON.stringify({ method: 'initialized' })]
}

/**
 * Codex's sandbox and approval policy for each of the app's permission presets (see launch.ts). A
 * preset that asks also names the person as the reviewer: left unnamed, Codex 0.180.0 and later
 * review the requests of a workspace-write session themselves.
 */
const PRESETS: Record<string, { sandbox: string; approvalPolicy: string; approvalsReviewer?: 'user' }> = {
  'read-only': { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'workspace-write': { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'full-access': { sandbox: 'danger-full-access', approvalPolicy: 'never' },
}

/**
 * What a thread starts with, from the session's options; unset parts are Codex's own defaults.
 * `writableRoots`: folders it may write in besides its own, as it may in its own folder (a bot's
 * folders, given to the thread alone, never to Codex's own settings). `settings`: what goes before
 * Codex's settings for this thread (see codexFolderSettings.ts).
 */
export function codexThreadOptions(cwd: string, options: LaunchOptions | undefined, writableRoots: readonly string[] = [], settings: Record<string, unknown> = {}): Record<string, unknown> {
  const params: Record<string, unknown> = { cwd }
  if (options?.model) params.model = options.model
  const config: Record<string, unknown> = { ...settings }
  if (options?.effort) config.model_reasoning_effort = options.effort
  if (options?.speed) config.service_tier = options.speed
  if (writableRoots.length) config.sandbox_workspace_write = { ...(isRecord(settings.sandbox_workspace_write) ? settings.sandbox_workspace_write : {}), writable_roots: [...writableRoots] }
  if (Object.keys(config).length) params.config = config
  const preset = options?.permission ? PRESETS[options.permission] : undefined
  if (preset) Object.assign(params, preset)
  return params
}

/** The permission a chat's options choose, as its thread is given it; undefined when they leave it to Codex's settings. */
export function codexChosenPermission(options: LaunchOptions | undefined): CodexChosenPermission | undefined {
  return options?.permission ? PRESETS[options.permission] : undefined
}

/** The sandbox of each preset as a turn takes it (`turn/start`'s `sandboxPolicy`). */
const TURN_SANDBOX: Record<string, { type: string }> = {
  'read-only': { type: 'readOnly' },
  'workspace-write': { type: 'workspaceWrite' },
  'danger-full-access': { type: 'dangerFullAccess' },
}

/**
 * What of a change to a session's options its next turn can take (`turn/start` takes a model, an
 * effort, a speed tier, an approval policy and a sandbox "for this turn and subsequent turns"), so the session
 * is not started again: starting it again ends the turn under way with nothing to say so. Null
 * when the change goes back to Codex's own default (a turn cannot ask for that), which only a
 * new start gives; a speed is the exception: a null tier is standard speed, as for a model with no
 * Fast tier chosen in place of one with it. An empty object: nothing Codex takes changed.
 */
export function codexTurnOverrides(before: LaunchOptions | undefined, after: LaunchOptions | undefined): Record<string, unknown> | null {
  const a = before ?? {}
  const b = after ?? {}
  const out: Record<string, unknown> = {}
  if ((a.model ?? '') !== (b.model ?? '')) {
    if (!b.model) return null
    out.model = b.model
  }
  if ((a.effort ?? '') !== (b.effort ?? '')) {
    if (!b.effort) return null
    out.effort = b.effort
  }
  if ((a.speed ?? '') !== (b.speed ?? '')) {
    out.serviceTier = b.speed || null
  }
  if ((a.permission ?? '') !== (b.permission ?? '')) {
    const preset = b.permission ? PRESETS[b.permission] : undefined
    const sandbox = preset ? TURN_SANDBOX[preset.sandbox] : undefined
    if (!preset || !sandbox) return null
    out.approvalPolicy = preset.approvalPolicy
    if (preset.approvalsReviewer) out.approvalsReviewer = preset.approvalsReviewer
    out.sandboxPolicy = sandbox
  }
  return out
}

/**
 * Whether Codex's answer to `windowsSandbox/readiness` says that it runs with no sandbox, as none was
 * set up on this computer when it started: its workspaces only read. One whose sandbox is to be renewed
 * (`updateRequired`) keeps its workspaces writing.
 */
export function codexLacksSandbox(answer: unknown): boolean {
  return isRecord(answer) && answer.status === 'notConfigured'
}

/** Whether Codex's settings name a sandbox for Windows now (its answer to `config/read`, read anew also by a Codex started before they did). */
export function codexSandboxInSettings(answer: unknown): boolean {
  const windows = isRecord(answer) && isRecord(answer.config) ? answer.config.windows : undefined
  const sandbox = isRecord(windows) ? windows.sandbox : undefined
  return sandbox === 'elevated' || sandbox === 'unelevated'
}

/** Whether an administrator's requirements (the answer to `configRequirements/read`) leave out the sandbox set up without an administrator. */
export function codexSandboxOnlyByAdmin(answer: unknown): boolean {
  const required = isRecord(answer) && isRecord(answer.requirements) ? answer.requirements.allowedWindowsSandboxImplementations : undefined
  return Array.isArray(required) && !required.includes('unelevated')
}

/** What the user's own Codex settings say of a sandbox that writes in the session's folder. */
export interface CodexOwnSandbox {
  /** The folders it may write in besides: a list given to a thread replaces them. */
  writableRoots: string[]
  /** Those of its switches that are on, as a turn takes them. */
  on: { networkAccess?: true; excludeTmpdirEnvVar?: true; excludeSlashTmp?: true }
}

/** The user's own sandbox settings, of Codex's answer to `config/read` with its layers: a folder's are not theirs. */
export function codexOwnSandbox(answer: unknown): CodexOwnSandbox {
  return codexWorkspaceSandbox(codexOwnConfig(answer)?.sandbox_workspace_write)
}

/** The same of one table: Codex's settings and its conversation's record name these alike. */
export function codexWorkspaceSandbox(table: unknown): CodexOwnSandbox {
  const own = isRecord(table) ? table : undefined
  const roots = own?.writable_roots
  return {
    writableRoots: Array.isArray(roots) ? roots.filter((root) => typeof root === 'string' && root !== '') : [],
    on: {
      ...(own?.network_access === true ? { networkAccess: true } : {}),
      ...(own?.exclude_tmpdir_env_var === true ? { excludeTmpdirEnvVar: true } : {}),
      ...(own?.exclude_slash_tmp === true ? { excludeSlashTmp: true } : {}),
    },
  }
}

/**
 * The permission a chat that runs can be started again in and stay as it is, or null when that is not
 * known. `runs`: what its record says of its latest turn; `asks`: the permission it
 * would be started with, undefined when none was chosen; `settings`: Codex's settings as they are now
 * (its answer to `config/read`), which say the rest of a workspace.
 */
export function codexStartsAsItRuns(runs: AgentInfo | null, asks: string | undefined, settings: unknown): string | null {
  const permission = runs?.permission
  if (!permission || !Object.hasOwn(PRESETS, permission) || (asks !== undefined && asks !== permission)) return null
  if (PRESETS[permission]!.sandbox !== 'workspace-write') return permission
  if (!isRecord(settings) || !isRecord(settings.config)) return null
  const then = codexWorkspaceSandbox(settings.config.sandbox_workspace_write)
  const now = runs.codexSandbox ?? codexWorkspaceSandbox(undefined)
  if (runs.codexNetwork !== (then.on.networkAccess === true)) return null
  if (!then.writableRoots.every((root) => now.writableRoots.includes(root))) return null
  if ((now.on.excludeTmpdirEnvVar && !then.on.excludeTmpdirEnvVar) || (now.on.excludeSlashTmp && !then.on.excludeSlashTmp)) return null
  return permission
}

/**
 * A change of permission that a turn takes keeps what the thread was opened with: a turn's sandbox
 * replaces the thread's whole, so one that names only its type turns off the network access the
 * user's settings allow. `folders` are those the thread was given to write in (see codexThreadOptions).
 */
export function withCodexSandbox(overrides: Record<string, unknown>, own: CodexOwnSandbox, folders: readonly string[]): Record<string, unknown> {
  const sandbox = overrides.sandboxPolicy as { type?: unknown } | undefined
  if (sandbox?.type !== 'workspaceWrite' || (!folders.length && !Object.keys(own.on).length)) return overrides
  return { ...overrides, sandboxPolicy: { ...sandbox, ...own.on, ...(folders.length ? { writableRoots: [...new Set([...own.writableRoots, ...folders])] } : {}) } }
}

/** How a message names a skill for Codex to run it. */
export const codexSkillToken = (name: string): string => `$${name}`

/** The skills Codex says are on in a session's folder, for the message box's list (its answer to `skills/list`); null when it does not say. */
export function codexSkillItems(answer: unknown): CommandItem[] | null {
  const data = isRecord(answer) ? answer.data : undefined
  if (!Array.isArray(data)) return null
  const skills = data.flatMap((entry: unknown) => (isRecord(entry) && Array.isArray(entry.skills) ? (entry.skills as unknown[]) : []))
  return skills.flatMap((skill) => {
    if (!isRecord(skill) || skill.enabled === false || typeof skill.name !== 'string' || !/^\S{1,200}$/.test(skill.name)) return []
    const short = isRecord(skill.interface) ? skill.interface.shortDescription : undefined
    const says = [short, skill.shortDescription, skill.description].find((x) => typeof x === 'string' && x)
    return [{ name: skill.name, ...(says ? { description: String(says).slice(0, 1000) } : {}), kind: 'skill' as const, token: codexSkillToken(skill.name) }]
  })
}

/** Keeps only what `turn/start` takes of what a change asks for (see codexTurnOverrides). */
export function cleanCodexTurnOverrides(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  if (typeof r.model === 'string' && r.model) out.model = r.model
  if (typeof r.effort === 'string' && /^[a-z]{1,20}$/.test(r.effort)) out.effort = r.effort
  if (r.serviceTier === null || (typeof r.serviceTier === 'string' && /^[a-z]{1,20}$/.test(r.serviceTier))) out.serviceTier = r.serviceTier
  if (typeof r.approvalPolicy === 'string' && Object.values(PRESETS).some((p) => p.approvalPolicy === r.approvalPolicy)) out.approvalPolicy = r.approvalPolicy
  if (r.approvalsReviewer === 'user') out.approvalsReviewer = r.approvalsReviewer
  const sandbox = (r.sandboxPolicy as { type?: unknown } | undefined)?.type
  if (typeof sandbox === 'string' && Object.values(TURN_SANDBOX).some((s) => s.type === sandbox)) out.sandboxPolicy = { type: sandbox }
  return out
}

/** What was chosen for a Codex chat's next turn, kept until that turn takes it: `now` is what its turns run with, `turn` what the next one is given (see codexTurnOverrides). */
export interface CodexNextTurn {
  now: CodexTurnOptions
  turn: Record<string, unknown>
}

/** As it was saved with the session; undefined when nothing of it can be given. */
export function cleanCodexNextTurn(raw: unknown): CodexNextTurn | undefined {
  if (!isRecord(raw)) return undefined
  const turn = cleanCodexTurnOverrides(raw.turn)
  if (!Object.keys(turn).length) return undefined
  const now = cleanCodexTurnOverrides(isRecord(raw.now) ? { model: raw.now.model, effort: raw.now.effort, serviceTier: raw.now.speed } : undefined)
  return { now: { ...(now.model ? { model: String(now.model) } : {}), ...(now.effort ? { effort: String(now.effort) } : {}), ...(now.serviceTier ? { speed: String(now.serviceTier) } : {}) }, turn }
}

/** What of it still holds: only what the session's options (`launch`) say too, which may have been changed by an app that does not know of this. */
export function codexNextTurnStill({ now, turn }: CodexNextTurn, launch: LaunchOptions | undefined): CodexNextTurn {
  const chosen = codexTurnOverrides(undefined, launch) ?? {}
  return { now, turn: Object.fromEntries(Object.entries(turn).filter(([name, value]) => JSON.stringify(value) === JSON.stringify(chosen[name] ?? null))) }
}

/** A message from the user, with images by their paths, as Codex takes them. */
export function codexUserInput(text: string, imagePaths: readonly string[] = []): Record<string, unknown>[] {
  const input: Record<string, unknown>[] = imagePaths.map((path) => ({ type: 'localImage', path }))
  if (text) input.push({ type: 'text', text, text_elements: [] })
  return input
}

/** The names an administrator's requirements give the sandboxes a turn is asked to run in. */
const SANDBOX_MODES: Record<string, string> = { dangerFullAccess: 'danger-full-access', workspaceWrite: 'workspace-write', readOnly: 'read-only' }

/**
 * Whether an administrator's requirements (Codex's answer to `configRequirements/read`; checked with
 * 0.180.0) refuse what a turn would be asked to run with. Codex then runs it with something stricter.
 */
export function codexRequirementsRefuse(answer: unknown, turn: { approvalPolicy?: unknown; sandboxPolicy?: unknown }): boolean {
  const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  const required = record(record(answer).requirements)
  const sandbox = SANDBOX_MODES[String(record(turn.sandboxPolicy).type)]
  if (Array.isArray(required.allowedApprovalPolicies) && typeof turn.approvalPolicy === 'string' && !required.allowedApprovalPolicies.includes(turn.approvalPolicy)) return true
  if (Array.isArray(required.allowedSandboxModes) && sandbox && !required.allowedSandboxModes.includes(sandbox)) return true
  // Permission profiles take the place of the sandbox modes; a custom one may stand for the narrower two.
  const profiles = required.allowedPermissionProfiles
  return !!profiles && typeof profiles === 'object' && sandbox === 'danger-full-access' && record(profiles)[':danger-full-access'] !== true
}
