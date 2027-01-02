// Whether "Yes" to a permission request allows one thing, once, and the chat's card shows all of it
// (see ApprovalRequest.plainYes). Each reader of requests asks here with what the agent sent. What
// hangs on the session's folder, which a reader does not know, it puts in `plainWhere`, and the app,
// which does, settles it (plainHere).
//
// Only forms known to be shown whole are named. A tool, a kind or a field not named here makes a
// request one that is answered with the card's buttons, until somebody has looked at it and added it.

import { parsePlace } from './place.ts'
import { isRecord, str } from './records.ts'

/** What has to be so of the session's folder for a Yes to be plain. */
export interface PlainWhere {
  /** It runs there: has to be the session's folder, as the card names no other. */
  at?: string
  /** What it asks to reach: has to be in the session's folder. */
  reaches?: string
}

/** The mark of a request, for the reader to put on it: with `where`, only once that is settled. */
export const plainMark = (plain: boolean, where: PlainWhere = {}): { plainYes?: true; plainWhere?: PlainWhere } =>
  !plain ? {} : where.at === undefined && where.reaches === undefined ? { plainYes: true } : { plainWhere: where }

/** A path to compare: as Windows compares them where it is one of Windows'. */
function written(path: string): string {
  const plain = path.replace(/^\\\\\?\\(?=[a-z]:)/i, '')
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(plain) ? plain.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : plain.replace(/\/+$/, '')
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

/** Tools the card shows with their whole input, where no form below is theirs. Any tool of an MCP server is shown so too. */
const SHOWN_AS_INPUT = ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'MultiEdit', 'NotebookEdit']

/** A tool call as Claude Code, and Codex in a terminal, ask about it. `summary`: the card's line beside the tool's name. */
export function toolYesIsPlain(tool: string, input: unknown, summary: string): boolean {
  if (!filled(input)) return false
  const command = tool === 'Bash' || tool === 'PowerShell'
  if (command || tool === 'apply_patch') {
    // The command is shown whole. What it is for stands beside the name, when it is one short line.
    return !!str(input.command)?.trim()
      && (unset(input.description) || str(input.description)?.trim() === summary)
      && (!input.dangerouslyDisableSandbox)
      && only(input, ['command', 'description', 'dangerouslyDisableSandbox', ...(command ? ['timeout', 'run_in_background'] : [])])
  }
  if (tool === 'Write') return str(input.file_path) === summary && typeof input.content === 'string' && only(input, ['file_path', 'content'])
  if (tool === 'Edit') {
    return str(input.file_path) === summary && typeof input.old_string === 'string' && typeof input.new_string === 'string'
      && !input.replace_all && only(input, ['file_path', 'old_string', 'new_string', 'replace_all'])
  }
  // The card picks these out of any input, and leaves the rest of it unsaid.
  if (typeof input.command === 'string' || (typeof input.file_path === 'string' && (typeof input.content === 'string' || typeof input.old_string === 'string'))) {
    return Object.keys(input).length === 1
  }
  return SHOWN_AS_INPUT.includes(tool) || tool.startsWith('mcp__')
}

/** What the hook of Claude Code, and of Codex in a terminal, says around a tool call. */
const HOOK_SAID = ['session_id', 'transcript_path', 'cwd', 'prompt_id', 'turn_id', 'permission_mode', 'effort', 'model', 'context_window', 'hook_event_name',
  'tool_name', 'tool_input', 'tool_use_id', 'permission_suggestions', 'mcp_server', 'agent_id', 'agent_type']

/** See plainMark. `body`: the hook's; `summary`: see toolYesIsPlain. */
export const hookPlain = (body: Record<string, unknown>, summary: string) =>
  plainMark(toolYesIsPlain(String(body.tool_name), body.tool_input, summary) && only(body, HOOK_SAID) && (unset(body.cwd) || typeof body.cwd === 'string'), { at: str(body.cwd) })

const STREAM_SAID = ['subtype', 'tool_name', 'input', 'tool_use_id', 'permission_suggestions', 'mcp_server', 'agent_id', 'display_name',
  'description', 'decision_reason', 'decision_reason_type', 'blocked_path', 'server_policy_ask_only']

/**
 * The same for a request in Claude Code's stream. It says more, and has a reason where it would say
 * more than that a command needs a yes (checked with Claude Code 2.1.358).
 */
export function streamPlain(r: Record<string, unknown>, summary: string): { plainYes?: true; plainWhere?: PlainWhere } {
  const usual = unset(r.decision_reason)
    ? unset(r.decision_reason_type) || r.decision_reason_type === 'subcommandResults'
    : r.decision_reason === 'This command requires approval' && r.decision_reason_type === 'other'
  const description = str(r.description)
  const plain = toolYesIsPlain(String(r.tool_name), r.input, summary) && only(r, STREAM_SAID) && usual && !r.server_policy_ask_only
    // It says again what is in the input: a command's own description, the end of a path, an address.
    && (unset(r.description) || (!!description && textsOf(r.input).some((text) => text.endsWith(description))))
    && (unset(r.blocked_path) || typeof r.blocked_path === 'string')
  return plainMark(plain, { reaches: str(r.blocked_path) })
}

const CODEX_IDS = ['threadId', 'turnId', 'itemId', 'startedAtMs']

/** A command, or a change of files, as Codex's app-server asks about it. `shown`: the change was there to show, with all its files. */
export function codexYesIsPlain(method: string, p: Record<string, unknown>, shown = false): boolean {
  if (method === 'item/fileChange/requestApproval') return shown && only(p, [...CODEX_IDS, 'reason'])
  return method === 'item/commandExecution/requestApproval'
    && !!str(p.command)?.trim()
    && (unset(p.kind) || p.kind === 'command')
    && (unset(p.cwd) || typeof p.cwd === 'string')
    && (unset(p.environmentId) || p.environmentId === 'local')
    // The choices beside "accept" have buttons of their own.
    && only(p, [...CODEX_IDS, 'kind', 'environmentId', 'command', 'reason', 'approvalId', 'cwd', 'commandActions', 'availableDecisions', 'proposedExecpolicyAmendment'])
}

/** What Codex says of an MCP server's tool: who it is and what it is given, and what it may be allowed beyond this time. */
const CODEX_TOOL_SAID = ['codex_approval_kind', 'codex_conversation_grant', 'persist', 'source', 'connector_id', 'connector_name', 'connector_description', 'link_id', 'link_is_implicit',
  'tool_name', 'tool_title', 'tool_description', 'tool_annotations', 'tool_params', 'tool_params_display']

/** A tool of an MCP server, as Codex asks about it. */
export function codexToolYesIsPlain(p: Record<string, unknown>, meta: Record<string, unknown>): boolean {
  return filled(meta.tool_params)
    // Codex's own question says no more than the card. Another one may.
    && !!str(p.message)?.startsWith('Allow ') && !!str(p.message)?.endsWith(` to run tool "${str(meta.tool_name)}"?`)
    && only(meta, CODEX_TOOL_SAID) && only(p, ['threadId', 'turnId', 'serverName', 'mode', 'message', 'requestedSchema', '_meta'])
}

const ACP_KINDS = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'fetch']
const ACP_OPTIONS = ['allow_once', 'allow_always', 'reject_once', 'reject_always']
/** What the one option behind "Yes" may be called: the card shows "Yes" in place of its name. */
const MEANS_YES = ['yes', 'allow', 'approve', 'accept', 'proceed', 'run', 'ok', 'once', 'only', 'this', 'one', 'time', 'it', 'command', 'tool']

/** Every text in a value. */
const textsOf = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(textsOf) : isRecord(value) ? Object.values(value).flatMap(textsOf) : []

/**
 * Whether the raw input of an ACP agent's call, or a title that is a path and no more, already says
 * what came beside it. The card then says it once (see acpApproval).
 */
export function acpInputSays(rawInput: unknown, title: unknown) {
  const said = textsOf(rawInput)
  const text = (value: unknown) => typeof value === 'string' && said.includes(value)
  const path = (value: unknown) => typeof value === 'string' && !!value && (said.includes(value) || str(title)?.trim() === value)
  const records = typeof rawInput === 'string' ? [{ content: rawInput }] : recordsOf(rawInput)
  const change = (d: Record<string, unknown>) => path(d.path) && records.some((r) => {
    const fields = acpFieldsOf(r, d)
    return !!fields && (!d.oldText || fields.some((key) => r[key] === d.oldText))
  })
  return { text, path, change }
}

const recordsOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.flatMap(recordsOf) : isRecord(value) ? [value, ...Object.values(value).flatMap(recordsOf)] : []

/** Names of fields that hold what is put in, and what that takes the place of. Names are compared without case and "_". */
const PUT_IN = ['content', 'contents', 'codecontent', 'filetext', 'text', 'new', 'newstring', 'newstr', 'newtext', 'replacementcontent']
const TAKEN_OUT = ['old', 'oldstring', 'oldstr', 'oldtext', 'targetcontent']
const named = (o: Record<string, unknown>, names: readonly string[]) => Object.keys(o).filter((key) => names.includes(key.toLowerCase().replaceAll('_', '')) && !unset(o[key]))

/**
 * The fields of an input, by their names, that hold what a change puts in and what it takes out;
 * undefined where such a field says anything else than the change does.
 */
export function acpFieldsOf(input: Record<string, unknown>, d: { newText?: unknown; oldText?: unknown }): string[] | undefined {
  const put = named(input, PUT_IN)
  const taken = named(input, TAKEN_OUT)
  return put.length && put.every((key) => input[key] === d.newText) && taken.every((key) => input[key] === (d.oldText ?? '')) ? [...put, ...taken] : undefined
}

/** A tool call as an ACP agent asks about it. The card shows its title and its raw input. */
export function acpYesIsPlain(p: Record<string, unknown>): boolean {
  const call = p.toolCall
  const options = p.options
  if (!isRecord(call) || !Array.isArray(options) || !options.every(isRecord)) return false
  const once = options.filter((o) => o.kind === 'allow_once')
  const name = str(once[0]?.name) ?? ''
  if (once.length !== 1 || !options.every((o) => ACP_OPTIONS.includes(String(o.kind)) && only(o, ['optionId', 'name', 'kind']))) return false
  if (!/^[a-z ,.!]+$/i.test(name) || !(name.toLowerCase().match(/[a-z]+/g) ?? []).every((word) => MEANS_YES.includes(word))) return false
  if (!ACP_KINDS.includes(String(call.kind)) || !only(p, ['sessionId', 'toolCall', 'options'])) return false
  if (!only(call, ['sessionUpdate', 'toolCallId', 'status', 'kind', 'title', 'rawInput', 'content', 'locations'])) return false
  const says = acpInputSays(call.rawInput, call.title)
  if (!saysWhat(call.kind, call.rawInput)) return false
  // What stands beside the raw input is not on the card: fine only where it says the same again.
  return list(call.locations).every((place) => isRecord(place) && says.path(place.path))
    && list(call.content).every((part) => isRecord(part) && (
      part.type === 'content' ? isRecord(part.content) && part.content.type === 'text' && (part.content.text === '' || says.text(part.content.text))
      : part.type === 'diff' && says.change(part)))
}

/** What a path alone does not say: how a file is changed. */
const CHANGES = [...PUT_IN, 'replacementchunks', 'diff', 'patch', 'edit', 'edits', 'changes']
const COMMANDS = ['command', 'commandline', 'cmd', 'script', 'code']

/** Whether the raw input says what this kind of call is about. */
function saysWhat(kind: unknown, raw: unknown): boolean {
  const has = (names: readonly string[]) => isRecord(raw) && named(raw, names).some((key) => textsOf(raw[key]).some((text) => text.trim()))
  if (kind === 'edit') return has(CHANGES) || (typeof raw === 'string' && raw.trim().includes('\n'))
  if (kind === 'execute') return has(COMMANDS) || (typeof raw === 'string' && !!raw.trim())
  const texts = textsOf(raw).filter((text) => text.trim())
  // From where, and to where.
  return kind === 'move' ? new Set(texts).size > 1 : texts.length > 0
}

/** What is given as a list. Anything else given is one thing nobody knows. */
const list = (value: unknown): unknown[] => (unset(value) ? [] : Array.isArray(value) ? value : [undefined])
