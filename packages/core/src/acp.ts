// The Agent Client Protocol (ACP): JSON-RPC 2.0 over an agent's standard input and output, the
// interface several coding agents offer for editors and other apps to run them (Antigravity's
// `agy acp`, Grok Build's `grok agent stdio` and others). This is the part common to all of them;
// what differs per agent is kept apart and small (see acpAgents.ts).
//
// The app is the client: it says hello (`initialize`), opens a session (`session/new`) or loads one
// (`session/load`, which replays its history as updates), sends each message (`session/prompt`,
// whose answer comes when the turn ends, with why it ended) and cancels a turn
// (`session/cancel`). The agent tells what happens as `session/update` notifications: the reply
// and the user's words in chunks, its thoughts, tool calls and their progress, its plan, the
// context used. It asks the app too: `session/request_permission`, answered with one of the
// options it gives. The app offers no file system or terminal of its own, so the agent uses its own.
//
// Agents add to the protocol and differ in details, so everything here is defensive: a line that
// cannot be understood is skipped, never fatal.

import type { ApprovalAnswer, ApprovalRequest } from './approval.ts'
import { acpChangeText } from './fileChanges.ts'
import { acpAsksOneThing, acpCardIsPlain, acpFieldsOf, acpInputSays } from './plainYes.ts'
import { isRecord, num, recordOfLine, str } from './records.ts'

type RpcId = number | string

/** One change to a session, as the app needs it. */
export type AcpUpdate =
  | { type: 'chunk'; role: 'user' | 'agent' | 'thought'; messageId?: string; text?: string; image?: string }
  | {
      type: 'tool-call'
      toolCallId: string
      /** Set on the first update of a call; later ones say only what changed. */
      started: boolean
      title?: string
      kind?: string
      status?: 'pending' | 'in_progress' | 'completed' | 'failed'
      /** Text it shows: its output, or what it says it does. */
      text?: string
      /** The files it touches. */
      paths?: string[]
      diffs?: { path: string; oldText?: string; newText: string }[]
      /** Images its result holds (an image file read), as data URLs. */
      images?: string[]
      /** Said by the app with `images`: they are files a tool saved, which its content does not take away. */
      imagesMade?: true
      /** Files it saved images to (an image made), when it says. */
      imageFiles?: string[]
      rawInput?: unknown
    }
  | { type: 'plan'; entries: { content: string; status: 'pending' | 'in_progress' | 'completed' }[] }
  | { type: 'config'; options: AcpSelectOption[] }
  | { type: 'usage'; used: number; size: number }
  | { type: 'mode'; modeId: string }
  | { type: 'title'; title: string }
  /** The slash commands the agent takes, whole each time it says (an empty list clears them). */
  | { type: 'commands'; commands: { name: string; description?: string }[] }

export type AcpEvent =
  | { kind: 'response'; id: RpcId; result?: unknown; error?: string; authRequired?: true }
  | { kind: 'update'; sessionId: string; update: AcpUpdate }
  | {
      kind: 'permission'
      rpcId: RpcId
      sessionId: string
      toolCallId: string
      title: string
      /** It came with no title: `title` is the app's own. */
      untitled?: true
      toolKind?: string
      rawInput?: unknown
      /** What its content says, and the changes it holds. */
      texts?: string[]
      diffs?: { path: string; oldText?: string; newText: string }[]
      options: { optionId: string; name: string; kind: string }[]
      /** See acpAsksOneThing. */
      oneThing?: true
    }
  /** A request the app does not answer, declined at once so the agent never waits. */
  | { kind: 'unsupported-request'; rpcId: RpcId; method: string; params: unknown }

const MAX_LINE = 4_000_000
const rpcIdOf = (v: unknown): RpcId | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.length <= 200 ? v : undefined)

const TOOL_STATUSES = new Set(['pending', 'in_progress', 'completed', 'failed'])
const PLAN_STATUSES = new Set(['pending', 'in_progress', 'completed'])

/**
 * An agent's error text. A refused turn often comes back as a bare "Internal error" with the real reason in
 * `data` (a string, or an object with a message), so add that, unless it only repeats the message.
 */
export function acpErrorText(error: Record<string, unknown>): string {
  const message = str(error.message) ?? 'Failed'
  const data = error.data
  const detail = (str(data) ?? (isRecord(data) ? (str(data.message) ?? str(data.error) ?? str(data.details)) : undefined))?.trim()
  if (!detail || message.includes(detail)) return message
  return `${message}: ${detail.slice(0, 500)}`
}

/** Reads one line from an ACP agent. Lines the app has no use for give nothing. */
export function parseAcpLine(line: string): AcpEvent[] {
  if (!line || line.length > MAX_LINE) return []
  const o = recordOfLine(line)
  if (!o) return []
  const method = str(o.method)
  const id = rpcIdOf(o.id)
  if (!method) {
    if (id === undefined) return []
    if (!isRecord(o.error)) return [{ kind: 'response', id, result: o.result }]
    return [{ kind: 'response', id, error: acpErrorText(o.error), ...(o.error.code === -32000 ? { authRequired: true } : {}) }]
  }
  const params = isRecord(o.params) ? o.params : {}
  if (id !== undefined) {
    if (method === 'session/request_permission') {
      const permission = permissionRequest(id, params)
      if (permission) return [permission]
    }
    return [{ kind: 'unsupported-request', rpcId: id, method, params: o.params }]
  }
  if (method !== 'session/update') return []
  const sessionId = str(params.sessionId)
  const update = isRecord(params.update) ? sessionUpdate(params.update) : null
  return sessionId && update ? [{ kind: 'update', sessionId, update }] : []
}

function permissionRequest(id: RpcId, p: Record<string, unknown>): AcpEvent | null {
  const sessionId = str(p.sessionId)
  const call = isRecord(p.toolCall) ? p.toolCall : null
  const toolCallId = call ? str(call.toolCallId) : undefined
  const options = (Array.isArray(p.options) ? p.options : []).filter(isRecord).flatMap((o) => {
    const optionId = str(o.optionId)
    return optionId ? [{ optionId, name: str(o.name) ?? optionId, kind: str(o.kind) ?? '' }] : []
  })
  if (!sessionId || !call || !toolCallId || !options.length) return null
  const kind = str(call.kind)
  const { texts, diffs } = contentOf(call.content)
  return {
    kind: 'permission',
    rpcId: id,
    sessionId,
    toolCallId,
    title: str(call.title) ?? 'A tool',
    ...(str(call.title) === undefined ? { untitled: true as const } : {}),
    ...(kind ? { toolKind: kind } : {}),
    ...(call.rawInput !== undefined ? { rawInput: call.rawInput } : {}),
    ...(texts.length ? { texts } : {}),
    ...(diffs.length ? { diffs } : {}),
    options,
    ...(acpAsksOneThing(p) ? { oneThing: true as const } : {}),
  }
}

/** The texts and the changes a tool call's content holds. */
function contentOf(raw: unknown): { texts: string[]; diffs: { path: string; oldText?: string; newText: string }[] } {
  const content = Array.isArray(raw) ? raw.filter(isRecord) : []
  const texts = content.flatMap((c) => (c.type === 'content' ? [blockText(c.content)].filter((t): t is string => !!t) : []))
  const diffs = content.flatMap((c) => {
    const path = str(c.path)
    const newText = str(c.newText)
    return c.type === 'diff' && path && newText !== undefined ? [{ path, newText, ...(str(c.oldText) !== undefined ? { oldText: str(c.oldText)! } : {}) }] : []
  })
  return { texts, diffs }
}

/** The text of a content block, or of a tool call's content. */
function blockText(block: unknown): string | undefined {
  if (!isRecord(block)) return undefined
  if (block.type === 'text') return str(block.text)
  if (block.type === 'resource_link') return str(block.uri)
  if (block.type === 'resource' && isRecord(block.resource)) return str(block.resource.text)
  return undefined
}

function blockImage(block: unknown): string | undefined {
  if (!isRecord(block) || block.type !== 'image') return undefined
  const data = str(block.data)
  const type = str(block.mimeType)
  return data && type && /^image\/(png|jpeg|gif|webp)$/.test(type) ? `data:${type};base64,${data}` : undefined
}

/** The files an image-making tool says it saved (Grok Build's `ImageGen` and `ImageEdit` results give `path`). */
function madeImageFiles(rawOutput: unknown): string[] {
  if (!isRecord(rawOutput) || (rawOutput.type !== 'ImageGen' && rawOutput.type !== 'ImageEdit')) return []
  const path = str(rawOutput.path)
  return path ? [path] : []
}

export interface AcpSelectOption {
  id: string
  name: string
  current: string
  choices: { value: string; name: string }[]
}

/** The choices offered by this session, including options grouped by provider. */
export function acpSelectOptions(raw: unknown): AcpSelectOption[] {
  if (!Array.isArray(raw)) return []
  const options: AcpSelectOption[] = []
  for (const item of raw) {
    if (!isRecord(item) || item.type !== 'select' || typeof item.id !== 'string' || !['model', 'mode', 'effort'].includes(item.id) ||
        typeof item.name !== 'string' || typeof item.currentValue !== 'string' || !Array.isArray(item.options)) continue
    const choices: AcpSelectOption['choices'] = []
    for (const group of item.options) {
      for (const choice of isRecord(group) && Array.isArray(group.options) ? group.options : [group]) {
        if (isRecord(choice) && typeof choice.value === 'string' && typeof choice.name === 'string') {
          choices.push({ value: choice.value, name: choice.name })
        }
      }
    }
    if (choices.length) options.push({ id: item.id, name: item.name, current: item.currentValue, choices })
  }
  return options
}

function sessionUpdate(u: Record<string, unknown>): AcpUpdate | null {
  switch (u.sessionUpdate) {
    case 'config_option_update':
      return Array.isArray(u.configOptions) ? { type: 'config', options: acpSelectOptions(u.configOptions) } : null
    case 'user_message_chunk':
    case 'agent_message_chunk':
    case 'agent_thought_chunk': {
      const role = u.sessionUpdate === 'user_message_chunk' ? 'user' : u.sessionUpdate === 'agent_message_chunk' ? 'agent' : 'thought'
      const text = blockText(u.content)
      const image = blockImage(u.content)
      if (text === undefined && image === undefined) return null
      const messageId = str(u.messageId)
      return { type: 'chunk', role, ...(messageId ? { messageId } : {}), ...(text !== undefined ? { text } : {}), ...(image ? { image } : {}) }
    }
    case 'tool_call':
    case 'tool_call_update': {
      const toolCallId = str(u.toolCallId)
      if (!toolCallId) return null
      const content = Array.isArray(u.content) ? u.content.filter(isRecord) : []
      const { texts, diffs } = contentOf(content)
      const images = content.flatMap((c) => (c.type === 'content' ? [blockImage(c.content)].filter((t): t is string => !!t) : []))
      const imageFiles = madeImageFiles(u.rawOutput)
      const paths = (Array.isArray(u.locations) ? u.locations : []).filter(isRecord).flatMap((l) => (str(l.path) ? [str(l.path)!] : []))
      const status = str(u.status)
      const title = str(u.title)
      const kind = str(u.kind)
      return {
        type: 'tool-call',
        toolCallId,
        started: u.sessionUpdate === 'tool_call',
        ...(title ? { title } : {}),
        ...(kind ? { kind } : {}),
        ...(status && TOOL_STATUSES.has(status) ? { status: status as 'pending' | 'in_progress' | 'completed' | 'failed' } : {}),
        // An omitted content field keeps the previous output. An empty list clears it.
        ...(Array.isArray(u.content) ? { text: texts.join('\n') } : {}),
        ...(paths.length ? { paths } : {}),
        ...(diffs.length ? { diffs } : {}),
        ...(images.length ? { images } : {}),
        ...(imageFiles.length ? { imageFiles } : {}),
        ...(u.rawInput !== undefined ? { rawInput: u.rawInput } : {}),
      }
    }
    case 'plan': {
      const entries = (Array.isArray(u.entries) ? u.entries : []).filter(isRecord).flatMap((e) => {
        const content = str(e.content)
        const status = str(e.status)
        return content ? [{ content, status: (status && PLAN_STATUSES.has(status) ? status : 'pending') as 'pending' | 'in_progress' | 'completed' }] : []
      })
      return { type: 'plan', entries }
    }
    case 'usage_update': {
      const used = num(u.used)
      const size = num(u.size)
      return used !== undefined && size ? { type: 'usage', used, size } : null
    }
    case 'session_info_update': {
      const title = str(u.title)
      return title ? { type: 'title', title } : null
    }
    case 'current_mode_update': {
      const modeId = str(u.currentModeId) ?? str(u.modeId)
      return modeId ? { type: 'mode', modeId } : null
    }
    case 'available_commands_update': {
      const seen = new Set<string>()
      const commands = (Array.isArray(u.availableCommands) ? u.availableCommands : []).filter(isRecord).flatMap((c) => {
        // Written with or without the slash; the app's own names have none.
        const name = str(c.name)?.trim().replace(/^\/+/, '')
        if (!name || /\s/.test(name) || name.length > 100 || seen.has(name)) return []
        seen.add(name)
        const description = str(c.description)?.trim()
        return [{ name, ...(description ? { description: description.slice(0, 300) } : {}) }]
      })
      return { type: 'commands', commands: commands.slice(0, 200) }
    }
    default:
      return null
  }
}

// --- What the app sends ---

const request = (id: RpcId, method: string, params: Record<string, unknown>) => JSON.stringify({ jsonrpc: '2.0', id, method, params })

/** Hello: the protocol's version, and that the app offers no file system or terminal of its own. */
export function acpInitializeLine(id: RpcId, version: string): string {
  return request(id, 'initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'oyakata', title: 'Oyakata', version },
  })
}

/**
 * Whether the agent says, in its answer to the hello, that it takes images in a prompt
 * (`agentCapabilities.promptCapabilities.image`). Undefined when it gave no capabilities at all, so
 * nothing is known; false when it gave them without images (a prompt of text and links is all the
 * protocol requires of it).
 */
export function acpPromptImages(result: unknown): boolean | undefined {
  const caps = isRecord(result) && isRecord(result.agentCapabilities) ? result.agentCapabilities : undefined
  if (!caps) return undefined
  return isRecord(caps.promptCapabilities) && caps.promptCapabilities.image === true
}

/** Whether the agent says, in its answer to the hello, that a session can work in more folders than its own. */
export function acpTakesFolders(result: unknown): boolean {
  const caps = isRecord(result) && isRecord(result.agentCapabilities) ? result.agentCapabilities.sessionCapabilities : undefined
  return isRecord(caps) && isRecord(caps.additionalDirectories)
}

/**
 * Whether the agent says, in its answer to the hello, that it lists the sessions it keeps (`session/list`).
 * OpenCode before 2 says so but lists only those of the folder it was started in, so it is not asked.
 */
export function acpListsSessions(result: unknown): boolean {
  const agent = isRecord(result) && isRecord(result.agentInfo) ? result.agentInfo : undefined
  if (agent?.name === 'OpenCode' && /^[01]\./.test(String(agent.version))) return false
  const caps = isRecord(result) && isRecord(result.agentCapabilities) ? result.agentCapabilities.sessionCapabilities : undefined
  return isRecord(caps) && isRecord(caps.list)
}

/** Asks for the sessions the agent keeps, of every folder, a page at a time. */
export function acpListSessionsLine(id: RpcId, cursor?: string): string {
  return request(id, 'session/list', cursor ? { cursor } : {})
}

export interface AcpListedSession {
  id: string
  cwd: string
  title: string
  updatedAt: number
}

/** A page of `session/list`: the sessions with a folder, without those another session started for its own work. */
export function acpListedSessions(result: unknown): { sessions: AcpListedSession[]; next?: string } {
  if (!isRecord(result) || !Array.isArray(result.sessions)) return { sessions: [] }
  const sessions = result.sessions.flatMap((s): AcpListedSession[] => {
    if (!isRecord(s) || typeof s.sessionId !== 'string' || typeof s.cwd !== 'string' || !s.cwd) return []
    if (isRecord(s._meta) && Object.values(s._meta).some((m) => isRecord(m) && typeof m.parentID === 'string')) return []
    const at = typeof s.updatedAt === 'string' ? Date.parse(s.updatedAt) : NaN
    return [{ id: s.sessionId, cwd: s.cwd, title: typeof s.title === 'string' ? s.title.trim().slice(0, 200) : '', updatedAt: Number.isFinite(at) ? at : 0 }]
  })
  return { sessions, ...(typeof result.nextCursor === 'string' && result.nextCursor ? { next: result.nextCursor } : {}) }
}

/** Opens a new session in a folder, with `folders` beside it (only for an agent that takes them, see acpTakesFolders). */
export function acpNewSessionLine(id: RpcId, cwd: string, folders: readonly string[] = []): string {
  return request(id, 'session/new', { cwd, ...(folders.length ? { additionalDirectories: folders } : {}), mcpServers: [] })
}

/** Sets the session's mode, once it is open and before its first prompt. */
export function acpSetModeLine(id: RpcId, sessionId: string, modeId: string): string {
  return request(id, 'session/set_mode', { sessionId, modeId })
}

/** Loads a session the agent keeps: its history comes back as updates, then the answer. Its `folders` are not kept by the agent: all are said again. */
export function acpLoadSessionLine(id: RpcId, sessionId: string, cwd: string, folders: readonly string[] = []): string {
  return request(id, 'session/load', { sessionId, cwd, ...(folders.length ? { additionalDirectories: folders } : {}), mcpServers: [] })
}

/** Copies a session the agent keeps into a new one of its own (the answer holds the new session's ID). */
export function acpForkSessionLine(id: RpcId, sessionId: string, cwd: string): string {
  return request(id, 'session/fork', { sessionId, cwd, mcpServers: [] })
}

// A note for the agent sits between these marks, so a replayed message can drop it whatever it said
// when it was sent (the wording of a note changes from one version to the next).
const NOTE_OPEN = '<oyakata-note>'
const NOTE_CLOSE = '</oyakata-note>'

/** What the person typed, without the notes sent to the agent along with it. */
export const withoutAcpNote = (text: string): string => text.replace(/<oyakata-note>[\s\S]*?<\/oyakata-note>/g, '')

/** A message from the user, with images (data URLs) before the text. */
export function acpPromptLine(id: RpcId, sessionId: string, text: string, images: readonly string[] = [], note = ''): string {
  const prompt: Record<string, unknown>[] = []
  for (const url of images) {
    const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url)
    if (m) prompt.push({ type: 'image', mimeType: m[1], data: m[2] })
  }
  if (text) prompt.push({ type: 'text', text })
  // A note for the agent only (the chat shows what the person typed). After the text, so a message
  // that starts with a slash command still starts with it.
  if (note && text) prompt.push({ type: 'text', text: `${NOTE_OPEN}\n${note}\n${NOTE_CLOSE}` })
  return request(id, 'session/prompt', { sessionId, prompt })
}

/** Stops the turn under way (a notification: no answer). */
export function acpCancelLine(sessionId: string): string {
  return JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } })
}

/** Answers a permission request with one of its options, or as cancelled. */
export function acpPermissionAnswerLine(rpcId: RpcId, optionId: string | null): string {
  return JSON.stringify({ jsonrpc: '2.0', id: rpcId, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } })
}

/** Declines a request the app does not answer. */
export function acpDeclineLine(rpcId: RpcId, method: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Oyakata does not answer ${method}` } })
}

/**
 * Why a turn ended, from the answer to its prompt, as a status event in the shape the hooks report
 * (see claudeStream.ts): stopped by the user, failed, or done.
 */
export function acpTurnEndStatus(result: unknown, error: string | undefined): { name: 'Stop' | 'StopFailure' | 'Interrupt' } {
  if (error !== undefined) return { name: 'StopFailure' }
  const reason = isRecord(result) ? str(result.stopReason) : undefined
  if (reason === 'cancelled') return { name: 'Interrupt' }
  if (reason === 'refusal') return { name: 'StopFailure' }
  return { name: 'Stop' }
}

// --- Asked of the user, answered from the chat ---

type Permission = Extract<AcpEvent, { kind: 'permission' }>

const DETAIL_LIMIT = 4000
const clipped = (text: string) => (text.length > DETAIL_LIMIT ? `${text.slice(0, DETAIL_LIMIT)}\n… (${text.length - DETAIL_LIMIT} more characters)` : text)

/**
 * What Yes gives and what the other button gives: this one time, else the first of the agent's "always"
 * choices; the button, the next "always" choice. Never the same choice twice.
 */
function allowChoices(ask: Permission): { yes?: Permission['options'][number]; more?: Permission['options'][number] } {
  const once = ask.options.find((o) => o.kind === 'allow_once')
  const always = ask.options.filter((o) => o.kind === 'allow_always')
  return once ? { yes: once, more: always[0] } : { yes: always[0], more: always[1] }
}

/** `whole`: shown with its unchanged lines too, as nothing else on the card says them. */
type Change = NonNullable<Permission['diffs']>[number] & { whole?: boolean }

/** The changes a call holds, as lines taken out and put in, each file named unless the heading names the one there is. */
function diffText(diffs: readonly Change[], named: boolean): string {
  return diffs.map((d) => [...(named ? [d.path] : []), acpChangeText(d, d.whole)].join('\n')).join('\n\n')
}

/** What the frame holds: its parts one under the other, the changes last, and the line at which those begin. */
function frame(parts: readonly string[], changes?: string): { detail: string; diffFrom?: number } {
  const above = parts.join('\n\n')
  if (changes === undefined) return { detail: above }
  return parts.length ? { detail: `${above}\n\n${changes}`, diffFrom: above.split('\n').length + 1 } : { detail: changes, diffFrom: 0 }
}

/**
 * The changes to show as lines: those the input does not say, and those an edit's input gives as
 * texts of their own, which read better so (the input then goes without them, see inputBeside).
 */
function changesToShow(ask: Permission): Change[] {
  const says = acpInputSays(ask.rawInput, ask.title)
  return (ask.diffs ?? []).flatMap((d): Change[] => {
    if (!says.change(d)) return [d]
    // Lines do not say how they end, nor whether the last one does.
    const sameEnds = !`${d.oldText ?? ''}${d.newText}`.includes('\r') && (!d.oldText || d.oldText.endsWith('\n') === d.newText.endsWith('\n'))
    return sameEnds && fieldsShown(ask, d).length ? [{ ...d, whole: true }] : []
  })
}

/** The fields of an edit's input whose texts a change shows as lines. */
function fieldsShown(ask: Permission, d: Change): string[] {
  const input = typeof ask.rawInput === 'string' ? { content: ask.rawInput } : ask.rawInput
  if (ask.toolKind !== 'edit' || !isRecord(input) || d.newText === d.oldText) return []
  return (acpFieldsOf(input, d) ?? []).filter((key) => String(input[key]).trim())
}

/**
 * An edit's input without the texts that the changes under it show as lines; undefined when that was
 * all. Where nothing is taken out, the field that says what is put in stays, with "…" for its text.
 */
function inputBeside(ask: Permission, changes: readonly Change[]): unknown {
  const shown = new Map(changes.flatMap((d) => fieldsShown(ask, d).map((key) => [key, d.oldText ? undefined : '…'] as const)))
  if (!shown.size || !isRecord(ask.rawInput)) return shown.size ? undefined : ask.rawInput
  const rest = Object.entries(ask.rawInput).flatMap(([key, value]) => (!shown.has(key) ? [[key, value]] : shown.get(key) ? [[key, shown.get(key)]] : []))
  return rest.length ? Object.fromEntries(rest) : undefined
}

/**
 * The chat's approval for a permission request: Yes, the agent's "always" choice if it gives one, No.
 * A plan or a diff is shown as one only where the request surely is one; whatever it holds that such a
 * form does not show (its title, its texts, the rest of its input) stays in the frame below. What is
 * given both in its input and beside it is shown once.
 */
export function acpApproval(id: string, sessionId: string, ask: Permission): ApprovalRequest {
  const { yes, more } = allowChoices(ask)
  const says = acpInputSays(ask.rawInput, ask.title)
  const texts = (ask.texts ?? []).filter((text) => !says.text(text))
  const diffs = changesToShow(ask)
  // A plan to go ahead with, only where its input says which: the rest of the input and texts that say otherwise stay below it.
  const inputPlan = ask.toolKind === 'switch_mode' && isRecord(ask.rawInput) ? str(ask.rawInput.plan)?.trim() || undefined : undefined
  if (inputPlan) {
    const { plan: _, ...rest } = ask.rawInput as Record<string, unknown>
    const below = [...texts.filter((text) => text.trim() !== inputPlan), ...(Object.keys(rest).length ? [JSON.stringify(rest, null, 2)] : [])]
    return card(id, sessionId, ask, { summary: ask.title, ...frame(below, diffs.length ? diffText(diffs, true) : undefined), planText: inputPlan }, yes, more)
  }
  const given = inputBeside(ask, diffs)
  const input = given === undefined ? undefined : typeof given === 'string' ? given : JSON.stringify(given, null, 2)
  // Changes found only in its content, shown as a diff. Its heading names the file only for an edit whose title says no more than that.
  if (diffs.length && input === undefined) {
    const path = diffs[0]!.path
    const onlyTheFile = diffs.length === 1 && ask.toolKind === 'edit' && [path, path.split(/[\\/]/).pop()].includes(ask.title.trim())
    return card(id, sessionId, ask, { summary: onlyTheFile ? path : ask.title, ...frame(texts, diffText(diffs, !onlyTheFile)) }, yes, more)
  }
  // Its input is what the card shows; its texts and changes follow it.
  const base = input ?? ask.title
  return card(id, sessionId, ask, { summary: ask.title, ...frame([base, ...texts.filter((text) => text !== base)], diffs.length ? diffText(diffs, true) : undefined) }, yes, more)
}

type Option = Permission['options'][number]

function card(id: string, sessionId: string, ask: Permission, shown: { summary: string; detail: string; planText?: string; diffFrom?: number }, yes?: Option, more?: Option): ApprovalRequest {
  const detail = clipped(shown.detail)
  const own = [...(ask.toolKind ? [] : ['toolName' as const]), ...(!ask.untitled || shown.summary !== ask.title ? [] : ['summary' as const, ...(detail === ask.title ? ['detail' as const] : [])])]
  return {
    id,
    sessionId,
    toolName: ask.toolKind ?? 'Tool',
    summary: shown.summary,
    detail,
    ...(own.length ? { appWords: own } : {}),
    ...(shown.planText ? { planText: shown.planText } : {}),
    ...(shown.diffFrom !== undefined ? { diffFrom: shown.diffFrom } : {}),
    suggestions: more ? [{ label: more.name, update: { acpOptionId: more.optionId } }] : [],
    answerInTerminal: false,
    viaStream: true,
    // With no permission for this one time alone, Yes is named by what it gives; a nameless one keeps Yes.
    ...(ask.options.some((o) => o.kind === 'allow_once') || !yes?.name.trim() ? {} : { yesLabel: yes.name }),
    ...(ask.oneThing && yes?.kind === 'allow_once' && acpCardIsPlain(ask.title, ask.rawInput, ask.diffs?.[0], { summary: shown.summary, detail }) ? { plainYes: true as const } : {}),
  }
}

/** The line that answers it: the option that matches the user's answer. No answer cancels it. */
export function acpApprovalAnswerLine(ask: Permission, answer: ApprovalAnswer | null): string {
  if (!answer) return acpPermissionAnswerLine(ask.rpcId, null)
  if (answer.behavior === 'allow') {
    const { yes, more } = allowChoices(ask)
    const picked = answer.suggestion === 0 ? more : yes
    return acpPermissionAnswerLine(ask.rpcId, picked?.optionId ?? null)
  }
  const no = ask.options.find((o) => o.kind === 'reject_once') ?? ask.options.find((o) => o.kind === 'reject_always')
  return acpPermissionAnswerLine(ask.rpcId, no?.optionId ?? null)
}

/** Sets one of the agent's config options for a session, such as its model or its thinking level. */
export function acpSetConfigLine(id: RpcId, sessionId: string, configId: string, value: string): string {
  return request(id, 'session/set_config_option', { sessionId, configId, value })
}
