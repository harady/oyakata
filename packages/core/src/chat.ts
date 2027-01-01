// The chat view's model.
//
// Claude Code keeps every conversation as a JSON Lines file on the user's
// machine (`~/.claude/projects/<folder>/<session id>.jsonl`). The chat view
// reads that file while the unmodified, interactive `claude` keeps running in
// the session's terminal, and what the user types in the chat's message box
// goes to that same terminal. `claude -p` in its stream-json mode writes the
// same file, so a chat-only session is read the same way (claudeStream.ts).
// Oyakata never handles Claude Code's sign-in and never writes to the file.
//
// The file's format is Claude Code's own and is not documented, so everything
// here is defensive: a line that cannot be understood is skipped, never fatal.

import { autoModeBlockOf, type AutoModeBlock } from './autoModeBlock.ts'
import { isDrivePath } from './terminalLinks.ts'
import { claudeEdits, recordedCell, recordedPatch, type FileEdit, type RecordedPatch } from './fileChanges.ts'

export interface ChatUser {
  kind: 'user'
  id: string
  text: string
  /** Pasted images as data URLs. */
  images: string[]
  /**
   * The message in parts, when text was pasted into it beside what was typed. Unset when it
   * is all typed, or all one paste (as a message sent from the chat's box is).
   */
  parts?: ChatUserPart[]
  /** When it was recorded (ms since 1970), when the conversation file says. */
  at?: number
  /**
   * The record it follows in Claude Code's conversation file: where the conversation is taken back
   * to, to go on from before this message (see rewindConversation). Null for the first message;
   * unset when the file does not say (another agent's, a message queued during a turn).
   */
  after?: string | null
  /** Codex's turn ID, on its first visible user message only. */
  codexTurnId?: string
}
/** Typed or pasted text in a user's message. */
export interface ChatUserPart {
  text: string
  pasted: boolean
}
export interface ChatText {
  kind: 'text'
  id: string
  text: string
  /** Pictures that are part of the reply (an agent over ACP), as addresses of the app. */
  images?: string[]
  /** A saved Codex plan. The live reply carries only the body. */
  codexPlan?: true
  /** The vendor's ID for the reply it is part of, when the file says (Claude Code's `msg_…`). */
  messageId?: string
  /** A short note to the person before a call, saying how the work goes: never the turn's answer. */
  update?: true
}
export interface ChatTool {
  kind: 'tool'
  /** The vendor's tool call ID, which its result refers to. */
  id: string
  name: string
  /** One line saying what the call is about, for example the file or the command. */
  summary: string
  result?: string
  isError?: boolean
  /** With no result: it was stopped, and none will come. */
  stopped?: true
  /** Set when Claude Code's auto mode did not let the call run: it did not fail, it never ran. */
  autoMode?: AutoModeBlock
  denial?: ToolDenial
  /** The agent's task list, when the call sets it (Claude Code's TodoWrite, Codex's update_plan). */
  todos?: ChatTodo[]
  /** The files the call changes, when it is an edit. */
  edits?: FileEdit[]
  /** Images its result holds: one made (image generation), a screenshot, an image file read. */
  images?: string[]
  /**
   * When the result with its images was recorded (ms), when known: a file the call read its image
   * from, not changed since, still holds that picture (the agent may have sent it smaller).
   */
  imagesAt?: number
  /**
   * Kept short (see shedToolDetail): a long result left out (''), and none of its edits' lines.
   * The rest is read again from the conversation's file when it is opened.
   */
  cut?: true
  /** The questions the call puts to the user (Claude Code's AskUserQuestion, Codex's request_user_input), each answered once its result comes. */
  asks?: ChatAsk[]
  /** The plan the call asks to go ahead with (Claude Code's ExitPlanMode), in Markdown. */
  plan?: string
  /** The figure or table the call shows in the chat (the app's own `show_html` tool), as HTML. */
  html?: string
}
/** A question put to the user, and the answer once given. */
export interface ChatAsk {
  question: string
  /** The vendor's ID for the question, which its answer names (Codex). */
  id?: string
  answer?: string
  /** The answers it offered, by their labels. */
  options?: string[]
  /** The agent asked for something that is not to be shown as it is typed (Codex's `isSecret`). */
  secret?: true
}
/** One item of an agent's task list. */
export interface ChatTodo {
  text: string
  status: 'pending' | 'in_progress' | 'completed'
}
/** Something that happened but was not said, such as an interruption. */
export interface ChatNotice {
  kind: 'notice'
  /** A warning in the agent's own words, shown as plain text. */
  warning?: true
  id: string
  text: string
  /** Set when the agent answers it, as a turn of its own: a background task's report, a scheduled run. */
  startsTurn?: true
  /** Who sent it, for a message from another agent session; `text` holds `{name}` for it. */
  from?: string
  /** When it was recorded (ms since 1970), for an interruption: to tell the app's own from the user's. */
  at?: number
  /**
   * The agent compacted the conversation here (by /compact, or on its own), with how many tokens
   * it held before when it said (0 when not).
   */
  compaction?: { fromTokens: number }
  /** How much of its context the agent had used here (/context), for an agent that does not report it in words. */
  contextUsed?: { used: number; size: number; percent: number }
  /** The conversation was cleared here (/clear): it starts anew, with nothing of the one before. */
  cleared?: true
  /** What the agent recorded here of its goal (/goal): set, checked and not met yet, met, or cleared. */
  goal?: ChatGoalMark
}
/** A goal the agent works toward across turns (/goal), at one point of the conversation. */
export interface ChatGoalMark {
  objective: string
  state: 'set' | 'not-met' | 'met' | 'cleared'
  /** Why a check found it met or not, as the agent said. */
  reason?: string
}

/** Where a conversation was cleared: it follows the /clear that cleared it. */
export function clearedNotice(id: string): ChatNotice {
  return { kind: 'notice', id, text: 'Context cleared', cleared: true }
}

/** Whether a message the user sent is /clear. */
function isClearCommand(text: string): boolean {
  return /^\/clear(\s|$)/.test(text.trim())
}

/**
 * Claude Code writes the /clear that started a conversation at its head, as the command alone (it
 * prints nothing): a line saying the context was cleared is shown after it.
 */
function withCleared(entries: ChatEntry[], uuid: string): ChatEntry[] {
  return entries.flatMap((e) => (e.kind === 'user' && isClearCommand(e.text) ? [e, clearedNotice(`${uuid}:cleared`)] : [e]))
}

/** Where an agent compacted its conversation: what came before is a summary to it now. */
export function compactionNotice(id: string, fromTokens = 0): ChatNotice {
  return { kind: 'notice', id, text: 'Session compacted', compaction: { fromTokens: Number.isFinite(fromTokens) && fromTokens > 0 ? Math.round(fromTokens) : 0 } }
}

/** Whether a message the user sent is /context. */
export function isContextCommand(text: string): boolean {
  return /^\/context(\s|$)/.test(text.trim())
}

/** Whether a message the user sent is /compact (with or without words for the summary). */
export function isCompactCommand(text: string): boolean {
  return /^\/compact(\s|$)/.test(text.trim())
}
/**
 * What a command the agent runs itself printed, such as "/rename": not the agent's
 * reply, but the only sign the command was taken.
 */
export interface ChatCommandOutput {
  kind: 'command-output'
  id: string
  text: string
  isError: boolean
  /** The command that printed it, for a report shown in the chat (`context`). */
  command?: string
  /** Written in Markdown (a report with tables), shown as such rather than as printed. */
  markdown?: true
  /** The command did nothing, as it works only in the agent's terminal. */
  needsTerminal?: true
}
/**
 * What the agent thought before it went on, as its conversation file keeps it (Claude Code's
 * `thinking` blocks, with their text when it is started to show it: see claudeStream.ts).
 */
export interface ChatThinking {
  kind: 'thinking'
  id: string
  text: string
}
export type ChatItem = ChatUser | ChatText | ChatThinking | ChatTool | ChatNotice | ChatCommandOutput

/** A tool result, which updates the tool call it belongs to. */
export interface ChatToolResult {
  kind: 'tool-result'
  toolId: string
  text: string
  isError: boolean
  /** An edit's lines with their numbers in the file, as Claude Code recorded the change. */
  patch?: RecordedPatch
  /**
   * Images it holds, as data URLs when read (the app keeps each in a file of its own and passes
   * its address instead, see chatImages.ts in the app).
   */
  images?: string[]
  /** For each image, the file the agent saved it to, when it says (Codex's generated images); '' when none. */
  imageFiles?: string[]
  /** When it was recorded (ms), for one with images (see ChatTool's imagesAt). */
  at?: number
  denial?: ToolDenial
}

/** That Claude Code kept a call from going on, as it records it beside the result: the words of the result are then its own, not the tool's. */
export interface ToolDenial {
  /** 'user-rejected': the person refused or stopped it. Others are its rules, a hook, the end of a turn. */
  kind: string
  /** It is known not to have run. */
  beforeRun?: true
}
/**
 * An item shown already, written again as it changed: a reply that grew, a tool call that ended.
 * Only a conversation built as it goes sends these (acpChat.ts); one read from a file never does.
 */
export interface ChatRevision {
  kind: 'revision'
  item: ChatItem
}

export type ChatEntry = ChatItem | ChatToolResult | ChatRevision | { kind: 'codex-turn'; id: string | null }

/** A boundary read from a rollout, waiting for the first user message of its turn. */
export interface CodexChatTurn {
  firstUserIn: string | null
}

/** Longest tool result kept, in characters. The full output stays in the terminal. */
export const TOOL_RESULT_LIMIT = 4000
/** Longest thought kept, in characters (a summary is a few paragraphs). */
const THINKING_LIMIT = 8000

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

type Block = { type?: unknown; [key: string]: unknown }

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit} more characters)` : text
}

/** Claude Code's own wrappers around text it adds to a turn, which the user did not write. */
function isInjected(text: string): boolean {
  const t = text.trimStart()
  return (
    t.startsWith('<system-reminder>') ||
    t.startsWith('<local-command-stdout>') ||
    t.startsWith('<local-command-stderr>') ||
    t.startsWith('<local-command-caveat>') ||
    t.startsWith('<bash-stdout>') ||
    t.startsWith('<bash-stderr>')
  )
}

/**
 * A slash command the user typed, which Claude Code records as tagged text. Only a message
 * that starts with the tags is one: the same tags pasted into a message are its words.
 */
function slashCommand(text: string): string | null {
  if (!/^\s*<command-(name|message)>/.test(text)) return null
  const name = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1]?.trim()
  if (!name) return null
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim()
  return args ? `${name} ${args}` : name
}

const COMMAND_OUTPUT = /^\s*<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>\s*$/
/** Terminal styling in a command's output: colors (CSI), and links (OSC 8, ended by BEL or ESC \). */
const TERMINAL_CODES = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/**
 * Commands whose printed result is their answer, such as a recap of the session. What other
 * commands print (/model, /rename, /color, ...) only says they took effect, which shows
 * elsewhere, so it is left out.
 */
const REPORTING_COMMANDS: ReadonlySet<string> = new Set(['recap', 'context', 'agents', 'compact', 'config', 'fast', 'mcp', 'output-style', 'reload-plugins', 'reload-skills', 'usage'])
/** What these print that answers nothing: that a screen of the terminal was closed, or `Compacted (ctrl+o …)`, which the chat tells itself. Lines after it, such as what a hook printed, are kept. */
const NO_ANSWER = /^(?:\w+ dialog dismissed|Compacted(?: \([^)\n]*\))?) *(?:\n|$)/

/** How much of a report in Markdown is kept (its tables can be long; the rest is cut). */
const REPORT_LIMIT = 20000

/**
 * Claude Code's report of what fills the context (/context), which it also writes into the
 * conversation in Markdown, with tables, after what it printed. Shown in the chat in its place.
 */
function contextReport(id: string, content: unknown): ChatCommandOutput | null {
  if (typeof content !== 'string' || !content.trimStart().startsWith('## Context Usage')) return null
  return { kind: 'command-output', id, text: truncate(content.trim(), REPORT_LIMIT), isError: false, command: 'context', markdown: true }
}

/**
 * What to show first of the /context report: down to the table of what fills the context, by kind.
 * The tables after it (each tool, memory file and skill) can run to many screens. The whole report
 * when it has no such table, or nothing after it.
 */
export function contextReportStart(report: string): string {
  const lines = report.split('\n')
  const table = lines.findIndex((line) => /^\s*\|\s*Category\s*\|/.test(line))
  if (table < 0) return report
  const after = lines.findIndex((line, i) => i > table && !line.trimStart().startsWith('|'))
  if (after < 0 || !lines.slice(after).some((line) => line.trim())) return report
  return lines.slice(0, after).join('\n')
}

/**
 * A command's printed result, which Claude Code records wrapped in local-command tags.
 * Undefined when the text is not one; null when the command printed nothing.
 */
function commandOutput(id: string, text: string): ChatCommandOutput | null | undefined {
  const match = COMMAND_OUTPUT.exec(text)
  if (!match) return undefined
  const output = (match[2] ?? '').replace(TERMINAL_CODES, '').trim()
  return output ? { kind: 'command-output', id, text: truncate(output, TOOL_RESULT_LIMIT), isError: match[1] === 'stderr' } : null
}

/**
 * Text pasted into Claude Code's prompt, which it wraps for the model in a tag with a
 * four-character ID; the tag is not meant to be seen.
 */
const PASTED = /<pasted_content id="([0-9a-f]{4})">\n?([\s\S]*?)\n?<\/pasted_content id="\1">\n?/g

/** A message's typed and pasted parts, without the tags around what was pasted. */
export function pastedParts(text: string): ChatUserPart[] {
  const parts: ChatUserPart[] = []
  const typed = (t: string) => {
    if (t.trim()) parts.push({ text: t.trim(), pasted: false })
  }
  let at = 0
  for (const m of text.matchAll(PASTED)) {
    typed(text.slice(at, m.index))
    if (m[2]?.trim()) parts.push({ text: m[2], pasted: true })
    at = m.index + m[0].length
  }
  typed(text.slice(at))
  return parts
}

/** A user's message: its text without paste tags, and its parts when typed and pasted text mix. */
function userMessage(id: string, text: string, images: string[]): ChatUser {
  if (!text.includes('<pasted_content id="')) return { kind: 'user', id, text, images }
  const parts = pastedParts(text)
  const plain = parts.map((p) => p.text).join('\n\n')
  return parts.length > 1 ? { kind: 'user', id, text: plain, images, parts } : { kind: 'user', id, text: plain, images }
}

function userText(id: string, text: string): ChatEntry | null {
  // What a command printed, as older versions record it (without the command's name), is
  // left out with the other injected text.
  if (!text.trim() || isInjected(text)) return null
  const command = slashCommand(text)
  if (command) return { kind: 'user', id, text: command, images: [] }
  if (/^\[Request interrupted by user[^\]]*\]$/.test(text.trim())) return { kind: 'notice', id, text: 'Interrupted' }
  return userMessage(id, text, [])
}

function imageUrl(block: Block): string | null {
  const source = block.source as { type?: unknown; media_type?: unknown; data?: unknown } | undefined
  if (!source || source.type !== 'base64') return null
  const mediaType = str(source.media_type)
  const data = str(source.data)
  if (!IMAGE_TYPES.has(mediaType) || !/^[A-Za-z0-9+/=]+$/.test(data)) return null
  return `data:${mediaType};base64,${data}`
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b: Block) => (b?.type === 'text' ? str(b.text) : b?.type === 'image' && !imageUrl(b) ? '[image]' : ''))
    .filter(Boolean)
    .join('\n')
}

/** The images a tool result holds (a screenshot, an image file read), as data URLs; an odd one is left out. */
function resultImages(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((b: Block) => (b?.type === 'image' ? [imageUrl(b)].filter((u): u is string => u !== null) : [])).slice(0, MAX_RESULT_IMAGES)
}

/** A tool result shows at most this many images. */
export const MAX_RESULT_IMAGES = 8

/** The one line shown for a tool call: the file, command, pattern or address it works on. */
export function toolSummary(name: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pick = (...keys: string[]) => keys.map((k) => str(i[k]).trim()).find(Boolean) ?? ''
  let summary: string
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      summary = pick('description', 'command')
      break
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      summary = pick('file_path', 'notebook_path')
      break
    case 'Grep':
    case 'Glob':
      summary = pick('pattern')
      break
    case 'WebFetch':
      summary = pick('url')
      break
    case 'WebSearch':
      summary = pick('query')
      break
    case 'Agent':
    case 'Task':
      summary = pick('description', 'prompt')
      break
    default:
      summary = pick('description', 'file_path', 'command', 'query', 'url', 'path', 'pattern', 'name')
  }
  const line = summary.split('\n')[0] ?? ''
  return line.length > 160 ? `${line.slice(0, 157)}…` : line
}

/** The most of a plan kept with its call. */
const PLAN_LIMIT = 20_000

/** The most HTML kept with a call that shows a figure; one longer is not shown. */
export const HTML_LIMIT = 100_000
/** The name Claude Code gives the app's tool that shows a figure. */
const SHOW_HTML_TOOL = 'mcp__oyakata__show_html'

/** The HTML and the title a call shows in the chat, or undefined when it is not that tool or has none. */
export function visualOf(name: string, input: unknown): { html: string; title: string } | undefined {
  if (name !== SHOW_HTML_TOOL || !input || typeof input !== 'object') return undefined
  const { html, title } = input as { html?: unknown; title?: unknown }
  if (typeof html !== 'string' || !html.trim() || html.length > HTML_LIMIT) return undefined
  return { html, title: typeof title === 'string' ? title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120) : '' }
}

/** The questions a call puts to the user: `questions`, each with its `question` (and an `id`, Codex). */
export function askQuestions(input: unknown): ChatAsk[] | undefined {
  const questions = (input && typeof input === 'object' ? (input as { questions?: unknown }).questions : undefined) ?? []
  if (!Array.isArray(questions)) return undefined
  const asks = questions.flatMap((q) => {
    const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
    const question = str(o.question).trim()
    const options = (Array.isArray(o.options) ? o.options : []).map((option) => str((option as { label?: unknown } | null)?.label).trim()).filter(Boolean)
    return question ? [{ question, ...(str(o.id) ? { id: str(o.id) } : {}), ...(options.length ? { options } : {}), ...(o.isSecret === true ? { secret: true as const } : {}) }] : []
  })
  return asks.length ? asks : undefined
}

/**
 * The answers a call's result gives its questions: Claude Code's `"question"="answer"` pairs in
 * its words, or Codex's JSON of answers by question ID. A question with none found is left as it was.
 */
export function answerAsks(asks: readonly ChatAsk[], result: string): ChatAsk[] {
  const byId = new Map<string, string>()
  try {
    const answers = (JSON.parse(result) as { answers?: unknown }).answers
    if (answers && typeof answers === 'object') {
      for (const [id, a] of Object.entries(answers as Record<string, unknown>)) {
        const list = (a && typeof a === 'object' ? (a as { answers?: unknown }).answers : a) as unknown
        const text = Array.isArray(list) ? list.map(str).filter(Boolean).join(', ') : str(list)
        if (text) byId.set(id, text)
      }
    }
  } catch {
    // Words, not JSON.
  }
  return asks.map((a, i) => {
    const answer = (a.id ? byId.get(a.id) : undefined) ?? answerIn(result, a, asks.slice(i + 1))
    return answer ? { ...a, answer } : a
  })
}

/** What stands after an answer: the end of what Claude Code says before its words to the agent. */
const AFTER_ANSWERS = /\.\s+(?:Read the answers carefully|You can now continue)\b/

/** The answer to a question in `"question"="answer", …`. The person's own words stand there as they typed them, with any quotes in them; it goes as far as the next question, whatever else is said of it. */
function answerIn(result: string, ask: ChatAsk, later: readonly ChatAsk[]): string | undefined {
  const key = `"${ask.question}"="`
  const at = result.indexOf(key)
  if (at < 0) return undefined
  const rest = result.slice(at + key.length)
  const plain = rest.slice(0, Math.max(0, rest.indexOf('"')))
  if (ask.options?.includes(plain)) return plain
  const ends = [...later.map((next) => rest.indexOf(`, "${next.question}"="`)), rest.search(AFTER_ANSWERS)].filter((end) => end >= 0)
  return ends.length ? rest.slice(0, Math.min(...ends)).replace(/"$/, '') : rest.slice(0, Math.max(0, rest.lastIndexOf('"')))
}

/** The plan a call asks to go ahead with (`plan`), or undefined. */
export function planOf(name: string, input: unknown): string | undefined {
  if (name !== 'ExitPlanMode') return undefined
  const plan = str((input && typeof input === 'object' ? (input as { plan?: unknown }).plan : undefined) ?? '').trim()
  return plan ? truncate(plan, PLAN_LIMIT) : undefined
}

/** A user turn's blocks: what the user wrote and pasted, and the tool results it carries. */
function userBlocks(uuid: string, content: readonly Block[]): ChatEntry[] {
  const out: ChatEntry[] = []
  const texts: string[] = []
  const images: string[] = []
  for (const block of content) {
    if (block?.type === 'text') {
      const text = str(block.text)
      if (text.trim() && !isInjected(text)) texts.push(text)
    } else if (block?.type === 'image') {
      const url = imageUrl(block)
      if (url) images.push(url)
    } else if (block?.type === 'tool_result') {
      const images = resultImages(block.content)
      out.push({
        kind: 'tool-result',
        toolId: str(block.tool_use_id),
        text: truncate(resultText(block.content), TOOL_RESULT_LIMIT),
        isError: block.is_error === true,
        ...(images.length ? { images } : {}),
      })
    }
  }
  if (texts.length || images.length) {
    // Claude Code writes an attached image into the start of the text as "[Image #1]"; the picture is shown, so that marker is not. A number the user typed in the text stays.
    // The markers come before the words (each in a block of its own, or all in the first): once a block has words left, the rest are the user's own.
    let leading = images.length > 0
    const shown = texts.flatMap((text) => {
      if (!leading) return [text]
      const rest = text.replace(/^\s*(?:\[Image #\d+\]\s*)+/, '')
      if (rest.trim()) leading = false
      return rest.trim() ? [rest] : []
    })
    const first = userText(uuid, shown.join('\n\n'))
    if (first?.kind === 'notice') out.unshift(first)
    else out.unshift(first?.kind === 'user' ? { ...first, images } : { kind: 'user', id: uuid, text: '', images })
  }
  return out
}

/**
 * Interruptions and the user's messages keep the time they were recorded, so the app can
 * tell an interruption it caused (Send now) and the message it brought in from the user's own.
 * A tool result with images keeps it too (see ChatTool's imagesAt).
 */
function stamped(entries: ChatEntry[], line: Record<string, unknown>): ChatEntry[] {
  const at = Date.parse(str(line.timestamp))
  // Where the conversation stood before a message the user typed (see ChatUser's `after`).
  const after = line.type === 'user' ? (typeof line.parentUuid === 'string' && line.parentUuid ? line.parentUuid : line.parentUuid === null ? null : undefined) : undefined
  return entries.map((e) => {
    if (e.kind === 'user') return { ...e, ...(Number.isNaN(at) ? {} : { at }), ...(after !== undefined ? { after } : {}) }
    if (e.kind === 'tool-result' && e.images?.length && !Number.isNaN(at)) return { ...e, at }
    return e.kind === 'notice' && e.text === 'Interrupted' && !Number.isNaN(at) ? { ...e, at } : e
  })
}

/**
 * A message the user sent while the agent was working. Claude Code queues it
 * and, when the agent takes it in during the turn, records it as an
 * attachment instead of a user turn. Queued task notifications and messages
 * from other sessions are not the user's and are left out.
 */
function queuedPrompt(entry: Record<string, unknown>): ChatEntry[] {
  const a = entry.attachment as Record<string, unknown> | undefined
  if (!a || typeof a !== 'object' || a.type !== 'queued_command') return []
  if (a.commandMode !== undefined && a.commandMode !== 'prompt') return []
  const origin = (a.origin as { kind?: unknown } | undefined)?.kind
  if (origin !== undefined && origin !== 'human') return []
  const id = str(entry.uuid) || str(a.source_uuid) || 'queued'
  if (typeof a.prompt === 'string') {
    const e = userText(id, a.prompt)
    return e ? [e] : []
  }
  if (!Array.isArray(a.prompt)) return []
  return userBlocks(id, a.prompt as Block[]).filter((e) => e.kind !== 'tool-result')
}

/** The line each shows in the conversation. */
export const GOAL_NOTICES: Record<ChatGoalMark['state'], string> = {
  set: 'Goal set',
  'not-met': 'Goal not met yet',
  met: 'Goal met',
  cleared: 'Goal cleared',
}
/** Longest goal kept, in characters: Claude Code and Codex take no longer one. */
export const GOAL_LIMIT = 4000

/**
 * Where Claude Code recorded its goal (/goal): a `goal_status` attachment, `sentinel` and not met
 * when the goal is set, `sentinel` and met when it is cleared, and after each turn the check of it
 * with its `reason`, which clears it once met (seen with Claude Code 2.1.341). One line in the
 * conversation, as Claude Code shows each in its own.
 */
function goalMark(entry: Record<string, unknown>): ChatEntry[] {
  const a = entry.attachment as Record<string, unknown> | undefined
  if (!a || typeof a !== 'object' || a.type !== 'goal_status' || typeof a.met !== 'boolean') return []
  const objective = str(a.condition).trim()
  if (!objective) return []
  const state: ChatGoalMark['state'] = a.sentinel === true ? (a.met ? 'cleared' : 'set') : a.met ? 'met' : 'not-met'
  const reason = str(a.reason).trim()
  const goal: ChatGoalMark = { objective: truncate(objective, GOAL_LIMIT), state, ...(reason ? { reason: truncate(reason, TOOL_RESULT_LIMIT) } : {}) }
  return [{ kind: 'notice', id: `${str(entry.uuid) || 'goal'}:goal`, text: GOAL_NOTICES[state], goal }]
}

/**
 * Reads one line of a Claude Code conversation file. Lines from subagents,
 * Claude Code's bookkeeping and text it injects are left out. Messages the
 * user sent while the agent was working are read as user turns.
 */
function isNothingSaid(content: unknown): boolean {
  return Array.isArray(content) && content.length === 1 && (content[0] as { text?: unknown } | null)?.text === 'No response requested.'
}

export function parseClaudeTranscriptLine(line: string): ChatEntry[] {
  let entry: Record<string, unknown>
  try {
    entry = JSON.parse(line)
  } catch {
    return []
  }
  if (!entry || typeof entry !== 'object') return []
  // Of the lines Claude Code writes for itself, /context's report is shown (see contextReport).
  if (entry.isMeta === true && entry.isSidechain !== true && entry.type === 'user') {
    const report = contextReport(str(entry.uuid) || 'line', (entry.message as { content?: unknown } | undefined)?.content)
    if (report) return [report]
  }
  // Claude Code marks a message from another session as meta (the user did not type it), but
  // the agent answers it as a turn of its own: dropped, that answer joined the turn before.
  const fromPeer = (entry.origin as { kind?: unknown } | undefined)?.kind === 'peer'
  if (entry.isSidechain === true || (entry.isMeta === true && !fromPeer) || entry.isCompactSummary === true) return []
  const type = entry.type
  if (type === 'attachment') return stamped([...queuedPrompt(entry), ...goalMark(entry)], entry)
  const uuid = str(entry.uuid) || 'line'
  // Where the conversation was compacted (by /compact or on its own). The summary that follows is
  // marked as such and left out above: it is not the user's words.
  if (type === 'system' && entry.subtype === 'compact_boundary') {
    const before = (entry.compactMetadata as { preTokens?: unknown } | undefined)?.preTokens
    return [compactionNotice(uuid, typeof before === 'number' ? before : 0)]
  }
  // Newer Claude Code records a command it runs itself (/rename, /model, …) and what the
  // command printed as two system lines, the second naming the command; older versions
  // recorded them as user turns. Only a reporting command's result is shown, or that it did nothing.
  if (type === 'system' && entry.subtype === 'local_command') {
    const content = str(entry.content)
    const output = commandOutput(uuid, content)
    if (output !== undefined) {
      const command = str((entry.commandRun as { command?: unknown } | undefined)?.command)
      // With no terminal (the stream mode), what /context prints is its report in Markdown itself.
      const report = command === 'context' ? contextReport(uuid, COMMAND_OUTPUT.exec(content)?.[2]) : null
      if (report) return [report]
      if (!output) return []
      // A command that ran apart from the conversation, such as /code-review, is recorded with neither
      // its name nor an outcome, unlike Claude Code's own commands: what it printed is its answer.
      if (!entry.commandRun && !entry.commandOutcome) {
        // One that failed says why; that stays as printed, not read as Markdown.
        if (output.isError) return [output]
        const said = (COMMAND_OUTPUT.exec(content)?.[2] ?? '').replace(TERMINAL_CODES, '').trim()
        return [{ ...output, text: truncate(said, REPORT_LIMIT), markdown: true }]
      }
      // Claude Code marks a command that did nothing: one that needs its terminal, or that failed.
      const outcome = str((entry.commandOutcome as { kind?: unknown } | undefined)?.kind)
      if (outcome === 'unavailable_headless') {
        const named = /^\/(\S+) /.exec(output.text)?.[1] ?? command
        return [named ? { ...output, command: named, needsTerminal: true } : output]
      }
      if (outcome !== 'failed' && !REPORTING_COMMANDS.has(command)) return []
      const answer = output.text.replace(NO_ANSWER, '').trim()
      return answer ? [{ ...output, text: answer, command }] : []
    }
    const e = userText(uuid, content)
    return e ? withCleared([e], uuid) : []
  }
  if (type !== 'user' && type !== 'assistant') return []
  const message = entry.message as { content?: unknown; model?: unknown } | undefined
  // Resuming a conversation that was cut off, Claude Code writes a reply of its own that the agent
  // never gave. Its other lines of this kind (an API error, a usage limit) say what happened.
  if (type === 'assistant' && message?.model === '<synthetic>' && isNothingSaid(message.content)) return []
  const content = message?.content
  const out: ChatEntry[] = []

  if (type === 'user') {
    // A turn Claude Code started itself (a background task's or a scheduled task's
    // notification) is not the user's words: it shows as a one-line notice, which still
    // starts a turn, and only the tool results it may carry are read.
    const origin = entry.origin as { kind?: unknown; subkind?: unknown; name?: unknown } | undefined
    if (origin?.kind !== undefined && origin.kind !== 'human') {
      if (origin.kind === 'peer') {
        const name = str(origin.name).trim()
        const notice: ChatNotice = name
          ? { kind: 'notice', id: uuid, text: 'A message from {name}', from: name, startsTurn: true }
          : { kind: 'notice', id: uuid, text: 'A message from another session', startsTurn: true }
        return stamped([notice], entry)
      }
      const text = origin.subkind === 'scheduled-trigger' ? 'A scheduled task ran' : 'A background task reported back'
      const results = Array.isArray(content) ? userBlocks(uuid, content as Block[]).filter((e) => e.kind === 'tool-result') : []
      return [{ kind: 'notice', id: uuid, text, startsTurn: true }, ...results]
    }
    const entries = typeof content === 'string' ? [userText(uuid, content)].filter((e) => e !== null) : Array.isArray(content) ? userBlocks(uuid, content as Block[]) : []
    // An edit's result: Claude Code also records where in the file the change went.
    const patch = recordedPatch((entry.toolUseResult as { structuredPatch?: unknown } | undefined)?.structuredPatch) ?? recordedCell(entry.toolUseResult)
    const kind = str(entry.toolDenialKind)
    const denial: ToolDenial | undefined = kind ? { kind, ...(entry.toolDenialBeforeRun === true ? { beforeRun: true } : {}) } : undefined
    const withPatch = (patch || denial) && entries.filter((e) => e.kind === 'tool-result').length === 1 ? entries.map((e) => (e.kind === 'tool-result' ? { ...e, ...(patch ? { patch } : {}), ...(denial ? { denial } : {}) } : e)) : entries
    return stamped(withCleared(withPatch, uuid), entry)
  }

  if (!Array.isArray(content)) return []
  const messageId = str((message as { id?: unknown } | undefined)?.id)
  ;(content as Block[]).forEach((block, index) => {
    if (block?.type === 'text') {
      const text = str(block.text)
      if (text.trim()) out.push({ kind: 'text', id: `${uuid}:${index}`, text, ...(messageId ? { messageId } : {}) })
    } else if (block?.type === 'thinking') {
      // Kept with no text unless the agent was started to show it: then there is nothing to show.
      const text = str((block as { thinking?: unknown }).thinking)
      // With the display "updates", only what it tells the person before a call has text here, and its
      // thoughts have none. With any other display, or none named, the two cannot be told apart.
      if (text.trim() && entry.thinkingDisplay === 'updates') out.push({ kind: 'text', id: `${uuid}:${index}`, text: truncate(text.trim(), THINKING_LIMIT), update: true })
      else if (text.trim()) out.push({ kind: 'thinking', id: `${uuid}:${index}`, text: truncate(text.trim(), THINKING_LIMIT) })
    } else if (block?.type === 'tool_use') {
      const name = str(block.name) || 'Tool'
      const todos = name === 'TodoWrite' ? parseTodos(block.input) : undefined
      const edits = claudeEdits(name, block.input)
      const asks = name === 'AskUserQuestion' ? askQuestions(block.input) : undefined
      const plan = planOf(name, block.input)
      const visual = visualOf(name, block.input)
      out.push({
        kind: 'tool',
        id: str(block.id) || `${uuid}:${index}`,
        name,
        summary: todos ? todoSummary(todos) : visual ? visual.title : toolSummary(name, block.input),
        ...(visual ? { html: visual.html } : {}),
        ...(todos ? { todos } : {}),
        ...(edits.length ? { edits } : {}),
        ...(asks ? { asks } : {}),
        ...(plan ? { plan } : {}),
      })
    }
  })
  return out
}

/**
 * An agent's task list from a call's input: Claude Code's TodoWrite (`todos`
 * of `content` and `status`) or Codex's update_plan (`plan` of `step` and
 * `status`). Undefined when the input holds none.
 */
export function parseTodos(input: unknown): ChatTodo[] | undefined {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const list = Array.isArray(o.todos) ? o.todos : Array.isArray(o.plan) ? o.plan : null
  if (!list) return undefined
  const todos = list.flatMap((item): ChatTodo[] => {
    const t = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const text = str(t.content) || str(t.step)
    const status = t.status === 'completed' || t.status === 'in_progress' ? t.status : 'pending'
    return text ? [{ text, status }] : []
  })
  return todos.length ? todos : undefined
}

/** A task list in a few words, for its tool row: "2 of 5 done". */
export function todoSummary(todos: readonly ChatTodo[]): string {
  return `${todos.filter((t) => t.status === 'completed').length} of ${todos.length} done`
}

/**
 * How soon after the app pressed Esc to steer the agent records the interruption (it does
 * so at once; the margin is for a busy computer), and how early it may seem to (clocks).
 */
const STEER_RECORDED_WITHIN_MS = 3_000
const STEER_CLOCK_SLACK_MS = 1_000

/** How soon after the interruption the message Send now brought in is recorded. */
const STEERED_MESSAGE_WITHIN_MS = 5_000

/**
 * Send now steers a message in by pressing Esc in the agent, which records the turn as
 * interrupted. Given the times the app did so, the interruptions it caused, which are not
 * shown, and the messages each brought in, which are shown as sent now. An interruption
 * counts as the app's only when it was recorded just after one of its Esc presses and a
 * message of the user's came in right after it (nothing else between, within seconds): an
 * Esc that stopped nothing, or brought nothing in, leaves the interruption shown. One the
 * user caused, with Esc of their own, is neither.
 */
export function steeredIn(items: readonly ChatItem[], steeredAt: readonly number[]): { interruptions: Set<string>; messages: Set<string> } {
  const interruptions = new Set<string>()
  const messages = new Set<string>()
  if (!steeredAt.length) return { interruptions, messages }
  // Each Esc the app pressed accounts for one interruption: the first recorded after it.
  const unmatched = [...steeredAt].sort((a, b) => a - b)
  items.forEach((item, i) => {
    if (item.kind !== 'notice' || item.text !== 'Interrupted' || item.at === undefined) return
    const at = item.at
    const which = unmatched.findIndex((s) => at >= s - STEER_CLOCK_SLACK_MS && at <= s + STEER_RECORDED_WITHIN_MS)
    if (which < 0) return
    const next = items[i + 1]
    if (next?.kind !== 'user' || next.at === undefined || next.at < at || next.at > at + STEERED_MESSAGE_WITHIN_MS) return
    unmatched.splice(which, 1)
    interruptions.add(item.id)
    messages.add(next.id)
  })
  return { interruptions, messages }
}

/** The agent's latest task list in the conversation, or null when it has none. */
export function latestTodos(items: readonly ChatItem[]): ChatTodo[] | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item?.kind === 'tool' && item.todos) return item.todos
  }
  return null
}

/**
 * What reduceChat knows of the conversation it made last: the items it holds (by kind and ID)
 * and where each tool call is. Handed on to the conversation it makes next, so a few entries
 * added to a long conversation cost a few lookups, not a pass over all of it. Kept for the
 * newest conversation only: given an older one, it is worked out again.
 */
interface ChatIndex {
  seen: Set<string>
  tools: Map<string, number>
}
const chatIndexes = new WeakMap<readonly ChatItem[], ChatIndex>()

function indexOf(items: readonly ChatItem[]): ChatIndex {
  const known = chatIndexes.get(items)
  if (known) {
    // Handed on: an older conversation given again works it out anew.
    chatIndexes.delete(items)
    return known
  }
  const seen = new Set<string>()
  const tools = new Map<string, number>()
  items.forEach((i, at) => {
    seen.add(`${i.kind}:${i.id}`)
    if (i.kind === 'tool') tools.set(i.id, at)
  })
  return { seen, tools }
}

/** A result at most this long is kept with an old call: reading it again would cost more than it holds. */
export const KEPT_RESULT_CHARS = 200

/**
 * A finished tool call kept short, for a conversation's older part: what it holds that is shown
 * only when the call is opened (a longer result, its edits' lines) is let go (the result becomes
 * ''), and read again from the file when needed. What its row shows closed stays: the name, the
 * summary, the line counts, whether it failed. The same call when there is nothing to let go.
 */
export function shedToolDetail(tool: ChatTool): ChatTool {
  // A question or a plan is small, and its row shows its result: kept whole.
  if (tool.cut || tool.result === undefined || tool.asks || tool.plan || tool.html) return tool
  const longResult = tool.result.length > KEPT_RESULT_CHARS
  const editLines = tool.edits?.some((e) => e.lines.length > 0) ?? false
  if (!longResult && !editLines) return tool
  return {
    ...tool,
    ...(longResult ? { result: '' } : {}),
    ...(editLines && tool.edits ? { edits: tool.edits.map((e) => ({ ...e, lines: [] })) } : {}),
    cut: true,
  }
}

/**
 * Entries as a phone is sent them: each call whose result is among them is one entry with its
 * result in it, kept short (shedToolDetail), and read again in full when the phone opens it. A call
 * still running, and a result whose call is not among these, stay as they are.
 */
export function shedEntryDetail(entries: readonly ChatEntry[]): ChatEntry[] {
  const calls = new Map<string, ChatTool>()
  for (const e of entries) if (e.kind === 'tool') calls.set(e.id, e)
  const short = new Map<string, ChatTool>()
  for (const e of entries) {
    const call = e.kind === 'tool-result' ? calls.get(e.toolId) : undefined
    const done = call && reduceChat([call], [e])[0]
    const kept = done?.kind === 'tool' ? shedToolDetail(done) : undefined
    if (kept?.cut) short.set(kept.id, kept)
  }
  return entries.flatMap<ChatEntry>((e) => {
    if (e.kind === 'tool') return [short.get(e.id) ?? e]
    return e.kind === 'tool-result' && short.has(e.toolId) ? [] : [e]
  })
}

/** Adds entries to the conversation: new items are appended, results fill in their tool call. */
export function reduceChat(items: readonly ChatItem[], entries: readonly ChatEntry[], codexTurn?: CodexChatTurn): ChatItem[] {
  if (!entries.length) return items as ChatItem[]
  const next = [...items]
  const { seen, tools } = indexOf(items)
  for (let e of entries) {
    if (e.kind === 'codex-turn') {
      if (codexTurn) codexTurn.firstUserIn = e.id
      continue
    }
    if (e.kind === 'user' && codexTurn?.firstUserIn) {
      if (!e.text.trimStart().startsWith('[Oyakata:')) e = { ...e, codexTurnId: codexTurn.firstUserIn }
      codexTurn.firstUserIn = null
    }
    if (e.kind === 'revision') {
      const key = `${e.item.kind}:${e.item.id}`
      const at = next.findIndex((i) => `${i.kind}:${i.id}` === key)
      if (at >= 0) next[at] = e.item
      else {
        seen.add(key)
        next.push(e.item)
      }
      continue
    }
    if (e.kind === 'tool-result') {
      const at = tools.get(e.toolId) ?? -1
      if (at >= 0) {
        const tool = next[at] as ChatTool
        // A single edit is shown with its line numbers once its result says where it went.
        const edits = e.patch && tool.edits?.length === 1 ? [{ ...tool.edits[0]!, ...e.patch }] : tool.edits
        // Questions are answered by their result.
        const asks = tool.asks && !e.isError ? answerAsks(tool.asks, e.text) : tool.asks
        const autoMode = e.isError ? autoModeBlockOf(e.text) : null
        next[at] = { ...tool, result: e.text, isError: e.isError, ...(autoMode ? { autoMode } : {}), ...(e.denial ? { denial: e.denial } : {}), ...(edits ? { edits } : {}), ...(e.images?.length ? { images: e.images, ...(e.at !== undefined ? { imagesAt: e.at } : {}) } : {}), ...(asks ? { asks } : {}) }
      }
      continue
    }
    // A line read twice (for example after the file was reopened) is not shown twice.
    const key = `${e.kind}:${e.id}`
    if (seen.has(key)) continue
    seen.add(key)
    // A report in Markdown takes the place of what its command printed just before (the same, drawn for a terminal).
    if (e.kind === 'command-output' && e.markdown && e.command) {
      const last = next.at(-1)
      if (last?.kind === 'command-output' && last.command === e.command && !last.markdown) {
        next[next.length - 1] = e
        continue
      }
    }
    if (e.kind === 'tool') tools.set(e.id, next.length)
    next.push(e)
  }
  chatIndexes.set(next, { seen, tools })
  return next
}

/**
 * A message sent from the message box that the conversation does not show
 * yet. While the agent is working, Claude Code holds it until the agent takes
 * it in, so the chat shows it above the message box meanwhile.
 */
export interface SentMessage {
  id: number
  /** A phone may send while the computer's tab is closed, without the earlier messages loaded. */
  sentAt?: number
  /**
   * When it was sent from a chat here, which knows the messages before it: tells only whether what was read of a long
   * conversation starts later, never which message it is (a record's time can be rounded to before it).
   */
  typedAt?: number
  /** The conversation it was sent into, for one the computer keeps without its chat open: another may be gone on with by the time it is. */
  conversation?: string
  /** What was typed, which the conversation will show. */
  text: string
  /** How many files went with it. */
  files?: number
  /** Where the copies of them that were sent are, to put them back in the box with it. */
  paths?: readonly string[]
  /** The user messages already in the conversation when it was sent. */
  before: readonly string[]
  /** The agent stopped working and it never showed: it seems not to have arrived. */
  lost?: boolean
  /** Since when (performance.now()) it has not shown for as long, but may still be on its way to another machine. */
  unsure?: number
  /** The agent it was sent to, or the connection it was sent over, has ended. */
  gone?: boolean
  /** Kept from before the page was opened: its agent may have ended since. */
  kept?: boolean
  /** One sent after it shows, and it does not. */
  passed?: boolean
  /** The agent has begun on it (a compaction asked for): no longer waiting to be taken. */
  begun?: boolean
  /**
   * Where it came in what the page noted, counting up (a clock cannot tell two in the same
   * millisecond apart); unset for one whose place was not noted.
   */
  order?: number
}

/**
 * The sent messages once a compaction asked for has begun (noted at `since` in the same count as
 * their `order`): the /compact that asked is no longer waiting. Claude Code records it only when
 * the compaction is done. One sent after it began did not ask for it, and waits for its turn.
 * The same list when there is none to mark.
 */
export function beginCompaction(sent: readonly SentMessage[], since: number): SentMessage[] {
  const asked = sent.find((m) => !m.lost && isCompactCommand(m.text) && (m.order ?? 0) < since)
  if (!asked || asked.begun) return sent as SentMessage[]
  return sent.map((m) => (m === asked ? { ...m, begun: true } : m))
}

const oneSpaced = (text: string): string => text.replace(/\s+/g, ' ').trim()

function sameMessage(sent: string, shown: string, files = 0): boolean {
  // Claude Code writes an attached image into the text as "[Image #1]"; the box had none.
  const a = oneSpaced(sent)
  const b = oneSpaced(shown.replace(/\[Image #\d+\]/g, ' '))
  if (a === b) return true
  // Attached files' paths come first in the message, before what was typed.
  if ((a.length >= 8 || (files > 0 && a)) && b.endsWith(a)) return true
  // The agent may record a long message differently; the start is enough to tell it apart.
  const head = Math.min(a.length, b.length, 60)
  return head >= 20 && a.slice(0, head) === b.slice(0, head)
}

/** A message's lines as the conversation shows them, with no image markers and no empty lines. */
const shownLines = (text: string): string[] => text.replace(/\[Image #\d+\]/g, ' ').split('\n').map(oneSpaced).filter(Boolean)

/** Where `lines` run, one after another, among the lines not yet counted for another message; -1 if nowhere. */
function lineRun(lines: readonly string[], among: readonly string[], counted: readonly boolean[]): number {
  for (let start = 0; start + lines.length <= among.length; start++) {
    if (lines.every((line, k) => !counted[start + k] && among[start + k] === line)) return start
  }
  return -1
}

/**
 * The sent messages that have not appeared in the conversation yet. Messages that waited together
 * may be recorded as one: Claude Code takes all it queued at once, each as a block of one message
 * (in a terminal, as its lines). So each is looked for among the lines of such a message too,
 * every line counting for one sent message only.
 */
export function unshownMessages(sent: readonly SentMessage[], items: readonly ChatItem[]): SentMessage[] {
  if (!sent.length) return sent as SentMessage[]
  // Messages counted whole for one sent message, and the lines of others counted so far.
  const whole = new Set<string>()
  const counted = new Map<string, boolean[]>()
  const linesOf = new Map<string, string[]>()
  return sent.filter((m) => {
    const before = new Set(m.before)
    const lines = shownLines(m.text)
    for (const i of items) {
      if (!lines.length || i.kind !== 'user' || before.has(i.id) || whole.has(i.id) || earlier(m, i)) continue
      const among = linesOf.get(i.id) ?? shownLines(i.text)
      linesOf.set(i.id, among)
      const marks = counted.get(i.id) ?? among.map(() => false)
      const at = lineRun(lines, among, marks)
      if (at < 0) continue
      for (let k = 0; k < lines.length; k++) marks[at + k] = true
      counted.set(i.id, marks)
      return false
    }
    // Written differently (a long message), or with its files' paths on the same line.
    const shown = items.find((i) => i.kind === 'user' && !before.has(i.id) && !earlier(m, i) && !whole.has(i.id) && !counted.has(i.id) && sameMessage(m.text, i.text, m.files))
    if (!shown) return true
    whole.add(shown.id)
    return false
  })
}

/**
 * Whether a message still not shown, with the agent no longer working, seems not to have
 * reached it. A command (`/…`, `!…`) may leave nothing in the conversation, so it is never told
 * of one. Files sent alone are recorded in the agent's own words: told only once that agent has
 * ended with no message of the person's after them. Messages that waited together may be recorded
 * as one, so holding the text is enough.
 */
export function undelivered(m: SentMessage, items: readonly ChatItem[]): boolean {
  const text = oneSpaced(m.text)
  if (/^[/!]/.test(text)) return false
  const before = new Set(m.before)
  if (!text) return !!m.files && !!m.gone && !items.some((i) => i.kind === 'user' && !before.has(i.id))
  return !items.some((i) => i.kind === 'user' && !before.has(i.id) && !earlier(m, i) && (sameMessage(m.text, i.text, m.files) || oneSpaced(i.text).includes(text)))
}

/**
 * Whether the part of the conversation that was read starts after a message was sent, with `more` of it before: where
 * the message would be was not read, and the agent has gone on since. A request of the app's own to go on (`own`) does
 * not count, as it follows an agent that ended.
 */
export function sentBeforeRead(m: SentMessage, items: readonly ChatItem[], more: boolean, own: (text: string) => boolean = () => false): boolean {
  const sent = m.sentAt ?? m.typedAt
  if (!more || sent === undefined) return false
  const first = items.find((i): i is ChatUser => i.kind === 'user' && i.at !== undefined && !own(i.text))
  return !!first && first.at! > sent
}

function earlier(m: SentMessage, item: ChatUser): boolean {
  return m.sentAt !== undefined && item.at !== undefined && item.at < m.sentAt
}

/** A file added to the message box, by dropping or pasting it. */
export interface ChatAttachment {
  /** Where the file is on this computer. */
  path: string
  /** An image the agent can see, rather than a file it can read. */
  image: boolean
}

/** Images agents can see: the types Claude Code and Codex take. */
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i

export function isImageFile(name: string): boolean {
  return IMAGE_FILE.test(name)
}

/**
 * What to paste into a terminal for files dropped (or pasted) on it, in order;
 * nothing is sent, so the user goes on typing. A path with a space is quoted,
 * as terminals do when a file is dropped on them. Claude Code turns an image
 * path pasted on its own into an attached image (quoted or not), so each image
 * goes in its own paste; anything else is pasted as paths followed by a space.
 */
export function terminalDropPastes(vendor: string, attachments: readonly ChatAttachment[]): string[] {
  const quoted = (path: string) => (/\s/.test(path) ? `"${path}"` : path)
  if (vendor === 'claude') {
    const images = attachments.filter((a) => a.image).map((a) => quoted(a.path))
    const others = attachments.filter((a) => !a.image).map((a) => quoted(a.path))
    return others.length ? [...images, `${others.join(' ')} `] : images
  }
  return attachments.length ? [`${attachments.map((a) => quoted(a.path)).join(' ')} `] : []
}

/**
 * What to paste into the agent's terminal, in order, for a message with
 * attachments; Enter follows the last paste. Claude Code turns an image path
 * pasted on its own into an attached image, so each image goes in its own
 * paste first. Codex keeps a pasted path as text and opens an image from its
 * path itself, so for Codex, as for any other file, the paths go at the top
 * of the message for the agent to read. Empty when there is nothing to send.
 *
 * Claude Code turns every line of a paste that is an image's path, alone or
 * quoted, into an attached image. An image sent by its path (`image: false`)
 * is put in backticks, which it leaves as text.
 */
export function chatPastes(vendor: string, text: string, attachments: readonly ChatAttachment[]): string[] {
  const separate = vendor === 'claude' ? attachments.filter((a) => a.image) : []
  const listed = attachments.filter((a) => !separate.includes(a)).map((a) => (vendor === 'claude' && isImageFile(a.path) ? `\`${a.path}\`` : a.path))
  const body = chatInput([...listed, text].filter((s) => s.trim()).join('\n'))
  const pastes = separate.map((a) => a.path)
  if (body) pastes.push(body)
  return pastes
}

/** The most pictures shown for the paths at the top of one message: those after them stay words. */
const PICTURES_BY_PATH_MAX = 20

/** The path a whole line of a message is, alone or in backticks (see chatPastes); null for any other line. */
function pathLine(line: string): string | null {
  const path = /^`([^`]+)`$/.exec(line)?.[1] ?? line
  // eslint-disable-next-line no-control-regex
  if (path.length > 1024 || /[\x00-\x1f]/.test(path)) return null
  if (!/^[a-z]:[\\/][^:*?"<>|]+$/i.test(path) && !/^\/[^/\s]+\/./.test(path)) return null
  return !/\s/.test(path) || /\.\w{1,12}$/.test(path) ? path : null
}

/**
 * The pictures a sent message names by their paths, with the line each is on: of the lines at its
 * top that are a file's whole path, as chatPastes puts them there, those of an image file. A path
 * among the words is none of them. `folder`: the session's, whose kind of path theirs must be.
 */
export function picturesByPath(text: string, folder?: string): { path: string; line: number }[] {
  const found: { path: string; line: number }[] = []
  let at = 0
  for (let line = 0; at <= text.length && found.length < PICTURES_BY_PATH_MAX; line++) {
    const end = text.indexOf('\n', at)
    const path = pathLine(text.slice(at, end < 0 ? undefined : end))
    if (path === null) break
    if (isImageFile(path) && (folder === undefined || isDrivePath(path) === isDrivePath(folder))) found.push({ path, line })
    if (end < 0) break
    at = end + 1
  }
  return found
}

/** A message without some of its lines, those shown as pictures (see picturesByPath). */
export function withoutLines(text: string, lines: readonly number[]): string {
  return lines.length ? text.split('\n').filter((_, line) => !lines.includes(line)).join('\n') : text
}

/**
 * The message box's text, ready to paste into the agent's terminal: line
 * breaks made plain, and control characters other than tab and line breaks
 * removed, so the text cannot press keys or end a bracketed paste early.
 * Null when there is nothing to send.
 */
export function chatInput(text: string): string | null {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
  return clean.trim() ? clean : null
}

