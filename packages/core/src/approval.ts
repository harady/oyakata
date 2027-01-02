// Answering Claude Code's permission prompts from the chat view.
//
// Claude Code calls its `PermissionRequest` hook at the same moment it shows
// the permission dialog in the terminal, and takes whichever answer comes
// first: the hook's reply or a key pressed in the terminal (checked against
// Claude Code 2.1). So the app holds the hook's HTTP request open while the
// chat shows the question, and replies when the user clicks. If the user
// answers in the terminal instead, the app later replies `{}` (no decision),
// which Claude Code ignores because the prompt is already settled.

import type { AskQuestion, AskSelection } from './agentPrompts.ts'
import { parseAskQuestions } from './agentPrompts.ts'
import { toolSummary } from './chat.ts'
import type { McpAnswer, McpAsk } from './mcpAsk.ts'
import { hookPlain, type PlainWhere } from './plainYes.ts'

/** One of Claude Code's own suggestions, such as "allow this command from now on". */
export interface PermissionSuggestion {
  label: string
  /** Sent back unchanged as an `updatedPermissions` entry. */
  update: Record<string, unknown>
}

/** Access that the user can grant for the current turn. */
export interface TurnPermissions {
  network: boolean
  read: string[]
  write: string[]
}

export interface ApprovalRequest {
  id: string
  sessionId: string
  /** Display only. Absent for the parent and when the asking agent cannot be named. */
  subagent?: string
  toolName: string
  /** One line, as in the chat's tool rows. */
  summary: string
  /** The file a file tool names, when it is all the summary says. */
  file?: string
  /** That file as a path in the session's folder, once it is known to be there (see main/approvalPlace.ts). */
  inFolder?: string
  /** The full command, file or input the agent wants to use. */
  detail: string
  /** Why the agent asks to run the command in `detail`, in its words: shown beside it, never in its frame. */
  reason?: string
  /** How long the command in `detail` may take at most (ms), where the agent says so: shown over its frame. */
  timeoutMs?: number
  /** The command in `detail` is to go on in the background while the agent does: said there too. */
  inBackground?: true
  /** Which of these hold words of the app's own, as the agent sent none: shown in the person's language. */
  appWords?: readonly ('toolName' | 'summary' | 'detail')[]
  /** No matching diff was available for this edit request. */
  diffUnavailable?: true
  /** Files beyond the list of edit targets shown above the diff. */
  moreFiles?: number
  /** The folder requested separately from the files in the summary. */
  grantRoot?: string
  /** Consecutive pending approvals in the same chat, available for the person to review together. */
  followingApprovals?: ApprovalRequest[]
  /** Additional access, shown separately from the agent's reason. */
  turnPermissions?: TurnPermissions
  suggestions: PermissionSuggestion[]
  /** Tools whose prompt is more than a yes or no (a question, a plan), answered in the terminal. */
  answerInTerminal: boolean
  /** The agent's own name for what Yes gives, when that is more than this one time (the agent offers no permission for this one time alone). */
  yesLabel?: string
  /** The plan an agent asks to go ahead with, as Markdown, answered with the card's own buttons (an ACP `switch_mode`). */
  planText?: string
  /** The line of `detail` (from 0) at which lines taken out and put in begin, shown as a diff to its end. */
  diffFrom?: number
  /** A Bash or PowerShell command the agent asks to run outside its sandbox. */
  outsideSandbox?: true
  /** The folder a command runs in; the app keeps it only where that is not the session's folder (see settled in the desktop app's approvals.ts). */
  runsIn?: string
  /** A connection is asked for: the host, the address made of it and its kind alone, and the command that asked for it. `detail` is then the agent's reason. */
  connection?: { host: string; address: string; command?: string }
  /** Yes allows this one thing, this one time, and the card shows all of it: set only where that is certain (see plainYes.ts). */
  plainYes?: true
  /** In place of it where that hangs on the session's folder, until the app has settled it (see plainHere). */
  plainWhere?: PlainWhere
  /** The agent accepts a message with a denial of this tool call. */
  canExplainDenial?: true
  /** The questions of an AskUserQuestion, which the chat can answer by keys in the terminal. */
  questions?: AskQuestion[]
  /** The plan an ExitPlanMode asks to go ahead with, as Markdown. */
  plan?: string
  /** What an MCP server asks the person (see mcpAsk.ts), in place of a tool. */
  mcpAsk?: McpAsk
  /** The mode it ran in before planning, offered for going ahead with the plan in place of accepting edits. */
  planMode?: 'auto' | 'bypassPermissions'
  /**
   * The agent shows its own prompt only after the hook answers (Codex), so its
   * terminal shows nothing while the chat holds the question. The window lets
   * it go (no decision) whenever the session is not shown as a chat.
   */
  waitsForChat?: true
  /**
   * Asked by an agent in its stream mode, which has no terminal: everything is answered from the
   * chat, its questions and plan too (see claudeStream.ts).
   */
  viaStream?: true
}

export type ApprovalAnswer =
  | {
      behavior: 'allow'
      suggestion?: number
      /** Only a card that showed the lasting effect can choose a Codex rule. */
      saveCodexRule?: true
    }
  | { behavior: 'deny'; reason?: string }
  /** A question's answers, for a request asked in the stream mode. */
  | { behavior: 'answer'; selections: AskSelection[] }
  /** A plan approved (in a permission mode) or sent back with what should change, the same way. */
  | { behavior: 'plan'; approve: true; mode?: string }
  | { behavior: 'plan'; approve: false; feedback: string }
  /** What an MCP server asked, answered, declined or set aside. */
  | { behavior: 'mcp'; answer: McpAnswer }

/** Tools whose summary is the file they read or write. */
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'NotebookEdit'])
/** Claude Code's shell tools, which may ask to run outside the sandbox. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
/** Tools whose prompt asks for more than a yes or no. */
const TERMINAL_ONLY_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])
const DETAIL_LIMIT = 4000
const MAX_SUGGESTIONS = 2

export const DENIAL_REASON_MAX = 20_000

export function denialMessage(reason?: string): string {
  // Always says that it was declined (a bare reason reads as advice, and the same thing is asked again), then what the person said.
  const said = typeof reason === 'string' ? reason.trim() : ''
  return said ? `The user declined this in Oyakata and said: ${said}` : 'The user declined this in Oyakata.'
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const MODE_LABELS: Record<string, string> = {
  acceptEdits: 'Yes, and auto-accept edits',
  bypassPermissions: 'Yes, and stop asking',
  plan: 'Yes, and switch to plan mode',
  default: 'Yes, and ask every time',
}

/**
 * The words of a button for one of Claude Code's suggestions, with the names that go in them kept
 * apart so that they can be translated; null for kinds the app does not offer.
 */
export function suggestionWords(update: Record<string, unknown>): { text: string; values?: Record<string, string> } | null {
  if (update.type === 'setMode' && typeof update.mode === 'string') {
    const known = MODE_LABELS[update.mode]
    return known ? { text: known } : { text: 'Yes, and switch to {mode}', values: { mode: update.mode } }
  }
  if (update.type === 'addRules' && update.behavior === 'allow' && Array.isArray(update.rules)) {
    const rules = update.rules
      .filter(isRecord)
      .map((r) => (typeof r.ruleContent === 'string' && r.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r.toolName ?? '')))
      .filter(Boolean)
    if (!rules.length) return null
    const text = update.destination === 'session' ? "Yes, and don't ask again this session for {rules}" : "Yes, and don't ask again for {rules}"
    return { text, values: { rules: rules.join(', ') } }
  }
  if (update.type === 'addDirectories' && Array.isArray(update.directories)) {
    return { text: 'Yes, and allow {folders}', values: { folders: update.directories.filter((d) => typeof d === 'string').join(', ') } }
  }
  return null
}

/** The same button label in English. */
export function suggestionLabel(update: Record<string, unknown>): string | null {
  const words = suggestionWords(update)
  return words && words.text.replace(/\{(\w+)\}/g, (all, key: string) => words.values?.[key] ?? all)
}

function detailOf(tool: string, input: Record<string, unknown>): string {
  let text: string
  // A tool of an MCP server: every field it is given, whatever their names.
  if (tool.startsWith('mcp__')) text = JSON.stringify(input, null, 2)
  else if (typeof input.command === 'string') text = input.command
  // A new file: what goes in it (the path is in the summary).
  else if (typeof input.content === 'string' && typeof input.file_path === 'string') text = input.content
  // An edit: the lines taken out and put in, as in a diff.
  else if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    const lines = (s: string, mark: string) => s.split('\n').map((l) => `${mark} ${l}`).join('\n')
    text = `${lines(input.old_string, '-')}\n${lines(input.new_string, '+')}`
  } else if (typeof input.file_path === 'string' && Object.keys(input).length === 1) text = input.file_path
  else text = JSON.stringify(input, null, 2)
  return text.length > DETAIL_LIMIT ? `${text.slice(0, DETAIL_LIMIT)}\n… (${text.length - DETAIL_LIMIT} more characters)` : text
}

/** What the card of a tool call says beside the tool's name, in its frame, and over that of a command. */
export const toolCardSays = (tool: string, input: Record<string, unknown>): Pick<ApprovalRequest, 'summary' | 'detail' | 'timeoutMs' | 'inBackground'> => ({
  summary: toolSummary(tool, input),
  detail: detailOf(tool, input),
  ...(SHELL_TOOLS.has(tool) && Number.isSafeInteger(input.timeout) && (input.timeout as number) > 0 ? { timeoutMs: input.timeout as number } : {}),
  ...(SHELL_TOOLS.has(tool) && input.run_in_background === true ? { inBackground: true as const } : {}),
})

/** Reads a `PermissionRequest` hook payload. Returns null for anything else. */
export function parsePermissionRequest(id: string, sessionId: string, body: unknown): ApprovalRequest | null {
  if (!isRecord(body) || typeof body.tool_name !== 'string') return null
  if (body.hook_event_name !== undefined && body.hook_event_name !== 'PermissionRequest') return null
  const answerInTerminal = TERMINAL_ONLY_TOOLS.has(body.tool_name)
  const input = isRecord(body.tool_input) ? body.tool_input : {}
  const suggestions: PermissionSuggestion[] = []
  for (const s of Array.isArray(body.permission_suggestions) ? body.permission_suggestions : []) {
    if (!isRecord(s) || suggestions.length >= MAX_SUGGESTIONS) continue
    const label = suggestionLabel(s)
    if (label) suggestions.push({ label, update: s })
  }
  const says = toolCardSays(body.tool_name, input)
  const { summary, detail, ...runs } = says
  const file = input.file_path ?? input.notebook_path
  const outsideSandbox = SHELL_TOOLS.has(body.tool_name) && input.dangerouslyDisableSandbox === true
  return {
    id,
    sessionId,
    toolName: body.tool_name,
    summary,
    ...(FILE_TOOLS.has(body.tool_name) && summary && summary === file ? { file: summary } : {}),
    detail,
    ...runs,
    suggestions,
    answerInTerminal,
    ...hookPlain(body, says),
    ...(!answerInTerminal ? { canExplainDenial: true } : {}),
    ...(body.tool_name === 'AskUserQuestion' ? { questions: parseAskQuestions(input) } : {}),
    ...(body.tool_name === 'ExitPlanMode' && typeof input.plan === 'string' ? { plan: input.plan } : {}),
    ...(outsideSandbox ? { outsideSandbox: true as const } : {}),
  }
}

/**
 * The hook's reply body. `null` means no decision: Claude Code keeps its own
 * prompt. A declined request tells the agent the user said no.
 */
export function permissionReply(request: ApprovalRequest, answer: ApprovalAnswer | null): string {
  if (!answer || request.answerInTerminal || answer.behavior === 'answer' || answer.behavior === 'plan' || answer.behavior === 'mcp') return '{}'
  if (answer.behavior === 'deny') {
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: denialMessage(answer.reason) } },
    })
  }
  const decision: Record<string, unknown> = { behavior: 'allow' }
  const picked = answer.suggestion === undefined ? undefined : request.suggestions[answer.suggestion]
  if (picked) decision.updatedPermissions = [picked.update]
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } })
}
