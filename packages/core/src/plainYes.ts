// Whether "Yes" to a permission request allows one thing, once, and the chat's card shows all of it
// (see ApprovalRequest.plainYes). Each reader of requests asks here with what the agent sent.
//
// Only forms known to be shown whole are named. A tool, a kind or a field not named here makes a
// request one that is answered with the card's buttons, until somebody has looked at it and added it.

import { isRecord, str } from './records.ts'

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

const CODEX_IDS = ['threadId', 'turnId', 'itemId', 'startedAtMs']

/** A command, or a change of files, as Codex's app-server asks about it. `shown`: the change was there to show, with all its files. */
export function codexYesIsPlain(method: string, p: Record<string, unknown>, shown = false): boolean {
  if (method === 'item/fileChange/requestApproval') return shown && only(p, [...CODEX_IDS, 'reason'])
  return method === 'item/commandExecution/requestApproval'
    && !!str(p.command)?.trim()
    && (unset(p.kind) || p.kind === 'command')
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
  const said = textsOf(call.rawInput)
  const isSaid = (text: unknown) => typeof text === 'string' && (text === '' || said.includes(text))
  const isNamed = (path: unknown) => typeof path === 'string' && !!path && (said.includes(path) || !!str(call.title)?.includes(path))
  if (!said.some((text) => text.trim())) return false
  // What stands beside the raw input is not on the card: fine only where it says the same again.
  return list(call.locations).every((place) => isRecord(place) && isNamed(place.path))
    && list(call.content).every((part) => isRecord(part) && (
      part.type === 'content' ? isRecord(part.content) && part.content.type === 'text' && isSaid(part.content.text)
      : part.type === 'diff' && isNamed(part.path) && isSaid(part.newText) && (unset(part.oldText) || isSaid(part.oldText))))
}

/** What is given as a list. Anything else given is one thing nobody knows. */
const list = (value: unknown): unknown[] => (unset(value) ? [] : Array.isArray(value) ? value : [undefined])
