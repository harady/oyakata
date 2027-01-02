// Claude Code driven through its stream-json mode (`claude -p`), the way the Agent SDK drives it.
//
// The chat view does not need this stream for the conversation itself: with `-p`, Claude Code
// still writes the same conversation file as the interactive `claude` does, and still runs the
// hooks passed with `--settings` (checked with Claude Code 2.1.332). So the chat keeps reading
// the file (chat.ts), and the status keeps coming from the hooks (claudeHooks.ts). The stream
// only adds what neither of them says:
//
//   - the reply as it is being written (`--include-partial-messages`)
//   - what the user has to answer: a tool to allow, a question (AskUserQuestion), a plan
//     (ExitPlanMode), all asked here through `can_use_tool`. Claude Code also calls its
//     `PermissionRequest` hook at the same time, but a question's answers are taken only from
//     here, so the app answers here and lets the hook go
//   - the end of a turn, its cost and why it stopped; usage limits
//   - the answers to what was sent (an interrupt, a change of model or permission mode)
//
// The format is Claude Code's own and changes between versions, so everything here is
// defensive: a line that cannot be understood is skipped, never fatal.

import { parseAskQuestions, type AskQuestion, type AskSelection } from './agentPrompts.ts'
import { browserToolAsk, type BrowserCommand } from './browserCommand.ts'
import { denialMessage, parsePermissionRequest, toolCardSays, type ApprovalAnswer, type ApprovalRequest } from './approval.ts'
import { TURN_GOES_ON, type AgentHookEvent } from './status.ts'
import { isValidOptionValue, launchOptionArgv, startLaunchOptions, type LaunchOptions } from './launch.ts'
import { toolSummary, type ChatItem, type ChatText } from './chat.ts'
import type { CodexHookToReview } from './codexHooks.ts'
import { acpAgentArgs } from './acpAgents.ts'
import type { Session } from './index.ts'
import { isValidVendorSessionId } from './resume.ts'
import { vendorSupports } from './vendorAbilities.ts'
import { claudeTaskAgentText, claudeTaskShellFile, claudeTaskSystemEvents, type ClaudeTaskEvent } from './claudeTasks.ts'
import { commandWords } from './pipeCommand.ts'
import { claudePermissionFromHook } from './agentInfo.ts'
import type { CodexFolderSettings } from './codexFolderSettings.ts'
import { opensOwnScreen, type CommandItem } from './composerPicker.ts'
import { mcpAnswerResult, mcpAsk, type McpAnswer, type McpAsk } from './mcpAsk.ts'
import { streamPlain } from './plainYes.ts'
import { isRecord, num, recordOfLine, str } from './records.ts'

/** A settings file that Claude Code leaves out as a whole, and what it says is wrong: in the setting `path`, or with none in the file. */
export interface ClaudeSettingsProblem { file: string; path?: string; message: string }

/** What one line of Claude Code's stream-json output says, as far as the app needs. */
export type ClaudeStreamEvent =
  | ClaudeTaskEvent
  | {
      kind: 'init'
      sessionId: string
      model?: string
      permissionMode?: string
      /** The version of the Claude Code that runs. */
      version?: string
      /** Commands the session takes, without the slash. */
      slashCommands: string[]
    }
  /** The agent began or finished compacting its conversation (Codex's app-server says so). */
  | { kind: 'compacting'; on: boolean }
  /** The agent began or finished resting for a while in its turn (Codex's app-server says so). */
  | { kind: 'resting'; on: boolean; durationMs?: number }
  /** A request of the turn failed (the network, the service) and the agent tries again. */
  | { kind: 'retrying'; attempt: number; max?: number }
  /** The request that was tried again went through: the agent goes on. */
  | { kind: 'retried' }
  /** The turn failed because the agent's sign-in no longer works. */
  | { kind: 'sign-in-failed' }
  | { kind: 'codex-warning'; threadId: string; message: string; withdrawn?: true }
  /**
   * The hooks Codex leaves out until the person reviews them (see codexHooksReview), and those
   * reviewed that were added or changed since this chat was opened: it still leaves those out here.
   */
  | { kind: 'codex-hooks'; waiting: CodexHookToReview[]; reviewed: string[] }
  /** An explicit Codex compaction requested by the user. */
  | { kind: 'compaction'; startedAt: number }
  | { kind: 'compaction-failed'; message: string }
  | { kind: 'codex-plan-mode'; enabled: boolean; error?: string }
  /** The app allowed what Codex asked in the turn under way, as full access was chosen in it; off as the next turn starts. */
  | { kind: 'codex-allowed'; on: boolean }
  /**
   * A Codex chat: what of its folder's own settings it does not use (see codexFolderSettings.ts).
   * `rules-stay`: it was opened with them, and only reads from now on; its rules go on counting.
   * `rules-always`: they do in each chat there, as Codex itself trusts the folder.
   */
  | { kind: 'codex-folder-settings'; unused: CodexFolderSettings['unused']; none?: CodexFolderSettings['none'] | 'rules-stay' | 'rules-always' }
  /** No message clears this call's progress. */
  | { kind: 'codex-progress'; threadId: string; itemId: string; message?: string }
  /**
   * A model or permission mode that was chosen is not allowed: by the organization's settings, or
   * by settings that may be the person's `own`. `used`: the model that takes its place.
   */
  | { kind: 'option-refused'; vendor: 'claude' | 'codex'; option: 'model' | 'permission'; asked: string; used?: string; own?: true }
  /** The next message Claude Code predicts the person will send, offered after a turn. */
  | { kind: 'prompt-suggestion'; text: string }
  /** The model's safety measures flagged a request, and the conversation goes on with another from here. */
  | { kind: 'model-switched'; from: string; to: string }
  /** The same with no model to go on with. */
  | { kind: 'model-unanswered'; from: string }
  /** Claude Code's own message saying why a request failed. It shows in the chat. */
  | { kind: 'own-words' }
  /** It sent a request to the model: a turn goes on. A short reply comes whole, long after this. */
  | { kind: 'requesting' }
  /** The permission mode it runs in changed as it runs, as when a plan is approved. */
  | { kind: 'mode'; permissionMode: string }
  /** A new reply message started: drop the text shown while the previous one was written. */
  | { kind: 'message-start'; messageId?: string; at?: number }
  /**
   * The reply being written was cut short, by a message or by Stop, and its conversation's file
   * will never have it (Codex: Claude Code writes down what there is of one).
   */
  | { kind: 'reply-cut'; threadId: string; turnId?: string }
  | { kind: 'text-delta'; index: number; text: string }
  /** Chat input held at the transport until a regular Codex turn can start. `stuck`: Codex does not answer for the conversation. */
  | { kind: 'send-queued'; pending: boolean; stuck?: true }
  | { kind: 'thinking-delta'; index: number; text: string }
  /** An MCP server asks the person something; null: what the card cannot show. */
  | { kind: 'mcp-ask'; requestId: string; server: string; ask: McpAsk | null }
  /** A request of a kind the app does not know (`what`, as the agent names it), or one it cannot read. */
  | { kind: 'unknown-request'; requestId: string; what: string }
  /** The agent, or an MCP server of its, asked for something no card shows: it was not answered, and the chat says so. */
  | { kind: 'ask-unanswered'; what: string; server?: string; /** It was whether a tool of the server may run. */ permission?: true }
  /**
   * A question the user has to answer, asked through `can_use_tool`. `agentId`, here and below:
   * the subagent that asks, when the session itself does not.
   */
  | { kind: 'question'; requestId: string; toolUseId?: string; agentId?: string; input: Record<string, unknown>; questions: AskQuestion[] }
  /** The agent's plan, which the user approves or sends back (ExitPlanMode), asked the same way. */
  | { kind: 'plan'; requestId: string; toolUseId?: string; agentId?: string; input: Record<string, unknown>; plan: string }
  /** Any other tool Claude Code asks to use through `can_use_tool`. */
  | { kind: 'permission'; requestId: string; toolName: string; toolUseId?: string; agentId?: string; input: Record<string, unknown>; suggestions: unknown[]; /** See plainYes.ts. */ plain: ReturnType<typeof streamPlain>; /** See browserToolAsk. */ browser?: BrowserCommand | { ok: false; message: string } }
  /** Tools Claude ran in the turn are done: their results go back to the model next. */
  | { kind: 'tools-done' }
  /** Claude Code took back something it asked (the turn was stopped, or it was settled elsewhere). */
  | { kind: 'ask-withdrawn'; requestId: string }
  | {
      kind: 'turn-end'
      sessionId?: string
      isError: boolean
      /**
       * The turn was stopped by the user. Claude Code reports that as an error
       * (`error_during_execution`, ended `aborted_streaming`); `isError` is false for it here.
       */
      interrupted: boolean
      /** A Codex turn that got no reply (see unreached.ts); Claude Code's say so through their hooks. */
      unreached?: true
      /** `success`, or the kind of error (`error_max_turns`, `error_during_execution`…). */
      subtype: string
      stopReason?: string
      durationMs?: number
      costUsd?: number
      inputTokens?: number
      outputTokens?: number
      /** The context window of the model the turn ran on, when it says. */
      contextWindow?: number
      /** Why it failed, as the agent said it. */
      error?: string
      /** It failed as a request was refused for its rate or usage limit. */
      limited?: true
    }
  | {
      kind: 'rate-limit'
      status: string
      window?: string
      resetsAt?: number
      utilization?: number
      /** Every window it reports (`five_hour`, `seven_day`…): how much of it is used (0 to 1), and when it resets (ms). */
      windows: { key: string; utilization: number; resetsAt?: number }[]
    }
  /**
   * A reply of the session's own (not a subagent's) came: what it sent in fills the context. Or its
   * conversation was compacted (`compacted`): what is left of it, until a reply counts it all.
   */
  | { kind: 'context'; model?: string; usedTokens: number; compacted?: true }
  /** The answer to a request the app sent. The context request distinguishes the full window from the compaction threshold. */
  | { kind: 'control-response'; requestId: string; ok: boolean; error?: string; backgrounded?: boolean; fullWindow?: number; autoCompactWindow?: number; breakdown?: ClaudeContextBreakdown; mcpServers?: LiveMcpServer[]; flagDirectories?: string[]; model?: string
      /** The files putting them back would change (see claudeFilesToRestoreLine). */
      filesChanged?: string[]
      /** The permission mode it runs in, as its answer to the hello names it (checked with 2.1.353), as one of its permission choices. */
      permissionMode?: string }
  /**
   * The skills and commands it takes (its bundled skills, the user's, its plugins', its MCP
   * servers'), from its answer to the hello (see claudeInitializeLine and claudeSessionCommands),
   * and again each time they change: it notices one added or removed by itself.
   */
  | { kind: 'commands'; commands: CommandItem[] }
  /** The settings files it leaves out; none once they are all right. */
  | { kind: 'settings-problems'; problems: ClaudeSettingsProblem[] }

const MAX_LINE = 4_000_000

/** Reads one line of the stream. Lines the app has no use for give nothing. */
export function parseClaudeStreamLine(line: string): ClaudeStreamEvent[] {
  if (!line || line.length > MAX_LINE) return []
  const o = recordOfLine(line)
  if (!o) return []
  switch (o.type) {
    case 'system':
      if (o.subtype === 'compact_boundary') return compactedEvent(o)
      if (o.subtype === 'commands_changed' && Array.isArray(o.commands)) return [{ kind: 'commands', commands: claudeSessionCommands(o.commands) }]
      if (o.subtype === 'api_retry') return retryingEvent(o)
      if (o.subtype === 'informational') return modelRefused(o.model_restriction)
      if (o.subtype === 'model_refusal_fallback' || o.subtype === 'model_refusal_no_fallback') return modelFlagged(o)
      if (o.subtype === 'status') return o.parent_tool_use_id ? [] : statusEvent(o)
      return o.subtype === 'init' ? initEvent(o) : claudeTaskSystemEvents(o)
    case 'stream_event':
      return o.parent_tool_use_id ? [] : streamEvent(o.event)
    case 'user':
      return [...(hasToolResult(o) ? [{ kind: 'tools-done' } as const] : []), ...claudeTaskShellFile(o)]
    case 'control_request':
      return controlRequest(o)
    case 'control_cancel_request': {
      const requestId = str(o.request_id)
      return requestId ? [{ kind: 'ask-withdrawn', requestId }] : []
    }
    case 'control_response':
      return controlResponse(o.response)
    case 'result':
      return [turnEnd(o)]
    case 'rate_limit_event':
      return rateLimit(o.rate_limit_info)
    case 'prompt_suggestion':
      return typeof o.suggestion === 'string' && o.suggestion.trim() ? [{ kind: 'prompt-suggestion', text: o.suggestion.trim().slice(0, 500) }] : []
    case 'assistant':
      // Claude Code's own message saying a request failed names why.
      if (o.error === 'authentication_failed' && !o.parent_tool_use_id) return [{ kind: 'sign-in-failed' }]
      // Its message saying why a request failed, which the chat shows.
      if (!o.parent_tool_use_id && typeof o.error === 'string') return [{ kind: 'own-words' }, ...contextEvent(o)]
      return o.parent_tool_use_id ? claudeTaskAgentText(o) : contextEvent(o)
    default:
      return []
  }
}

/**
 * A flagged request, as the Agent SDK types it (SDKModelRefusalFallbackMessage and ...NoFallbackMessage).
 * With the scope `local` only a subagent or a side question moved: the conversation keeps its model.
 */
function modelFlagged(o: Record<string, unknown>): ClaudeStreamEvent[] {
  const from = str(o.original_model)
  if (!from) return []
  if (o.subtype === 'model_refusal_no_fallback') return [{ kind: 'model-unanswered', from }]
  const to = str(o.fallback_model)
  return to && o.scope !== 'local' && o.direction !== 'revert' ? [{ kind: 'model-switched', from, to }] : []
}

/** A model the organization's settings do not allow, as Claude Code says it (checked with 2.1.358). */
function modelRefused(r: unknown): ClaudeStreamEvent[] {
  const asked = isRecord(r) ? str(r.requested_model) : undefined
  const used = isRecord(r) ? str(r.effective_model) : undefined
  return asked ? [{ kind: 'option-refused', vendor: 'claude', option: 'model', asked, ...(used ? { used } : {}) }] : []
}

/**
 * Why Claude Code did not take a change, when settings are why (checked with 2.1.358: "Model "opus"
 * is restricted by your organization's settings. Using claude-opus-5-6 instead.", "Cannot set
 * permission mode to auto: auto mode disabled by settings").
 */
export function claudeChangeRefused(change: { model: string } | { permission: string }, error: string | undefined): Extract<ClaudeStreamEvent, { kind: 'option-refused' }> | null {
  if (!error) return null
  if ('permission' in change) return /disabled by settings/i.test(error) ? { kind: 'option-refused', vendor: 'claude', option: 'permission', asked: change.permission, own: true } : null
  if (!/restricted by your organization/i.test(error)) return null
  const used = /\bUsing (\S+) instead/.exec(error)?.[1]
  return { kind: 'option-refused', vendor: 'claude', option: 'model', asked: change.model, ...(used ? { used } : {}) }
}

/** Whether a user line hands the turn's own tool results back (not a subagent's). */
function hasToolResult(o: Record<string, unknown>): boolean {
  return !o.parent_tool_use_id && isRecord(o.message) && Array.isArray(o.message.content) && o.message.content.some((c) => isRecord(c) && c.type === 'tool_result')
}

function initEvent(o: Record<string, unknown>): ClaudeStreamEvent[] {
  const sessionId = str(o.session_id)
  if (!sessionId) return []
  const commands = Array.isArray(o.slash_commands) ? o.slash_commands.filter((c): c is string => typeof c === 'string') : []
  const event: ClaudeStreamEvent = { kind: 'init', sessionId, slashCommands: commands }
  const model = str(o.model)
  if (model) event.model = model
  const mode = str(o.permissionMode)
  if (mode) event.permissionMode = mode
  const version = str(o.claude_code_version)
  if (version) event.version = version
  return [event]
}

function statusEvent(o: Record<string, unknown>): ClaudeStreamEvent[] {
  const permissionMode = str(o.permissionMode)
  return [...(permissionMode ? [{ kind: 'mode', permissionMode } as const] : []), ...(o.status === 'requesting' ? [{ kind: 'requesting' } as const] : [])]
}

function streamEvent(e: unknown): ClaudeStreamEvent[] {
  if (!isRecord(e)) return []
  if (e.type === 'message_start') {
    const id = isRecord(e.message) ? str(e.message.id) : undefined
    return [id ? { kind: 'message-start', messageId: id } : { kind: 'message-start' }]
  }
  if (e.type !== 'content_block_delta' || !isRecord(e.delta)) return []
  const index = num(e.index) ?? 0
  if (e.delta.type === 'text_delta') {
    const text = str(e.delta.text)
    return text ? [{ kind: 'text-delta', index, text }] : []
  }
  if (e.delta.type === 'thinking_delta') {
    const text = str(e.delta.thinking)
    return text ? [{ kind: 'thinking-delta', index, text }] : []
  }
  return []
}

function controlRequest(o: Record<string, unknown>): ClaudeStreamEvent[] {
  const requestId = str(o.request_id)
  const r = o.request
  if (!requestId || !isRecord(r)) return []
  const unknown: ClaudeStreamEvent = { kind: 'unknown-request', requestId, what: str(r.subtype) ?? '' }
  if (r.subtype === 'elicitation') {
    // Named as the person set it up: `display_name` is what the server calls itself. What else it says the
    // question is about stands with the question.
    const server = str(r.mcp_server_name) ?? 'MCP'
    const said = [str(r.display_name), str(r.title), str(r.description), str(r.message)].filter((part, i, all) => part && all.indexOf(part) === i)
    return [{ kind: 'mcp-ask', requestId, server, ask: mcpAsk({ server, message: said.join('\n'), mode: r.mode, url: r.url, requestedSchema: r.requested_schema }) }]
  }
  if (r.subtype !== 'can_use_tool') return [unknown]
  const toolName = str(r.tool_name)
  const input = isRecord(r.input) ? r.input : {}
  if (!toolName) return [unknown]
  const toolUseId = str(r.tool_use_id)
  const agentId = str(r.agent_id)
  const from = { ...(toolUseId ? { toolUseId } : {}), ...(agentId ? { agentId } : {}) }
  if (toolName === 'ExitPlanMode' && typeof input.plan === 'string') {
    return [{ kind: 'plan', requestId, ...from, input, plan: input.plan }]
  }
  if (toolName === 'AskUserQuestion') {
    const questions = parseAskQuestions(input)
    if (questions.length) return [{ kind: 'question', requestId, ...from, input, questions }]
  }
  const suggestions = Array.isArray(r.permission_suggestions) ? r.permission_suggestions : []
  const browser = browserToolAsk(r)
  return [{ kind: 'permission', requestId, toolName, ...from, input, suggestions, plain: streamPlain(r, toolCardSays(toolName, input)), ...(browser ? { browser } : {}) }]
}

export type LiveMcpState = 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled' | 'unknown'
export interface LiveMcpServer { name: string; state: LiveMcpState; error?: string; scope?: string }

const LIVE_MCP_STATES: readonly string[] = ['connected', 'failed', 'needs-auth', 'pending', 'disabled']

/** A server's name as the CLI gives it, fit to be shown and sent back: one line, not long. */
export function isLiveMcpName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 200 && !/[\u0000-\u001f]/.test(name)
}

/** The servers in its answer to mcp_status; any that do not read are left out. */
export function claudeMcpServers(list: readonly unknown[]): LiveMcpServer[] {
  const out: LiveMcpServer[] = []
  for (const item of list.slice(0, 200)) {
    if (!isRecord(item) || !isLiveMcpName(item.name)) continue
    const status = str(item.status)
    const error = str(item.error)?.replace(/\s+/g, ' ').trim().slice(0, 300)
    const scope = str(item.scope)
    out.push({ name: item.name, state: (status && LIVE_MCP_STATES.includes(status) ? status : 'unknown') as LiveMcpState, ...(error ? { error } : {}), ...(scope ? { scope } : {}) })
  }
  return out
}

export interface ClaudeContextBreakdown {
  used: number
  size: number
  percent: number
  categories: { name: string; tokens: number; deferred: boolean }[]
}

/** The share of the size Claude Code compacts within, as its own screen and /context count it. */
function claudeContextPercent({ used, size }: { used: number; size: number }): number {
  return Math.min(100, Math.round((used / size) * 100))
}

function contextBreakdown(reply: unknown, size: number): ClaudeContextBreakdown | undefined {
  if (!isRecord(reply) || !Array.isArray(reply.categories)) return
  const used = num(reply.totalTokens)
  if (used === undefined || used < 0) return
  const categories: ClaudeContextBreakdown['categories'] = []
  for (const row of reply.categories.slice(0, 100)) {
    if (!isRecord(row)) continue
    const name = str(row.name)?.trim().slice(0, 120)
    const tokens = num(row.tokens)
    if (name && tokens && tokens > 0) categories.push({ name, tokens, deferred: row.isDeferred === true })
  }
  if (!categories.length) return
  categories.sort((a, b) => b.tokens - a.tokens)
  return { used, size, percent: claudeContextPercent({ used, size }), categories }
}

function controlResponse(r: unknown): ClaudeStreamEvent[] {
  if (!isRecord(r)) return []
  const requestId = str(r.request_id)
  if (!requestId) return []
  // Its answer to a hello names what it asked and still waits for (checked with Claude Code
  // 2.1.351): a chat taken up as it runs, which says hello again, asks those again.
  const open = [r.pending_permission_requests, r.pending_elicitation_requests].flatMap((asked) => (Array.isArray(asked) ? asked : [])).flatMap((o) => (isRecord(o) ? controlRequest(o) : []))
  if (r.subtype === 'success') {
    const raw = isRecord(r.response) ? num(r.response.rawMaxTokens) : undefined
    const max = isRecord(r.response) ? num(r.response.maxTokens) : undefined
    const fullWindow = raw && raw > 0 ? raw : undefined
    const size = fullWindow ?? max
    const mcpServers = isRecord(r.response) && Array.isArray(r.response.mcpServers) ? claudeMcpServers(r.response.mcpServers) : undefined
    const within = max && max > 0 ? max : size
    const breakdown = within && within > 0 ? contextBreakdown(r.response, within) : undefined
    const permissionMode = isRecord(r.response) ? streamPermissionMode(r.response.current_permission_mode) : undefined
    const filesChanged = isRecord(r.response) && r.response.canRewind === true && Array.isArray(r.response.filesChanged)
      ? r.response.filesChanged.filter((path): path is string => typeof path === 'string') : undefined
    const flagDirectories = isRecord(r.response) && Array.isArray(r.response.sources) ? flagSettingsDirectories(r.response.sources) : undefined
    // The model a set_model request now runs: an alias is read by the version that runs, so it can be an older one.
    const model = isRecord(r.response) ? str(r.response.model) : undefined
    // Whether a task was moved to the background (see claudeBackgroundTaskLine).
    const backgrounded = isRecord(r.response) && typeof r.response.backgrounded === 'boolean' ? r.response.backgrounded : undefined
    const answered: ClaudeStreamEvent[] = [{
      kind: 'control-response', requestId, ok: true,
      ...(fullWindow || breakdown ? { fullWindow: size } : {}),
      ...(fullWindow && max && max > 0 ? { autoCompactWindow: max } : {}),
      ...(breakdown ? { breakdown } : {}),
      ...(mcpServers ? { mcpServers } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      ...(flagDirectories ? { flagDirectories } : {}),
      ...(filesChanged ? { filesChanged } : {}),
      ...(model ? { model } : {}),
      ...(backgrounded !== undefined ? { backgrounded } : {}),
    }]
    if (isRecord(r.response) && Array.isArray(r.response.commands)) answered.push({ kind: 'commands', commands: claudeSessionCommands(r.response.commands) })
    if (flagDirectories && isRecord(r.response)) answered.push({ kind: 'settings-problems', problems: settingsProblems(Array.isArray(r.response.errors) ? r.response.errors : []) })
    return [...answered, ...open]
  }
  return [{ kind: 'control-response', requestId, ok: false, error: str(r.error) ?? 'Failed' }, ...open]
}

/**
 * The settings files Claude Code leaves out, as `get_settings` answers. One error is enough: checked
 * with 2.1.358, nothing else in that file has effect either. The first one of each file is kept, as
 * the same mistake can be told twice. What an organization manages is not the person's to mend, and
 * other files, such as `.mcp.json`, are not left out as a whole.
 */
function settingsProblems(errors: unknown[]): ClaudeSettingsProblem[] {
  const found = new Map<string, ClaudeSettingsProblem>()
  for (const e of errors) {
    const file = isRecord(e) ? str(e.file) : undefined
    const message = isRecord(e) ? str(e.message) : undefined
    if (!file || !message || found.has(file) || !/(^|[\\/])settings(\.local)?\.json$/.test(file)) continue
    const path = isRecord(e) ? str(e.path) : undefined
    found.set(file, { file, ...(path ? { path } : {}), message: message.slice(0, DESCRIPTION_LIMIT) })
  }
  return [...found.values()]
}

/** At most this many are kept, and so much of each one's description. */
const COMMANDS_LIMIT = 1000
const DESCRIPTION_LIMIT = 1000

/**
 * The commands in Claude Code's answer to the hello: in its stream mode, those that work there,
 * its bundled skills, the user's, its plugins' and its MCP servers' among them. Left out are the
 * names it keeps for itself (`__…`) and those that open a screen of its own (see opensOwnScreen);
 * the app's list of built-in ones (builtInCommands) is offered before these. A skill says what it
 * does in its menu's words when it has them; what is added after a description to say where it
 * comes from (` (user)`) is dropped, as the same skill read from disk has none.
 */
export function claudeSessionCommands(list: readonly unknown[]): CommandItem[] {
  const out: CommandItem[] = []
  for (const c of list) {
    if (out.length >= COMMANDS_LIMIT) break
    if (!isRecord(c)) continue
    const name = str(c.name)?.trim()
    if (!name || name.startsWith('__') || /\s/.test(name) || opensOwnScreen('claude', name)) continue
    let description = str(c.menuDescription) ?? str(c.description)
    const ending = str(c.descriptionEnding)
    if (description && ending && description.endsWith(ending)) description = description.slice(0, -ending.length)
    description = description?.trim().slice(0, DESCRIPTION_LIMIT)
    // A built-in one with no menu of its own is a command; the rest are skills.
    const kind = c.builtin === true && c.menuDescription === undefined ? 'command' : 'skill'
    out.push({ name, ...(description ? { description } : {}), kind })
  }
  return out
}

function turnEnd(o: Record<string, unknown>): ClaudeStreamEvent {
  const subtype = str(o.subtype) ?? 'success'
  const interrupted = str(o.terminal_reason)?.startsWith('aborted') === true
  const event: Extract<ClaudeStreamEvent, { kind: 'turn-end' }> = {
    kind: 'turn-end',
    isError: !interrupted && (o.is_error === true || subtype !== 'success'),
    interrupted,
    subtype,
  }
  const said = event.isError ? str(o.result)?.replace(/\s+/g, ' ').trim().slice(0, 300) : undefined
  if (said) event.error = said
  if (event.isError && o.api_error_status === 429) event.limited = true
  const sessionId = str(o.session_id)
  if (sessionId) event.sessionId = sessionId
  const stopReason = str(o.stop_reason)
  if (stopReason) event.stopReason = stopReason
  const durationMs = num(o.duration_ms)
  if (durationMs !== undefined) event.durationMs = durationMs
  const costUsd = num(o.total_cost_usd)
  if (costUsd !== undefined) event.costUsd = costUsd
  if (isRecord(o.usage)) {
    const input = num(o.usage.input_tokens)
    const output = num(o.usage.output_tokens)
    if (input !== undefined) event.inputTokens = input + (num(o.usage.cache_read_input_tokens) ?? 0) + (num(o.usage.cache_creation_input_tokens) ?? 0)
    if (output !== undefined) event.outputTokens = output
  }
  // The model the turn ran on is not named here: the largest window of those it used stands for it.
  if (isRecord(o.modelUsage)) {
    const windows = Object.values(o.modelUsage).flatMap((m) => (isRecord(m) && num(m.contextWindow) ? [num(m.contextWindow)!] : []))
    if (windows.length) event.contextWindow = Math.max(...windows)
  }
  return event
}

function contextEvent(o: Record<string, unknown>): ClaudeStreamEvent[] {
  if (o.parent_tool_use_id !== null && o.parent_tool_use_id !== undefined) return []
  const m = o.message
  if (!isRecord(m) || !isRecord(m.usage)) return []
  const input = num(m.usage.input_tokens)
  if (input === undefined) return []
  const usedTokens = input + (num(m.usage.cache_read_input_tokens) ?? 0) + (num(m.usage.cache_creation_input_tokens) ?? 0)
  const model = str(m.model)
  // What Claude Code answers itself (to a command such as /usage, or that a request failed) came from no model and fills nothing.
  if (model === '<synthetic>') return []
  return [model ? { kind: 'context', model, usedTokens } : { kind: 'context', usedTokens }]
}

/** The agent's request failed and it tries again: how many times so far, and at most. */
function retryingEvent(o: Record<string, unknown>): ClaudeStreamEvent[] {
  const attempt = num(o.attempt)
  const max = num(o.max_retries)
  return attempt !== undefined && attempt >= 0 ? [{ kind: 'retrying', attempt, ...(max !== undefined && max >= attempt ? { max } : {}) }] : []
}

function compactedEvent(o: Record<string, unknown>): ClaudeStreamEvent[] {
  if (o.parent_tool_use_id) return []
  const left = isRecord(o.compact_metadata) ? num(o.compact_metadata.post_tokens) : undefined
  return left === undefined ? [] : [{ kind: 'context', usedTokens: left, compacted: true }]
}

function rateLimit(info: unknown): ClaudeStreamEvent[] {
  if (!isRecord(info)) return []
  const status = str(info.status)
  if (!status) return []
  const event: Extract<ClaudeStreamEvent, { kind: 'rate-limit' }> = { kind: 'rate-limit', status, windows: [] }
  const window = str(info.rateLimitType)
  if (window) event.window = window
  const resetsAt = num(info.resetsAt)
  if (resetsAt !== undefined) event.resetsAt = resetsAt * 1000
  const windows = info.unifiedWindows
  if (window && isRecord(windows) && isRecord(windows[window])) {
    const utilization = num(windows[window].utilization)
    if (utilization !== undefined) event.utilization = utilization
  }
  if (isRecord(windows)) {
    for (const [key, w] of Object.entries(windows)) {
      const utilization = isRecord(w) ? num(w.utilization) : undefined
      if (!/^[a-z_]{1,40}$/.test(key) || utilization === undefined) continue
      const at = num((w as Record<string, unknown>).resetsAt)
      event.windows.push(at === undefined ? { key, utilization } : { key, utilization, resetsAt: at * 1000 })
    }
  }
  return [event]
}

/**
 * Splits a process's output into lines. Output comes in chunks that do not end where lines
 * do, so the unfinished end is kept for the next chunk. A line that never ends is dropped once
 * it passes the limit, so a stuck stream cannot grow the buffer without bound.
 */
export class JsonLineSplitter {
  private rest = ''
  private skipping = false

  private readonly overlong?: string

  constructor(overlong?: string) {
    this.overlong = overlong
  }
  push(chunk: string): string[] {
    if (this.skipping) {
      const end = chunk.indexOf('\n')
      if (end < 0) return []
      chunk = chunk.slice(end + 1)
      this.skipping = false
    }
    const parts = (this.rest + chunk).split('\n')
    this.rest = parts.pop() ?? ''
    if (this.rest.length > MAX_LINE) {
      this.rest = ''
      this.skipping = true
      if (this.overlong) parts.push(this.overlong)
    }
    return parts.map((part) => {
      if (part.length > MAX_LINE && this.overlong) return this.overlong
      return part.endsWith('\r') ? part.slice(0, -1) : part
    }).filter((part) => part.trim() !== '')
  }
}

/**
 * The status event a stream event stands for, in the shape the hooks report. The hooks leave some
 * out: a turn that ends in an error reports no `Stop`, and an interrupted turn reports nothing at
 * all. And an administrator's settings may turn every hook off (`disableAllHooks`,
 * `allowManagedHooksOnly`), so what tells that a turn goes on, or waits for the person, is read here
 * too. What the hook also gives does not change the status twice.
 */
export function claudeStreamStatusEvent(event: ClaudeStreamEvent): AgentHookEvent | null {
  if (event.kind === 'turn-end') return { name: event.interrupted ? 'Interrupt' : event.isError ? 'StopFailure' : 'Stop' }
  if (event.kind === 'question' || event.kind === 'plan') return { name: 'Notification', notificationType: 'elicitation_dialog' }
  // Not one about the browser tab, which the app may answer itself.
  if (event.kind === 'permission') return event.toolName.startsWith('mcp__oyakata__browser_') ? null : { name: 'PermissionRequest', ...(event.agentId ? { agentId: event.agentId } : {}) }
  if (event.kind === 'requesting' || event.kind === 'message-start') return { name: TURN_GOES_ON }
  return null
}

/**
 * Reads the status events of one chat, event by event. Claude Code says `init` as each turn begins,
 * one it starts itself included, and a result as it ends (checked with 2.1.358). What it asks its
 * model between two turns, as for the next message it predicts, is not a turn: no end would follow.
 */
export function claudeStreamStatusReader(): (event: ClaudeStreamEvent) => AgentHookEvent | null {
  let inTurn = false
  return (event) => {
    if (event.kind === 'init') inTurn = true
    if (event.kind === 'turn-end') inTurn = false
    const status = claudeStreamStatusEvent(event)
    return status?.name === TURN_GOES_ON && !inTurn ? null : status
  }
}

// --- What the app sends ---

export interface ClaudeStreamStart {
  /** The settings file with the app's hooks (`claudeHookSettings`). */
  settingsFile?: string
  /** The MCP servers file the app adds for this session (see `claudeSecretServer`), beside the user's own. */
  mcpConfigFile?: string
  /** The app's plugin with its guide to the `oyakata` command (see agentGuide.ts), for this session only. */
  pluginDir?: string
  /** Continues this conversation. */
  resume?: string
  /** Starts a new conversation with this ID. With `resume`, only for a copy (`forkSession`). */
  sessionId?: string
  /**
   * Goes on in a copy of `resume`'s conversation (with `sessionId` as its ID), up to the record
   * `forkAt` when it is given, rather than in that conversation itself.
   */
  forkSession?: { at?: string }
  /** The file with `resume`'s conversation, for as long as it has no record there of its own (see Session.carried and claudeCarriedStart). */
  carried?: string
  options?: LaunchOptions
  /** Codex: with no permission in `options`, a new conversation in a trusted folder begins as a workspace (see Session.workspaceIfTrusted). */
  workspaceIfTrusted?: true
  /** Has it write what it thinks as a summary, which its conversation file keeps (see claudeShowsThinking). */
  showThinking?: boolean
  /** Has it say what it predicts the person sends next (see claudeOffersSuggestions). */
  promptSuggestions?: boolean
}

/** The first Claude Code to take `--thinking-display`. */
const THINKING_DISPLAY_SINCE = [2, 1, 94] as const

/**
 * Whether the Claude Code that printed this (`claude --version`, "2.1.333 (Claude Code)") can write
 * what it thinks: without the option it keeps its thoughts with no text. An older one would refuse
 * the option and not start, so one whose version is not known is not given it.
 */
export function claudeShowsThinking(versionOutput: string | null | undefined): boolean {
  return claudeAtLeast(versionOutput, THINKING_DISPLAY_SINCE)
}

/** The first Claude Code seen to name the display "updates" in its conversation file. */
const UPDATES_SINCE = [2, 1, 299] as const

/**
 * Whether this Claude Code (as above) tells the person how the work goes when it is not asked for its
 * thoughts, and names that display in its conversation file. Its display can then be changed as it runs
 * (see claudeThinkingDisplayLine). One before it, or whose version is not known, is never sent that
 * change: it could take the request for one that turns its thinking off.
 */
export function claudeTellsUpdates(versionOutput: string | null | undefined): boolean {
  return claudeAtLeast(versionOutput, UPDATES_SINCE)
}

/** The first Claude Code to take `--prompt-suggestions`. */
const PROMPT_SUGGESTIONS_SINCE = [2, 1, 248] as const

/** Whether this Claude Code (as above) can predict the next message; one whose version is not known is not asked. */
export function claudeOffersSuggestions(versionOutput: string | null | undefined): boolean {
  return claudeAtLeast(versionOutput, PROMPT_SUGGESTIONS_SINCE)
}

function claudeAtLeast(versionOutput: string | null | undefined, since: readonly [number, number, number]): boolean {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(versionOutput ?? '')
  if (!m) return false
  const have = [Number(m[1]), Number(m[2]), Number(m[3])]
  for (let i = 0; i < 3; i++) if (have[i] !== since[i]) return have[i]! > since[i]!
  return true
}

/**
 * Whether the command set for Claude Code starts Claude Code itself (`claude`, or a path to it),
 * which may be asked its version. A command of the user's own (a wrapper, a script) is started
 * only to run a session, never once more on the side.
 */
export function isClaudeProgram(command: string): boolean {
  const first = commandWords(command.trim() || 'claude')[0] ?? ''
  return /^claude(\.exe|\.cmd)?$/i.test(first.split(/[\\/]/).pop() ?? '')
}

/**
 * Arguments for `claude`, as separate strings for a process started without a shell. The
 * permission prompt tool is `stdio` so that the questions the user has to answer reach the
 * app; without it, Claude Code leaves AskUserQuestion out of its tools.
 */
export function claudeStreamArgs(start: ClaudeStreamStart): string[] {
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio',
  ]
  if (start.settingsFile) args.push('--settings', start.settingsFile)
  if (start.mcpConfigFile) args.push('--mcp-config', start.mcpConfigFile)
  if (start.showThinking) args.push('--thinking-display', 'summarized')
  // After a turn it predicts the next message and says it (`prompt_suggestion`).
  if (start.promptSuggestions) args.push('--prompt-suggestions')
  if (start.pluginDir) args.push('--plugin-dir', start.pluginDir)
  if (start.resume) {
    args.push('--resume', start.resume)
    if (start.forkSession) {
      if (start.forkSession.at) args.push('--resume-session-at', start.forkSession.at)
      args.push('--fork-session')
      if (start.sessionId) args.push('--session-id', start.sessionId)
    }
  } else if (start.sessionId) args.push('--session-id', start.sessionId)
  args.push(...launchOptionArgv('claude', start.options))
  return args
}

/**
 * Arguments to answer side questions: a copy of the conversation, given no tools, MCP servers or
 * slash commands and saved nowhere, that takes one question after another on standard input.
 */
export function claudeSideQuestionArgs(conversation: string, model?: string): string[] {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--resume', conversation, '--fork-session', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--disable-slash-commands']
  if (isValidOptionValue(model)) args.push('--model', model)
  return args
}

/** What a line a copy printed says of its side question: the answer, that there is none, or nothing (null: it goes on). */
export function claudeSideAnswer(line: string): { ok: true; answer: string } | { ok: false } | null {
  let value: unknown
  try { value = JSON.parse(line) } catch { return null }
  const result = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  if (result.type !== 'result') return null
  const answer = typeof result.result === 'string' ? result.result.trim() : ''
  return result.is_error === true || !answer ? { ok: false } : { ok: true, answer }
}

const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/

/** A message from the user, with any pasted images (as data URLs) before the text. */
export function claudeUserMessageLine(text: string, images: readonly string[] = []): string {
  const content: Record<string, unknown>[] = []
  for (const url of images) {
    const m = IMAGE_DATA_URL.exec(url)
    if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } })
  }
  if (text) content.push({ type: 'text', text })
  return JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
}

const controlLine = (requestId: string, request: Record<string, unknown>): string =>
  JSON.stringify({ type: 'control_request', request_id: requestId, request })

/** Says hello; Claude Code answers with the commands, models and account it has. */
// It says it shows a Stop for each background task (see ChatTasks): a Stop of the turn then leaves them running.
export const claudeInitializeLine = (requestId: string): string => controlLine(requestId, { subtype: 'initialize', perTaskStopAffordance: true })
/** Stops the turn, as Esc does in the terminal. */
export const claudeInterruptLine = (requestId: string): string => controlLine(requestId, { subtype: 'interrupt' })
/** Asks how full the context is, as /context does. */
export const claudeContextUsageLine = (requestId: string): string => controlLine(requestId, { subtype: 'get_context_usage' })
export const claudeSetPermissionModeLine = (requestId: string, mode: string): string =>
  controlLine(requestId, { subtype: 'set_permission_mode', mode })
/**
 * Has it write its thoughts as summaries from here on, or (false) go back to what it does by itself:
 * telling how the work goes, its thoughts kept with no text. How much it thinks stays as it is.
 */
export const claudeThinkingDisplayLine = (requestId: string, summaries: boolean): string =>
  controlLine(requestId, { subtype: 'set_max_thinking_tokens', thinking_display: summaries ? 'summarized' : null })
/**
 * Its MCP servers as it runs, asked and changed through its stream's own requests (the Agent SDK's
 * mcpServerStatus, reconnectMcpServer and toggleMcpServer).
 */
export const claudeMcpStatusLine = (requestId: string): string => controlLine(requestId, { subtype: 'mcp_status' })
export const claudeMcpReconnectLine = (requestId: string, serverName: string): string => controlLine(requestId, { subtype: 'mcp_reconnect', serverName })
export const claudeMcpToggleLine = (requestId: string, serverName: string, enabled: boolean): string => controlLine(requestId, { subtype: 'mcp_toggle', serverName, enabled })
/**
 * Asks which files putting them back to before the user's message `messageId` would change, and
 * changes none (checked with 2.1.358). These are the files its edits ever touched in the conversation
 * that are not now as they were then, whoever changed them since.
 */
export const claudeFilesToRestoreLine = (requestId: string, messageId: string): string =>
  controlLine(requestId, { subtype: 'rewind_files', user_message_id: messageId, dry_run: true })
/** The settings it runs with, each source apart. */
export const claudeGetSettingsLine = (requestId: string): string => controlLine(requestId, { subtype: 'get_settings' })
/** Has it look for skills and commands anew. One it finds is told as `commands_changed`, before the answer; checked with 2.1.358, before the first turn it does not look by itself. */
export const claudeReloadSkillsLine = (requestId: string): string => controlLine(requestId, { subtype: 'reload_skills' })
/**
 * Lets a running session work in more folders (there is no `/add-dir` in the stream mode). It holds
 * until the process ends, and the whole `permissions` of an earlier call is replaced, so every
 * folder is named each time (see `flagDirectories`).
 */
export const claudeAddDirectoriesLine = (requestId: string, directories: string[]): string =>
  controlLine(requestId, { subtype: 'apply_flag_settings', settings: { permissions: { additionalDirectories: directories } } })

/** The folders the flag settings (those it was started with, and those added since) let it work in. */
function flagSettingsDirectories(sources: unknown[]): string[] {
  const flags = sources.find((s) => isRecord(s) && s.source === 'flagSettings')
  const settings = isRecord(flags) && isRecord(flags.settings) ? flags.settings : undefined
  const list = settings && isRecord(settings.permissions) ? settings.permissions.additionalDirectories : undefined
  return Array.isArray(list) ? list.filter((d): d is string => typeof d === 'string') : []
}

const controlAnswer = (requestId: string, response: Record<string, unknown>): string =>
  JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })

/**
 * The user's answers to a question. Claude Code takes them as the question's text mapped to the
 * chosen labels (several joined with ", "), with the user's own words in place of a label.
 */
export function claudeQuestionAnswerLine(
  event: Extract<ClaudeStreamEvent, { kind: 'question' }>,
  selections: readonly AskSelection[],
): string {
  const answers: Record<string, string> = {}
  event.questions.forEach((q, i) => {
    const s = selections[i]
    if (!s) return
    const chosen = s.indices.map((n) => q.options[n]?.label).filter((l): l is string => !!l)
    if (s.other?.trim()) chosen.push(s.other.trim())
    if (chosen.length) answers[q.question] = chosen.join(', ')
  })
  return controlAnswer(event.requestId, { behavior: 'allow', updatedInput: { ...event.input, answers } })
}

/** Allows one use of a tool, as it was asked. */
export function claudeAllowLine(requestId: string, input: Record<string, unknown>): string {
  return controlAnswer(requestId, { behavior: 'allow', updatedInput: input })
}

/** Declines a question or a tool, with a message Claude Code passes on to the model. */
export function claudeDenyLine(requestId: string, message: string): string {
  return controlAnswer(requestId, { behavior: 'deny', message })
}

/**
 * Lets go of a request the app does not know, which Claude Code would wait on for ever. Null for a dialog:
 * Claude Code asks that a client leaves one it did not offer to show, and ends it by itself in time.
 */
export function claudeUnknownRequestLine(requestId: string, what: string): string | null {
  if (what === 'request_user_dialog') return null
  return JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: `Oyakata does not answer ${what || 'this request'}` } })
}

/**
 * Whether a request an agent sends its app is a question to the person. The rest is work for the app itself,
 * sent only to one that offers to do it: files and terminals (ACP), and tools, sign-in and hooks of the app's own.
 */
export function asksThePerson(what: string): boolean {
  return !/^(fs|terminal|mcp|account|attestation)\//.test(what) && !['item/tool/call', 'hook_callback', 'mcp_message'].includes(what)
}

/** The person's answer to an MCP server; none: set aside. */
export function claudeMcpAnswerLine(requestId: string, ask: McpAsk | null, answer: McpAnswer | null): string {
  return controlAnswer(requestId, ask ? mcpAnswerResult(ask, answer) : { action: 'cancel' })
}

// --- The reply as it is being written ---

/**
 * The text of the reply being written, from the stream, until the conversation file has it.
 * Claude Code writes a reply's text to the file once the text is complete, so the chat shows
 * this in the meantime, where the reply will be.
 */
export interface StreamingReply {
  /** The reply's ID (`msg_…`), which its lines in the conversation file carry too. */
  messageId?: string
  /** When it began (ms), when its agent says. */
  at?: number
  /** Its text blocks by their index in the reply, in order. */
  blocks: { index: number; text: string }[]
  compactingSince?: number
  compactionError?: string
  /** The agent rests in its turn, for as long as it said when it knows (until it goes on or the turn ends). */
  resting?: { durationMs?: number }
  /** A request failed and the agent tries again, until a reply starts or the turn ends. */
  retrying?: { attempt: number; max?: number }
  /** Requests were allowed for full access chosen during the turn (see codex-allowed): kept past its end. */
  allowed?: true
  /** The turn has ended: the text stays until the conversation's file has written it (see streamingReplyText). */
  ended?: true
}

export const NO_STREAMING_REPLY: StreamingReply = { blocks: [] }

/** What of the turn's state outlives a new reply and the turn's end. */
const lasting = (prev: StreamingReply): Pick<StreamingReply, 'allowed'> => (prev.allowed ? { allowed: true } : {})

/** A reply's text is long, but never without bound: past this, the rest waits for the file. */
export const STREAMING_REPLY_LIMIT = 200_000

/**
 * Follows the stream: a new reply starts afresh. The end of the turn keeps what was written, which
 * the file has not caught up with yet (taken away at once, the chat jumped as it went and came
 * back); a turn stopped clears it.
 */
export function reduceStreamingReply(prev: StreamingReply, event: ClaudeStreamEvent): StreamingReply {
  switch (event.kind) {
    case 'compaction':
      return { blocks: [], compactingSince: event.startedAt, ...lasting(prev) }
    case 'compaction-failed':
      return { blocks: prev.blocks, messageId: prev.messageId, compactionError: event.message, ...lasting(prev) }
    case 'message-start':
      return event.messageId ? { messageId: event.messageId, ...(event.at !== undefined ? { at: event.at } : {}), blocks: [], ...lasting(prev) } : { blocks: [], ...lasting(prev) }
    case 'reply-cut':
      return prev.blocks.length ? { ...prev, blocks: [] } : prev
    case 'turn-end':
      if (!event.interrupted && !event.isError && prev.messageId && prev.blocks.some((b) => b.text.trim())) return { messageId: prev.messageId, blocks: prev.blocks, ended: true, ...lasting(prev) }
      return prev.allowed ? { blocks: [], allowed: true } : NO_STREAMING_REPLY
    case 'retried': {
      if (!prev.retrying) return prev
      const { retrying: _done, ...rest } = prev
      return !rest.blocks.length && Object.keys(rest).length === 1 ? NO_STREAMING_REPLY : rest
    }
    case 'retrying':
      return { ...prev, retrying: { attempt: event.attempt, ...(event.max !== undefined ? { max: event.max } : {}) } }
    case 'resting': {
      if (event.on) return { ...prev, resting: event.durationMs !== undefined ? { durationMs: event.durationMs } : {} }
      if (!prev.resting) return prev
      const next: StreamingReply = { ...prev }
      delete next.resting
      return !next.blocks.length && Object.keys(next).length === 1 ? NO_STREAMING_REPLY : next
    }
    case 'codex-allowed': {
      if (event.on) return prev.allowed ? prev : { ...prev, allowed: true }
      if (!prev.allowed) return prev
      const next: StreamingReply = { ...prev }
      delete next.allowed
      return !next.blocks.length && Object.keys(next).length === 1 ? NO_STREAMING_REPLY : next
    }
    case 'text-delta': {
      const at = prev.blocks.findIndex((b) => b.index === event.index)
      const was = at >= 0 ? prev.blocks[at]!.text : ''
      if (was.length >= STREAMING_REPLY_LIMIT) return prev
      const block = { index: event.index, text: (was + event.text).slice(0, STREAMING_REPLY_LIMIT) }
      const blocks = at >= 0 ? prev.blocks.map((b, i) => (i === at ? block : b)) : [...prev.blocks, block].sort((a, b) => a.index - b.index)
      const { retrying: _retried, ...rest } = prev
      return { ...rest, blocks }
    }
    default:
      return prev
  }
}

/**
 * The streamed text still to show beside the chat's items: a block is left out once the file
 * has written the same reply's text that it is the start of.
 */
export function streamingReplyText(reply: StreamingReply, items: readonly ChatItem[]): string[] {
  const shown = reply.blocks.filter((b) => b.text.trim())
  if (!shown.length) return []
  // A Codex plan can arrive in the file without the streamed item's ID.
  // Only the latest item may replace it, and only with the same complete body.
  const last = items.at(-1)
  if (last?.kind === 'text' && last.codexPlan && shown.length === 1 && last.text.trim() === shown[0]?.text.trim()) return []
  const recorded = reply.messageId ? items.flatMap((i) => (i.kind === 'text' && i.messageId === reply.messageId ? [i.text] : [])) : []
  return shown.filter((b) => !recorded.some((t) => t.startsWith(b.text.trimEnd()))).map((b) => b.text)
}

/** What there was of a reply cut short (see reply-cut), kept by the app to be shown in its place. */
export interface CutReply {
  threadId: string
  turnId?: string
  /** When the reply began (ms). */
  at: number
  item: ChatText
}

/** Takes what a reply had when it was cut; null when nothing was written yet. */
export function cutReply(reply: StreamingReply, event: Extract<ClaudeStreamEvent, { kind: 'reply-cut' }>): CutReply | null {
  const text = reply.blocks.map((b) => b.text).join('\n\n')
  if (!reply.messageId || reply.at === undefined || !text.trim()) return null
  return {
    threadId: event.threadId,
    ...(event.turnId ? { turnId: event.turnId } : {}),
    at: reply.at,
    item: { kind: 'text', id: `cut:${reply.messageId}`, text, messageId: reply.messageId },
  }
}

/**
 * The conversation with the replies cut short put back where they were: before the message that
 * cut them, or before the word that their turn was interrupted. One the file has after all (by its
 * ID, or a reply there that begins with the same words) is left out, as is one from before what is
 * loaded of a long conversation. The message its turn began with is never the one that cut it, though
 * its time can be the reply's own: the two are told by two clocks when Codex does not say when it began.
 */
export function withCutReplies(items: readonly ChatItem[], cuts: readonly CutReply[]): readonly ChatItem[] {
  let out = items
  for (const cut of cuts) {
    if (out.some((i) => i.kind === 'text' && i.messageId === cut.item.messageId)) continue
    const own = cut.turnId === undefined ? -1 : out.findIndex((i) => i.kind === 'user' && i.codexTurnId === cut.turnId)
    const next = out.findIndex((i, n) => (i.kind === 'user' && n > own && i.at !== undefined && (own < 0 ? i.at > cut.at : i.at >= cut.at)) || (i.kind === 'notice' && cut.turnId !== undefined && i.id === cut.turnId))
    if (next === 0 || !out.length) continue
    let recorded = false
    for (let i = (next < 0 ? out.length : next) - 1; i >= 0 && !recorded; i--) {
      const item = out[i]!
      if (item.kind === 'user') break
      recorded = item.kind === 'text' && item.text.startsWith(cut.item.text.trimEnd())
    }
    if (recorded) continue
    out = next < 0 ? [...out, cut.item] : [...out.slice(0, next), cut.item, ...out.slice(next)]
  }
  return out
}

/**
 * The user's answer to the agent's plan: go ahead (in the permission mode chosen, such as
 * `acceptEdits`), or keep planning with what should change.
 */
export function claudePlanAnswerLine(
  event: Extract<ClaudeStreamEvent, { kind: 'plan' }>,
  answer: { approve: true; mode?: string } | { approve: false; feedback: string },
): string {
  if (!answer.approve) return claudeDenyLine(event.requestId, answer.feedback.trim() || 'Keep planning.')
  const mode = answer.mode && /^[A-Za-z]{1,40}$/.test(answer.mode) ? answer.mode : undefined
  return controlAnswer(event.requestId, {
    behavior: 'allow',
    updatedInput: event.input,
    ...(mode ? { updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }] } : {}),
  })
}

// --- Which sessions run this way ---

/**
 * Whether a session runs Claude Code in its stream mode: a Claude session started as a chat with
 * no terminal (`chatOnly`). Any other runs in a terminal, which its chat view reads.
 */
export function usesClaudeStream(session: Pick<Session, 'vendor' | 'chatOnly'>): boolean {
  return session.vendor === 'claude' && session.chatOnly === true
}

/** How one with a carried conversation starts while that has no record of its own there: in a copy of the file, under the ID it has already. */
export function claudeCarriedStart(start: ClaudeStreamStart & { carried: string }): ClaudeStreamStart {
  const { carried, resume, ...rest } = start
  return { ...rest, resume: carried, forkSession: start.forkSession ?? {}, ...(start.sessionId ?? resume ? { sessionId: start.sessionId ?? resume } : {}) }
}

/**
 * How a stream-mode session starts: continuing its conversation, or a new one with an ID given
 * now (so the conversation is known before its first hook reports it).
 */
export function claudeStreamPlan(session: Session, newId: string): { start: ClaudeStreamStart; resumed: boolean; assignedId?: string } {
  const options = startLaunchOptions(session)
  // One cleared here is not resumed, and is kept until the new one's first hook names it (see markCleared).
  if (session.clearedAt) return { start: options ? { options } : {}, resumed: false }
  const id = isValidVendorSessionId(session.vendorSessionId) ? session.vendorSessionId : undefined
  const carried = session.carried ? { carried: session.carried } : {}
  if (id) return { start: { resume: id, ...carried, ...(options ? { options } : {}) }, resumed: true }
  if (!isValidVendorSessionId(newId)) return { start: options ? { options } : {}, resumed: false }
  // Taken back to before one of its messages (see rewindConversation): a copy, given its ID now.
  if (session.vendor === 'claude' && isValidVendorSessionId(session.forkOf)) {
    const forkSession = isValidVendorSessionId(session.forkAt) ? { at: session.forkAt } : {}
    return { start: { resume: session.forkOf, forkSession, sessionId: newId, ...carried, ...(options ? { options } : {}) }, resumed: false, assignedId: newId }
  }
  return { start: { sessionId: newId, ...(options ? { options } : {}) }, resumed: false, assignedId: newId }
}

// Claude Code gives up a resume into a worktree it could not check just then (on a busy computer,
// say), keeps the conversation as it was, and says to run it again.
const RESUME_NOT_CHECKED = /could not verify worktree .+ for this resume, so the resume was aborted/
const RESUME_AGAIN_MS = [5_000, 15_000, 45_000, 120_000, 300_000]

/**
 * How long to wait before starting a chat again after its process ended saying `error`, having
 * done so `tries` times in a row; null: it is not started again.
 */
export function claudeResumeAgainMs(error: string | undefined, tries: number): number | null {
  return error && RESUME_NOT_CHECKED.test(error) ? (RESUME_AGAIN_MS[tries] ?? null) : null
}

// --- Asked in the stream, answered from the chat ---

/** What the stream asks the user, as the chat's approvals show it. */
export type ClaudeStreamAsk = Extract<ClaudeStreamEvent, { kind: 'question' | 'plan' | 'permission' }>

/** The chat's approval for something the stream asks. */
export function claudeStreamApproval(id: string, sessionId: string, ask: ClaudeStreamAsk): ApprovalRequest | null {
  const toolName = ask.kind === 'question' ? 'AskUserQuestion' : ask.kind === 'plan' ? 'ExitPlanMode' : ask.toolName
  const suggestions = ask.kind === 'permission' ? ask.suggestions : []
  const request = parsePermissionRequest(id, sessionId, { tool_name: toolName, tool_input: ask.input, permission_suggestions: suggestions })
  if (!request) return null
  const { plainYes: _, plainWhere: __, ...rest } = request
  return { ...rest, answerInTerminal: false, viaStream: true, ...(ask.kind === 'permission' ? ask.plain : {}) }
}

/**
 * What the agent is told of something it asked that ended with no answer. It must not read as the
 * user's no: an agent told so gives up work the user never refused.
 */
export const CLAUDE_NOT_ANSWERED = 'Nobody answered this in Oyakata before the turn or the session ended, so it did not go ahead. The user did not decline it. Ask again if it is still needed.'

/** The mode a plan is approved in. The looser two only as offered for this one (see ApprovalRequest.planMode); without that, asking each time. */
const planApprovedIn = (request: ApprovalRequest, mode: string | undefined): string | undefined =>
  (mode === 'auto' || mode === 'bypassPermissions') && mode !== request.planMode ? 'default' : mode

/** The line that gives the user's answer back to the stream. No answer allows nothing, and says that nobody answered. */
export function claudeStreamAnswerLine(ask: ClaudeStreamAsk, request: ApprovalRequest, answer: ApprovalAnswer | null): string {
  if (!answer) return claudeDenyLine(ask.requestId, CLAUDE_NOT_ANSWERED)
  if (answer.behavior === 'deny') return claudeDenyLine(ask.requestId, denialMessage(ask.kind === 'permission' ? answer.reason : undefined))
  if (ask.kind === 'question') {
    return answer.behavior === 'answer' ? claudeQuestionAnswerLine(ask, answer.selections) : claudeDenyLine(ask.requestId, 'The user did not answer.')
  }
  if (ask.kind === 'plan') {
    if (answer.behavior !== 'plan') return claudeDenyLine(ask.requestId, 'Keep planning.')
    const mode = answer.approve ? planApprovedIn(request, answer.mode) : undefined
    return claudePlanAnswerLine(ask, answer.approve ? { approve: true, ...(mode ? { mode } : {}) } : { approve: false, feedback: answer.feedback })
  }
  if (answer.behavior !== 'allow') return claudeDenyLine(ask.requestId, denialMessage())
  const picked = answer.suggestion === undefined ? undefined : request.suggestions[answer.suggestion]
  return controlAnswer(ask.requestId, { behavior: 'allow', updatedInput: ask.input, ...(picked ? { updatedPermissions: [picked.update] } : {}) })
}

/**
 * The permission mode an answer puts the session in, as one of its permission choices: a plan
 * approved in a mode, or one of the agent's suggestions that sets the mode ("Yes, and auto-accept
 * edits"). Undefined when the answer leaves the mode as it is.
 */
export function claudeStreamAnswerMode(ask: ClaudeStreamAsk, request: ApprovalRequest, answer: ApprovalAnswer | null): string | undefined {
  let mode: unknown
  if (ask.kind === 'plan' && answer?.behavior === 'plan' && answer.approve) mode = planApprovedIn(request, answer.mode)
  else if (ask.kind === 'permission' && answer?.behavior === 'allow' && answer.suggestion !== undefined) {
    const update = request.suggestions[answer.suggestion]?.update
    if (update?.type === 'setMode') mode = update.mode
  }
  // As the answer line takes it (see claudePlanAnswerLine).
  return typeof mode === 'string' && /^[A-Za-z]{1,40}$/.test(mode) ? claudePermissionFromHook(mode) : undefined
}

// --- What a terminal's status line would say ---

/** What the stream has said so far of the session's model and context. */
export interface ClaudeStreamStatus {
  model?: string
  usedTokens?: number
  /** `usedTokens` is what a compaction left, not yet counted by a reply. */
  compacted?: true
  contextWindow?: number
  /** The full window reported by get_context_usage takes precedence over the model's default. */
  fullWindow?: number
  /** The window the context is compacted at, which can be smaller than the model's. */
  autoCompactWindow?: number
  /** The model of its last reply, as the reply names it (the start of a turn may name it differently). */
  repliedModel?: string
}

/**
 * The stream mode runs no status line, which tells the app a session's model, how full its
 * context is and the plan's usage limits. This makes what the status line would have passed in
 * from what the stream says, so the app reads it the same way (see agentInfo.ts and usage.ts).
 * Null when the event says nothing new.
 */
export function claudeStreamStatusLine(status: ClaudeStreamStatus, event: ClaudeStreamEvent): { status: ClaudeStreamStatus; payload: Record<string, unknown> | null } {
  let next = status
  if (event.kind === 'init' && event.model) next = { ...status, model: event.model }
  else if (event.kind === 'context') {
    next = { ...status, usedTokens: event.usedTokens, compacted: event.compacted }
    if (event.model && event.model !== status.repliedModel) {
      next.fullWindow = undefined
      next.autoCompactWindow = undefined
    }
    if (event.model) next.model = next.repliedModel = event.model
  } else if (event.kind === 'control-response' && event.fullWindow) {
    next = { ...status, fullWindow: event.fullWindow, autoCompactWindow: event.autoCompactWindow ?? status.autoCompactWindow }
  } else if (event.kind === 'turn-end' && event.contextWindow) next = { ...status, contextWindow: event.contextWindow }
  else if (event.kind === 'rate-limit') {
    if (!event.windows.length) return { status, payload: null }
    const limits: Record<string, unknown> = {}
    for (const w of event.windows) limits[w.key] = { used_percentage: w.utilization * 100, ...(w.resetsAt ? { resets_at: Math.round(w.resetsAt / 1000) } : {}) }
    return { status, payload: { rate_limits: limits } }
  } else return { status, payload: null }
  if (next === status) return { status, payload: null }
  const payload: Record<string, unknown> = {}
  if (next.model) payload.model = { id: next.model }
  const size = next.fullWindow ?? next.contextWindow
  if (next.usedTokens !== undefined && size) {
    // A single limit only sizes the ring. For session send --compact, keep the known threshold
    // or the model window. Until either is known, the display alone must not trigger compaction.
    const sendWindow = next.autoCompactWindow ?? next.contextWindow
    const share = next.fullWindow ? { used_percentage: sendWindow ? (next.usedTokens / sendWindow) * 100 : 0 } : {}
    payload.context_window = { context_window_size: size, auto_compact_window: next.autoCompactWindow ?? size, current_usage: { input_tokens: next.usedTokens }, ...share, ...(next.compacted ? { compacted: true } : {}) }
  }
  return { status: next, payload: Object.keys(payload).length ? payload : null }
}

// --- Changing a running session's options ---

/**
 * What of a change to a stream-mode session's options can go to it as it runs (`set_model`,
 * `set_permission_mode`), so it is not started again. Null when something else changed (the
 * effort, fast mode), which Claude Code takes only when it starts.
 * `model: null` goes back to the default model.
 */
export function claudeStreamLiveChange(before: LaunchOptions | undefined, after: LaunchOptions | undefined): { model?: string | null; permission?: string } | null {
  const a = before ?? {}
  const b = after ?? {}
  if ((a.effort ?? '') !== (b.effort ?? '') || a.fast !== b.fast) return null
  const change: { model?: string | null; permission?: string } = {}
  if ((a.model ?? '') !== (b.model ?? '')) change.model = b.model ?? null
  // Unset is Claude Code's own default mode, which it takes as `default`.
  if ((a.permission ?? '') !== (b.permission ?? '')) change.permission = b.permission ?? 'default'
  return change
}

/** The lines that make the change, in order. */
export function claudeStreamLiveChangeLines(change: { model?: string | null; permission?: string }, nextId: () => string): string[] {
  const lines: string[] = []
  if (change.model !== undefined) lines.push(JSON.stringify({ type: 'control_request', request_id: nextId(), request: { subtype: 'set_model', ...(change.model ? { model: change.model } : {}) } }))
  if (change.permission && /^[A-Za-z]{1,40}$/.test(change.permission)) lines.push(claudeSetPermissionModeLine(nextId(), change.permission))
  return lines
}

/**
 * Whether a session runs as a chat with no terminal: Claude Code in its stream mode, Codex through
 * its app-server (codexAppServer.ts), or an agent over ACP (acp.ts).
 */
export function runsChatOnly(session: Pick<Session, 'vendor' | 'chatOnly'>): boolean {
  return session.chatOnly === true && (vendorSupports(session.vendor, 'chat') || acpAgentArgs(session.vendor) !== null)
}

/**
 * The largest picture sent inside a message where the app puts the picture itself in it: Claude
 * Code in its stream mode and agents over ACP. A larger one is named by its path at the top of the
 * message for the agent to open, rather than slow the session with it. A terminal and Codex's
 * app-server are given every picture by its path, and read and resize it themselves.
 */
export const CHAT_IMAGE_MAX_BYTES = 10 * 1024 * 1024

/** Whether a picture of this many bytes reaches the session as its path, not as the picture. */
export function pictureGoesByPath(session: Pick<Session, 'vendor' | 'chatOnly'>, bytes: number): boolean {
  return bytes > CHAT_IMAGE_MAX_BYTES && runsChatOnly(session) && session.vendor !== 'codex'
}

/** A permission mode as the stream names it, as one of Claude Code's permission choices (`default` is Manual). */
function streamPermissionMode(mode: unknown): string | undefined {
  return typeof mode === 'string' && /^[A-Za-z]{1,40}$/.test(mode) ? claudePermissionFromHook(mode) : undefined
}
