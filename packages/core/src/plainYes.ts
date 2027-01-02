// Whether "Yes" to a permission request allows one thing, once, and the chat's card says all of it
// (see ApprovalRequest.plainYes). The rule: what was asked can be put together again from the words
// on the card alone. Each reader of requests asks here with what the agent sent and the card it made
// of it. What hangs on the session's folder, which a reader does not know, it puts in
// `plainWhere`, and the app, which does, settles it (plainHere).
//
// The forms are a short list. Each names its fields and gives the frame's text anew from them, and
// the card has to hold that very text. Any other tool, kind, field or value, and any text made
// shorter, is answered with the card's buttons. Add a form only with that rule in mind: when in
// doubt, leave it out.

import { parsePlace } from './place.ts'
import { isRecord, str } from './records.ts'

/** What has to be so of the session's folder for a Yes to be plain. */
export interface PlainWhere {
  /** It runs there: has to be the session's folder, as the card names no other. */
  at?: string
  /** What it asks to reach: has to be in the session's folder. */
  reaches?: string
}

/**
 * The mark of a request, for the reader to put on it: with `where`, only once that is settled. One
 * that says where it runs (`at` is given) is plain only when it does: never with the place not known.
 */
export const plainMark = (plain: boolean, where: PlainWhere = {}): { plainYes?: true; plainWhere?: PlainWhere } =>
  !plain || ('at' in where && !where.at) ? {} : where.at === undefined && where.reaches === undefined ? { plainYes: true } : { plainWhere: where }

/** A path to compare: as Windows compares them where it is one of Windows'. Empty: not a whole path, so not known where it is. */
function written(path: string): string {
  const plain = path.replace(/^\\\\\?\\(?=[a-z]:)/i, '')
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(plain)
  if (!windows && !plain.startsWith('/')) return ''
  return (windows ? plain.replace(/\\/g, '/').toLowerCase() : plain).replace(/\/+$/, '')
}

/** The request with its mark settled. `folder`: the session's; not known, nothing is plain that hangs on it. */
export function plainHere<R extends { plainYes?: true; plainWhere?: PlainWhere }>(request: R, folder: string | undefined): R {
  const { plainWhere, ...settled } = request
  if (!plainWhere) return request
  const its = folder && written(parsePlace(folder)?.path ?? folder)
  const same = (path: string) => !!its && written(path) === its
  const inside = (path: string) => !!its && written(path).startsWith(its + '/') && !path.split(/[\\/]/).some((step) => step === '..' || step === '.')
  const plain = (plainWhere.at === undefined || same(plainWhere.at)) && (plainWhere.reaches === undefined || same(plainWhere.reaches) || inside(plainWhere.reaches))
  return { ...settled, ...(plain ? { plainYes: true as const } : {}) } as R
}

const unset = (value: unknown) => value === undefined || value === null

/** Only these fields say anything. */
const only = (o: Record<string, unknown>, known: readonly string[]) => Object.keys(o).every((key) => known.includes(key) || unset(o[key]))

const filled = (value: unknown): value is Record<string, unknown> => isRecord(value) && Object.keys(value).length > 0

/** What a card says: its line beside the tool's name, its frame, and beside those a reason, or how a command runs. */
export interface CardSays {
  summary: string
  detail: string
  reason?: string
  timeoutMs?: number
  inBackground?: true
}

const json = (value: unknown) => JSON.stringify(value, null, 2)

/** A value that reads the same written out again: a number beyond these may have lost digits as it was read. */
const readsSame = (value: unknown): boolean =>
  typeof value === 'number' ? Math.abs(value) <= Number.MAX_SAFE_INTEGER
  : Array.isArray(value) ? value.every(readsSame) : !isRecord(value) || Object.values(value).every(readsSame)

/** One line, each space in it seen as one: what a card's heading says as it is. */
const asOneLine = (text: unknown): text is string => typeof text === 'string' && /^(?:\S|\u3000)+(?: (?:\S|\u3000)+)*$/.test(text)

/** Said to be off, or not said. */
const off = (value: unknown) => unset(value) || value === false

type ToolForm = { fields: readonly string[]; frame: (input: Record<string, unknown>, card: CardSays) => string | undefined; summary?: string }

const command: ToolForm = {
  // The last may be there only as false.
  fields: ['command', 'description', 'timeout', 'run_in_background', 'dangerouslyDisableSandbox'],
  frame: (i, card) => (typeof i.command === 'string' && (i.timeout ?? undefined) === card.timeoutMs && (off(i.run_in_background) ? undefined : i.run_in_background) === card.inBackground
    && off(i.dangerouslyDisableSandbox) ? i.command : undefined),
  summary: 'description',
}
const marked = (text: string, mark: string) => text.split('\n').map((line) => `${mark} ${line}`).join('\n')

/** The tools of Claude Code, and of Codex in a terminal, that Enter may allow: `summary`, the field the heading says. */
const TOOL_FORMS: Record<string, ToolForm> = {
  Bash: command,
  PowerShell: command,
  Write: { fields: ['file_path', 'content'], frame: (i) => (typeof i.content === 'string' ? i.content : undefined), summary: 'file_path' },
  Edit: {
    fields: ['file_path', 'old_string', 'new_string', 'replace_all'],
    frame: (i) => (typeof i.old_string === 'string' && i.old_string && typeof i.new_string === 'string' && off(i.replace_all) ? `${marked(i.old_string, '-')}\n${marked(i.new_string, '+')}` : undefined),
    summary: 'file_path',
  },
  Read: { fields: ['file_path', 'offset', 'limit', 'pages'], frame: (i) => (typeof i.file_path !== 'string' ? undefined : Object.keys(i).length === 1 ? i.file_path : json(i)) },
  WebFetch: { fields: ['url', 'prompt'], frame: (i) => json(i) },
  WebSearch: { fields: ['query', 'mode', 'allowed_domains', 'blocked_domains'], frame: (i) => json(i) },
}

/** A tool call as Claude Code, and Codex in a terminal, ask about it. */
export function toolYesIsPlain(tool: string, input: unknown, card: CardSays): boolean {
  if (!filled(input) || !readsSame(input)) return false
  // A tool of an MCP server: its frame holds its whole input.
  if (/^mcp__[\w.-]+$/.test(tool)) return card.detail === json(input)
  const form = Object.hasOwn(TOOL_FORMS, tool) ? TOOL_FORMS[tool]! : undefined
  const frame = form?.frame(input, card)
  if (!form || !frame?.trim() || card.detail !== frame || !only(input, form.fields)) return false
  const named = form.summary && input[form.summary]
  // The heading leaves its line out where the frame says the same.
  return !form.summary || (form.summary === 'description' && unset(named)) || (asOneLine(named) && named === card.summary && named !== frame)
}

/** What the hook of Claude Code, and of Codex in a terminal, says around a tool call. */
const HOOK_SAID = ['session_id', 'transcript_path', 'cwd', 'scratchpad_dir', 'prompt_id', 'turn_id', 'permission_mode', 'effort', 'model', 'context_window', 'hook_event_name',
  'tool_name', 'tool_input', 'tool_use_id', 'permission_suggestions', 'mcp_server', 'agent_id', 'agent_type']

/** See plainMark. `body`: the hook's. */
export const hookPlain = (body: Record<string, unknown>, card: CardSays) =>
  plainMark(toolYesIsPlain(String(body.tool_name), body.tool_input, card) && only(body, HOOK_SAID), { at: str(body.cwd) })

const STREAM_SAID = ['subtype', 'tool_name', 'input', 'tool_use_id', 'permission_suggestions', 'mcp_server', 'agent_id', 'display_name',
  'description', 'decision_reason', 'decision_reason_type', 'blocked_path', 'server_policy_ask_only']

/**
 * The same for a request in Claude Code's stream. It says more, and has a reason where it would say
 * more than that a command needs a yes (checked with Claude Code 2.1.358).
 */
export function streamPlain(r: Record<string, unknown>, card: CardSays): { plainYes?: true; plainWhere?: PlainWhere } {
  const usual = unset(r.decision_reason)
    ? unset(r.decision_reason_type) || r.decision_reason_type === 'subcommandResults'
    : r.decision_reason === 'This command requires approval' && r.decision_reason_type === 'other'
  const description = str(r.description)
  const plain = toolYesIsPlain(String(r.tool_name), r.input, card) && only(r, STREAM_SAID) && usual && !r.server_policy_ask_only
    // It says again what is in the input: a command's own description, the end of a path, an address.
    && (unset(r.description) || (!!description && textsOf(r.input).some((text) => text.endsWith(description))))
    && (unset(r.blocked_path) || typeof r.blocked_path === 'string')
  return plainMark(plain, { reaches: str(r.blocked_path) })
}

/** A command, as Codex's app-server asks about it. Its reason stands on the card beside the command. */
export function codexYesIsPlain(method: string, p: Record<string, unknown>, card: CardSays): boolean {
  return method === 'item/commandExecution/requestApproval'
    && !!str(p.command)?.trim() && card.detail === p.command
    && (unset(p.reason) ? card.reason === undefined : asOneLine(p.reason) && card.reason === p.reason)
    && (unset(p.kind) || p.kind === 'command')
    && (unset(p.environmentId) || p.environmentId === 'local')
    // The choices beside "accept" have buttons of their own.
    && only(p, ['threadId', 'turnId', 'itemId', 'startedAtMs', 'kind', 'environmentId', 'command', 'reason', 'cwd', 'commandActions', 'availableDecisions', 'proposedExecpolicyAmendment'])
}

/** Every text in a value. */
const textsOf = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(textsOf) : isRecord(value) ? Object.values(value).flatMap(textsOf) : []

/** Names of fields that hold what is put in, what that takes the place of, the file, and a command. Names are compared without case and "_". */
const PUT_IN = ['content', 'contents', 'codecontent', 'filetext', 'text', 'new', 'newstring', 'newstr', 'newtext', 'replacementcontent']
const TAKEN_OUT = ['old', 'oldstring', 'oldstr', 'oldtext', 'targetcontent']
const PATHS = ['path', 'filepath', 'file', 'filename', 'absolutepath', 'targetfile']
const COMMANDS = ['command', 'commandline', 'cmd']
/** What each kind of call is made of: a field of each of `one`, and nothing but those and `also`. */
const ACP_FORMS: Record<string, { one: readonly (readonly string[])[]; also: readonly string[] }> = {
  execute: { one: [COMMANDS], also: ['cwd', 'workdir', 'workingdirectory', 'description'] },
  read: { one: [PATHS], also: ['offset', 'limit', 'line', 'startline', 'endline'] },
  search: { one: [['pattern', 'query']], also: [...PATHS, 'directory', 'dirpath', 'glob', 'include'] },
  fetch: { one: [['url']], also: ['prompt'] },
  edit: { one: [PATHS, PUT_IN], also: TAKEN_OUT },
}
const plainName = (key: string) => key.toLowerCase().replaceAll('_', '')
const named = (o: Record<string, unknown>, names: readonly string[]) => Object.keys(o).filter((key) => names.includes(plainName(key)) && !unset(o[key]))

/**
 * The fields of an input, by their names, that hold what a change puts in and what it takes out;
 * undefined where such a field says anything else than the change does.
 */
export function acpFieldsOf(input: Record<string, unknown>, d: { newText?: unknown; oldText?: unknown }): string[] | undefined {
  const put = named(input, PUT_IN)
  const taken = named(input, TAKEN_OUT)
  return put.length && put.every((key) => input[key] === d.newText) && taken.every((key) => input[key] === (d.oldText ?? '')) ? [...put, ...taken] : undefined
}

/**
 * Whether the raw input of an ACP agent's call already says what came beside it: a text, or a change
 * with its file and its words in one place of the input. The card then says it once (see acpApproval).
 */
export function acpInputSays(rawInput: unknown, title: unknown) {
  const said = textsOf(rawInput)
  const text = (value: unknown) => typeof value === 'string' && said.includes(value)
  /** `file`: the one named in the record itself, or around it. */
  const within = (value: unknown, d: Record<string, unknown>, file: readonly unknown[]): boolean => {
    if (Array.isArray(value)) return value.some((one) => within(one, d, file))
    if (!isRecord(value)) return false
    const own = named(value, PATHS).map((key) => value[key])
    const its = own.length ? own : file
    const fields = acpFieldsOf(value, d)
    return (!!fields && (!d.oldText || fields.some((key) => value[key] === d.oldText)) && its.length > 0 && its.every((path) => path === d.path))
      || Object.values(value).some((one) => within(one, d, its))
  }
  const change = (d: Record<string, unknown>) => !!str(d.path) && within(typeof rawInput === 'string' ? { content: rawInput } : rawInput, d, [str(title)?.trim()])
  return { text, change }
}

/** What an agent may call the one option behind "Yes": the card shows "Yes" in place of its name. */
const MEANS_YES = /^(?:yes|(?:yes, )?(?:allow|approve|accept|run|proceed)(?: once| this time)?)$/i
const ACP_OPTIONS = ['allow_once', 'allow_always', 'reject_once', 'reject_always']

/**
 * Whether an ACP agent asks about one thing, in one of the forms known here: what came around it and
 * the options, which the card leaves unsaid. What the card says is judged as it is made (acpCardIsPlain).
 */
export function acpAsksOneThing(p: Record<string, unknown>): boolean {
  const call = p.toolCall
  const options = p.options
  if (!isRecord(call) || !Array.isArray(options) || !options.every(isRecord)) return false
  const ids = options.map((o) => o.optionId)
  const once = options.filter((o) => o.kind === 'allow_once')
  // Yes gives the one option for this one time, by an id that is its own.
  if (once.length !== 1 || !MEANS_YES.test(str(once[0]!.name) ?? '') || new Set(ids).size !== ids.length || !ids.every((id) => !!str(id)?.trim())) return false
  if (!options.every((o) => ACP_OPTIONS.includes(String(o.kind)) && only(o, ['optionId', 'name', 'kind']))) return false
  if (!only(p, ['sessionId', 'toolCall', 'options']) || !(unset(call.status) || call.status === 'pending')) return false
  if (!only(call, ['sessionUpdate', 'toolCallId', 'status', 'kind', 'title', 'rawInput', 'content', 'locations'])) return false
  const input = call.rawInput
  // One thing: every field of its input is one value.
  if (!asOneLine(call.title) || !filled(input) || !readsSame(input) || Object.values(input).some((value) => typeof value === 'object' && value !== null)) return false
  const has = (names: readonly string[], n = 1) => named(input, names).length === n && named(input, names).every((key) => !!str(input[key])?.trim())
  const file = input[named(input, PATHS)[0] ?? '']
  if (!list(call.locations).every((place) => isRecord(place) && only(place, ['path', 'line']) && has(PATHS) && place.path === file)) return false
  const content = list(call.content)
  const kind = String(call.kind)
  const form = Object.hasOwn(ACP_FORMS, kind) ? ACP_FORMS[kind]! : undefined
  // Made of what its kind is made of: one that says to read and holds a command is none of these.
  if (!form || !form.one.every((names) => has(names)) || named(input, PATHS).length > 1) return false
  if (!Object.keys(input).every((key) => unset(input[key]) || [...form.one.flat(), ...form.also].includes(plainName(key)))) return false
  if (kind !== 'edit') return !content.length
  // Something taken out is named as the other half of what is put in: "old_string" and "new_string".
  const taken = named(input, TAKEN_OUT).filter((key) => input[key] !== '')
  const halves = [plainName(taken[0] ?? ''), plainName(named(input, PUT_IN)[0]!)].join()
  if (taken.length > 1 || (taken.length && !['old,new', 'oldstring,newstring', 'oldstr,newstr', 'oldtext,newtext', 'targetcontent,replacementcontent'].includes(halves))) return false
  const [d] = content
  return !content.length || (content.length === 1 && isRecord(d) && only(d, ['type', 'path', 'oldText', 'newText']) && d.type === 'diff' && d.path === file && !!acpFieldsOf(input, d)
    && (d.oldText ? has(TAKEN_OUT) : true))
}

/**
 * Whether the card of such a request holds all of it: its whole input, or, for a change shown as
 * lines under the rest of the input, the lines that give back both texts.
 */
export function acpCardIsPlain(title: string, rawInput: unknown, d: { path: string; oldText?: string; newText: string } | undefined, card: CardSays): boolean {
  if (!isRecord(rawInput) || card.summary !== title) return false
  if (card.detail === json(rawInput)) return true
  const shown = d && acpFieldsOf(rawInput, d)
  if (!shown) return false
  const rest = Object.fromEntries(Object.entries(rawInput).flatMap(([key, value]) => (!shown.includes(key) || value === '' ? [[key, value]] : d.oldText ? [] : [[key, '…']])))
  const over = `${json(rest)}\n\n${d.path}\n`
  if (!card.detail.startsWith(over)) return false
  const lines = card.detail.slice(over.length).split('\n')
  const back = (mark: string) => lines.filter((line) => line.startsWith('  ') || line.startsWith(mark)).map((line) => line.slice(2)).join('\n')
  return lines.every((line) => /^(?: {2}|[+-] )/.test(line)) && back('+ ') === d.newText && back('- ') === (d.oldText ?? '')
}

/** What is given as a list. Anything else given is one thing nobody knows. */
const list = (value: unknown): unknown[] => (unset(value) ? [] : Array.isArray(value) ? value : [undefined])
