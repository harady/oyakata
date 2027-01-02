// Which permission requests say all they ask for on the chat's card, read as the agents send them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acpApproval, parseAcpLine } from './acp.ts'
import { parsePermissionRequest } from './approval.ts'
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

const IDS = { threadId: 't-1', turnId: 'u-1', itemId: 'i-1', startedAtMs: 1 }
const codex = (method: string, params: object, edits?: CodexEditPreviews) => {
  const [ask] = parseCodexServerLine(JSON.stringify({ id: 1, method, params: { ...IDS, ...params } }), edits)
  return codexServerApproval('a', 's', ask as CodexServerAsk).plainYes === true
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
  // The same said again beside the raw input.
  assert.equal(asks({ locations: [{ path: 'src/a.txt' }], content: [{ type: 'diff', path: 'src/a.txt', oldText: 'one', newText: 'two' }, { type: 'content', content: { type: 'text', text: 'one' } }] }), true)
  for (const call of [
    { kind: 'switch_mode' }, { kind: 'other' }, { kind: 'a_new_kind' }, { kind: undefined },
    { rawInput: undefined }, { rawInput: null }, { rawInput: {} }, { rawInput: '' }, { rawInput: { path: '' } },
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
