// Which permission requests say all they ask for on the chat's card, read as the agents send them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acpApproval, parseAcpLine } from './acp.ts'
import { parsePermissionRequest } from './approval.ts'
import { claudeStreamApproval, parseClaudeStreamLine } from './claudeStream.ts'
import { plainHere } from './plainYes.ts'
import { CodexEditPreviews, codexServerApproval, parseCodexServerLine, type CodexServerAsk } from './codexAppServer.ts'

const tool = (tool_name: string, tool_input: unknown) => parsePermissionRequest('a', 's', { tool_name, tool_input })?.plainYes === true

test('a tool call whose input the card shows whole', () => {
  for (const [name, input] of [
    ['Bash', { command: 'npm test' }],
    ['Bash', { command: 'npm test', description: 'Run the tests', timeout: 60_000, run_in_background: false, dangerouslyDisableSandbox: false }],
    ['PowerShell', { command: 'npm test', description: 'Run the tests' }],
    ['apply_patch', { command: '*** Begin Patch' }],
    ['Write', { file_path: 'C:/app/a.txt', content: 'hello' }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: 'a', new_string: 'b', replace_all: false }],
    ['WebFetch', { url: 'https://example.com', prompt: 'Read it' }],
    ['mcp__notes__add', { text: 'hello', pinned: true }],
  ] as const) assert.equal(tool(name, input), true, JSON.stringify([name, input]))
})

test('a tool call with something the card does not show, or that is not known', () => {
  for (const [name, input] of [
    ['Bash', { command: 'npm test', dangerouslyDisableSandbox: true }],
    ['Bash', { command: 'npm test', a_new_field: 'x' }],
    ['Bash', { command: 'npm test', a_new_field: false }],
    ['Bash', { command: 'npm test', description: 'Run the tests\nand more' }],
    ['Bash', { command: 'npm test', description: 'x'.repeat(200) }],
    ['Bash', { command: ' ' }],
    ['Bash', { description: 'No command' }],
    ['Bash', {}],
    ['Bash', undefined],
    ['apply_patch', { command: '*** Begin Patch', a_new_field: 1 }],
    ['Write', { file_path: 'C:/app/a.txt', content: 'hello', mode: '755' }],
    ['Write', { file_path: `C:/app/${'x'.repeat(200)}.txt`, content: 'hello' }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: 'a', new_string: 'b', replace_all: true }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: 'a', new_string: 'b', a_new_field: 'x' }],
    ['mcp__shell__run', { command: 'npm test', host: 'example.com' }],
    ['mcp__files__put', { file_path: 'a.txt', content: 'hello', owner: 'me' }],
    ['mcp__notes__list', {}],
    ['ANewTool', { text: 'hello' }],
    ['ExitPlanMode', { plan: 'Do it' }],
    ['AskUserQuestion', { questions: [] }],
  ] as const) assert.equal(tool(name, input), false, JSON.stringify([name, input]))
})

const FOLDER = 'C:\\app'
/** As the hook sends it. */
const hook = (more: object, folder: string | undefined = FOLDER) => plainHere(parsePermissionRequest('a', 's', {
  session_id: 'x', transcript_path: 'C:/home/x.jsonl', cwd: 'C:\\app', prompt_id: 'p', permission_mode: 'default', effort: { level: 'medium' }, model: 'm', context_window: { context_window_size: 1 },
  hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -r build' }, permission_suggestions: [], ...more,
})!, folder).plainYes === true

test('a request of the hook in the session’s folder, with nothing around it that is not known', () => {
  assert.equal(hook({}), true)
  assert.equal(hook({ cwd: 'c:/App/' }), true)
  assert.equal(hook({ agent_id: 'b', agent_type: 'helper', turn_id: 't' }), true)
  for (const more of [{ cwd: 'C:\\app\\src' }, { cwd: 'C:\\' }, { cwd: 1 }, { a_new_field: 'x' }]) assert.equal(hook(more), false, JSON.stringify(more))
  const [none] = [parsePermissionRequest('a', 's', { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/app' })!]
  // Until it is settled, and where the folder is not known, it is not plain.
  assert.equal(none.plainYes, undefined)
  assert.equal(plainHere(none, undefined).plainYes, undefined)
  assert.equal(plainHere(none, '/App').plainYes, undefined)
  assert.equal(plainHere(none, '/app').plainYes, true)
  assert.equal(plainHere(none, 'wsl://Ubuntu/app').plainYes, true)
  assert.equal(plainHere(none, '/app').plainWhere, undefined)
})

/** As the stream sends it: the fields Claude Code 2.1.358 gives. */
const stream = (more: object, tool_name = 'Bash', input: object = { command: 'npm test', description: 'Run the tests' }) => {
  const [ask] = parseClaudeStreamLine(JSON.stringify({ type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', tool_name, display_name: tool_name, input, permission_suggestions: [], tool_use_id: 't', ...more } }))
  if (ask?.kind !== 'permission') throw new Error('not a request')
  return plainHere(claudeStreamApproval('a', 's', ask)!, FOLDER).plainYes === true
}

test('a request of the stream, with no reason but that it needs a yes', () => {
  const USUAL = { description: 'Run the tests', decision_reason: 'This command requires approval', decision_reason_type: 'other' }
  assert.equal(stream(USUAL), true)
  assert.equal(stream({ description: 'Run the tests', decision_reason_type: 'subcommandResults' }), true)
  assert.equal(stream({ description: 'Run the tests', blocked_path: 'C:\\app\\made.txt' }), true)
  assert.equal(stream({ description: 'src\\d.txt' }, 'Write', { file_path: 'C:\\app\\src\\d.txt', content: 'hello' }), true)
  assert.equal(stream({ mcp_server: { name: 'notes', source: 'dynamic' }, server_policy_ask_only: false }, 'mcp__notes__add_note', { text: 'hello' }), true)
  for (const more of [
    { ...USUAL, decision_reason: 'Another reason' }, { ...USUAL, decision_reason_type: 'workingDir' }, { ...USUAL, decision_reason_type: undefined }, { decision_reason_type: 'aNewType' },
    { blocked_path: 'C:\\other\\made.txt' }, { blocked_path: 'C:\\app\\..\\made.txt' }, { blocked_path: 'C:\\application\\made.txt' }, { blocked_path: ['a'] },
    { description: 'Something else' }, { title: 'A question of its own' }, { server_policy_ask_only: true }, { auto_mode_unchecked: true }, { a_new_field: 'x' },
  ]) assert.equal(stream(more), false, JSON.stringify(more))
  assert.equal(stream({}, 'Bash', { command: 'npm test', dangerouslyDisableSandbox: true }), false)
})

const IDS = { threadId: 't-1', turnId: 'u-1', itemId: 'i-1', startedAtMs: 1 }
const codex = (method: string, params: object, edits?: CodexEditPreviews) => {
  const [ask] = parseCodexServerLine(JSON.stringify({ id: 1, method, params: { ...IDS, ...params } }), edits)
  return plainHere(codexServerApproval('a', 's', ask as CodexServerAsk), '/work/app').plainYes === true
}

test('a command of Codex, said whole', () => {
  const command = (params: object) => codex('item/commandExecution/requestApproval', params)
  const usual = { kind: 'command', command: 'npm test', cwd: '/work/app', reason: 'Check it', environmentId: 'local', commandActions: [], networkApprovalContext: null, availableDecisions: ['accept', 'cancel'] }
  assert.equal(command(usual), true)
  assert.equal(command({ command: 'npm test' }), true)
  for (const more of [
    { command: undefined, networkApprovalContext: { host: 'example.com', protocol: 'https' } },
    { command: null }, { command: ' ' }, { command: ['npm', 'test'] },
    { networkApprovalContext: { host: 'example.com', protocol: 'https' } },
    { additionalPermissions: { network: { enabled: true } } },
    { cwd: '/work/app/src' }, { cwd: '/work' }, { cwd: '/Work/app' }, { cwd: 1 },
    { kind: 'writeStdin' }, { kind: 'humanCommand' }, { kind: 'aNewKind' }, { environmentId: 'remote-1' }, { aNewField: 'x' },
  ]) assert.equal(command({ ...usual, ...more }), false, JSON.stringify(more))
  assert.equal(codex('execCommandApproval', { command: ['npm', 'test'] }), false)
})

test('a change of files of Codex, with its diff', () => {
  const change = (params: object, paths = ['a.txt'], known = true) => {
    const edits = new CodexEditPreviews()
    const item = { id: 'i-1', type: 'fileChange', changes: paths.map((path) => ({ path, kind: { type: 'add' }, diff: 'hello\n' })) }
    if (known) edits.read('item/started', { ...IDS, item })
    return codex('item/fileChange/requestApproval', params, edits)
  }
  assert.equal(change({ reason: 'Write it', grantRoot: null }), true)
  assert.equal(change({}, ['a.txt'], false), false)
  assert.equal(change({}, ['a.txt', 'b.txt', 'c.txt', 'd.txt']), false)
  assert.equal(change({ grantRoot: '/work' }), false)
  assert.equal(change({ aNewField: 'x' }), false)
})

test('a tool of an MCP server in Codex, with what it is given', () => {
  const usual = { codex_approval_kind: 'mcp_tool_call', persist: ['session'], tool_name: 'add_note', tool_title: 'Add a note', tool_params: { text: 'hello' } }
  const asks = (meta: object, params: object = {}) => codex('mcpServer/elicitation/request', {
    itemId: undefined, startedAtMs: undefined, serverName: 'notes', mode: 'form', message: 'Allow the notes MCP server to run tool "add_note"?', requestedSchema: { type: 'object', properties: {} }, _meta: { ...usual, ...meta }, ...params,
  })
  assert.equal(asks({}), true)
  for (const meta of [{ tool_params: {} }, { tool_params: undefined }, { codex_sensitive_action: true }, { a_new_field: 'x' }]) assert.equal(asks(meta), false, JSON.stringify(meta))
  assert.equal(asks({}, { message: 'Send it to everyone?' }), false)
  assert.equal(asks({}, { aNewField: 'x' }), false)
})

test('a tool call of an ACP agent, said whole by its title and raw input', () => {
  const ONCE = { optionId: 'a', name: 'Allow once', kind: 'allow_once' }
  const ALWAYS = { optionId: 'b', name: 'Always allow', kind: 'allow_always' }
  const NO = { optionId: 'c', name: 'Reject', kind: 'reject_once' }
  const asks = (call: object, options: object[] = [ONCE, ALWAYS, NO], more: object = {}) => {
    const [ask] = parseAcpLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session/request_permission', params: {
      sessionId: 's-1', toolCall: { toolCallId: 'c-1', status: 'pending', kind: 'edit', title: 'Edit a.txt', rawInput: { path: 'src/a.txt', old: 'one', new: 'two' }, ...call }, options, ...more,
    } }))
    if (ask?.kind !== 'permission') throw new Error('not a request')
    return acpApproval('a', 's', ask).plainYes === true
  }
  assert.equal(asks({}), true)
  assert.equal(asks({ kind: 'execute', title: 'Run it', rawInput: 'npm test' }), true)
  assert.equal(asks({ rawInput: { path: 'src/a.txt', edits: [{ old: 'one', new: 'two' }] } }), true)
  // What is read or deleted is said by its place alone, and what is moved by two.
  assert.equal(asks({ kind: 'delete', title: 'Delete a.txt', rawInput: { path: 'src/a.txt' } }), true)
  assert.equal(asks({ kind: 'move', title: 'Move a.txt', rawInput: { from: 'a.txt', to: 'b.txt' } }), true)
  // The same said again beside the raw input.
  assert.equal(asks({ locations: [{ path: 'src/a.txt' }], content: [{ type: 'diff', path: 'src/a.txt', oldText: 'one', newText: 'two' }, { type: 'content', content: { type: 'text', text: 'one' } }] }), true)
  for (const call of [
    { kind: 'switch_mode' }, { kind: 'other' }, { kind: 'a_new_kind' }, { kind: undefined },
    { rawInput: undefined }, { rawInput: null }, { rawInput: {} }, { rawInput: '' }, { rawInput: { path: '' } },
    { rawInput: { path: 'src/a.txt' } }, { rawInput: 'src/a.txt' }, { rawInput: { path: 'src/a.txt', content: '' } }, { rawInput: { path: 'src/a.txt', note: 'x' } },
    { kind: 'move', rawInput: { path: 'a.txt' } }, { kind: 'execute', rawInput: { cwd: '/work' } },
    { rawInput: undefined, content: [{ type: 'diff', path: 'src/a.txt', oldText: 'one', newText: 'two' }] },
    { content: [{ type: 'diff', path: 'src/a.txt', oldText: 'one', newText: 'three' }] },
    { content: [{ type: 'diff', path: 'src/a.txt', oldText: 'one', newText: 't' }] },
    { content: [{ type: 'diff', path: 'src/b.txt', oldText: 'one', newText: 'two' }] },
    { content: [{ type: 'content', content: { type: 'text', text: 'It also sends it' } }] },
    { content: [{ type: 'terminal', terminalId: 't' }] }, { content: 'text' },
    { locations: [{ path: 'src/b.txt' }] }, { _meta: { more: 'x' } }, { aNewField: 'x' },
  ]) assert.equal(asks(call), false, JSON.stringify(call))
  for (const options of [
    [ALWAYS, NO], [ONCE, { ...ONCE, optionId: 'd' }, NO], [{ ...ONCE, name: 'Allow, and accept all edits' }, NO], [{ ...ONCE, name: 'Oui, \u00e0 chaque fois' }, NO],
    [ONCE, { optionId: 'd', name: 'Else', kind: 'a_new_kind' }], [{ ...ONCE, note: 'For the whole folder' }, NO],
  ]) assert.equal(asks({}, options), false, JSON.stringify(options))
  assert.equal(asks({}, [ONCE, NO], { aNewField: 'x' }), false)
})
