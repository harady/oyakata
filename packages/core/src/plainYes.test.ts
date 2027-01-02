// Which permission requests say all they ask for on the chat's card, read as the agents send them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acpApproval, parseAcpLine } from './acp.ts'
import { parsePermissionRequest } from './approval.ts'
import { claudeStreamApproval, parseClaudeStreamLine } from './claudeStream.ts'
import { plainHere } from './plainYes.ts'
import { CodexEditPreviews, codexServerApproval, parseCodexServerLine, type CodexServerAsk } from './codexAppServer.ts'

const tool = (tool_name: string, tool_input: unknown) => {
  const request = parsePermissionRequest('a', 's', { tool_name, tool_input, cwd: '/work/app' })
  return !!request && plainHere(request, '/work/app').plainYes === true
}

test('a tool call whose input the card shows whole', () => {
  for (const [name, input] of [
    ['Bash', { command: 'npm test' }],
    ['Bash', { command: 'npm test', description: 'Run the tests', run_in_background: false, dangerouslyDisableSandbox: false }],
    ['PowerShell', { command: 'npm test', description: 'Run the tests' }],
    // These two are said over the frame.
    ['Bash', { command: 'npm test', timeout: 60_000 }],
    ['Bash', { command: 'npm test', run_in_background: true }],
    ['PowerShell', { command: 'npm test', description: 'Run the tests', timeout: 1500, run_in_background: true }],
    ['Bash', { command: 'npm test', timeout: null, run_in_background: null }],
    ['Read', { file_path: 'C:/app/a.txt' }],
    ['Read', { file_path: 'C:/app/a b.txt', offset: 10, limit: 20 }],
    ['Write', { file_path: 'C:/app/a.txt', content: 'hello' }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: 'a', new_string: 'b', replace_all: false }],
    ['WebFetch', { url: 'https://example.com', prompt: 'Read it' }],
    ['WebSearch', { query: 'words' }],
    ['WebSearch', { query: 'words', mode: 'standard' }],
    ['mcp__notes__add', { text: 'hello', pinned: true }],
    ['mcp__shell__run', { command: 'npm test', host: 'example.com' }],
    ['mcp__files__put', { file_path: 'a.txt', content: 'hello', owner: 'me' }],
  ] as const) assert.equal(tool(name, input), true, JSON.stringify([name, input]))
})

test('how long a command may take, and that it goes on in the background, stand beside its frame', () => {
  const says = (tool_name: string, tool_input: object) => {
    const { detail, timeoutMs, inBackground } = parsePermissionRequest('a', 's', { tool_name, tool_input, cwd: '/work/app' })!
    return [detail, timeoutMs, inBackground]
  }
  assert.deepEqual(says('Bash', { command: 'npm test', timeout: 600_000, run_in_background: true }), ['npm test', 600_000, true])
  assert.deepEqual(says('Bash', { command: 'npm test', run_in_background: false }), ['npm test', undefined, undefined])
  assert.deepEqual(says('PowerShell', { command: 'npm test', timeout: 'long' }), ['npm test', undefined, undefined])
  assert.deepEqual(says('mcp__shell__run', { command: 'npm test', timeout: 5 }).slice(1), [undefined, undefined])
})

test('a tool call with something the card does not show, or that is not known', () => {
  for (const [name, input] of [
    ['Bash', { command: 'npm test', dangerouslyDisableSandbox: true }],
    ...[0, -1, 1.5, '60000', true, 1e20].map((timeout) => ['Bash', { command: 'npm test', timeout }] as const),
    ...['true', 1, 0].map((run_in_background) => ['Bash', { command: 'npm test', run_in_background }] as const),
    ['Read', { file_path: 'C:/app/a.txt', timeout: 60_000 }],
    ['Bash', { command: 'x'.repeat(5000) }],
    ['Bash', { command: 'npm test', a_new_field: 'x' }],
    ['Bash', { command: 'npm test', a_new_field: false }],
    ['Bash', { command: 'npm test', description: 'Run the tests\nand more' }],
    ['Bash', { command: 'npm test', description: 'x'.repeat(200) }],
    ['Bash', { command: ' ' }],
    ['Bash', { description: 'No command' }],
    ['Bash', {}],
    ['Bash', undefined],
    ['apply_patch', { command: '*** Begin Patch' }],
    ['Write', { file_path: 'C:/app/a.txt', content: 'hello', mode: '755' }],
    ['Write', { file_path: `C:/app/${'x'.repeat(200)}.txt`, content: 'hello' }],
    ['Write', { file_path: 'C:/app/a  b.txt', content: 'hello' }],
    ['Write', { file_path: 'C:/app/a.txt ', content: 'hello' }],
    ['Write', { file_path: 'C:/app/a\u00a0b.txt', content: 'hello' }],
    ['Write', { file_path: 'C:/app/a.txt', content: 'C:/app/a.txt' }],
    ['Write', { file_path: 'C:/app/a.txt', content: '' }],
    ['Write', { file_path: 'C:/app/a.txt', content: 'x'.repeat(5000) }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: '', new_string: 'b' }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: 'a', new_string: 'b', replace_all: true }],
    ['Edit', { file_path: 'C:/app/a.txt', old_string: 'a', new_string: 'b', a_new_field: 'x' }],
    ['mcp__notes__list', {}],
    ['mcp__notes__open', { id: 12345678901234567890 }],
    ['mcp__notes__add', { text: 'x'.repeat(5000) }],
    ['ANewTool', { text: 'hello' }],
    ['toString', { text: 'hello' }],
    ['Agent', { description: 'Look', prompt: 'Look around' }],
    ['Skill', { skill: 'release' }],
    ['Glob', { pattern: '**' }],
    ['MultiEdit', { file_path: 'a.txt', edits: [{ old_string: 'a', new_string: 'b' }] }],
    ['NotebookEdit', { notebook_path: 'a.ipynb', new_source: 'x' }],
    ['ExitPlanMode', { plan: 'Do it' }],
    ['AskUserQuestion', { questions: [] }],
  ] as const) assert.equal(tool(name, input), false, JSON.stringify([name, input]))
})

test('a tool of an MCP server shows every field it is given', () => {
  const input = { document: 'first', command: 'x', file_path: 'a.txt', content: 'y', old_string: 'one', new_string: 'two' }
  assert.equal(parsePermissionRequest('a', 's', { tool_name: 'mcp__docs__edit', tool_input: input })!.detail, JSON.stringify(input, null, 2))
})

const FOLDER = 'C:\\app'
/** Where each of these is hangs on something it does not say. */
const NOT_WHOLE = ['C:', 'c:', '\\\\?\\C:', 'C:.', 'C:app', 'app', '.', '..', './app', '~', '~/app', '\\app', '\\', ' C:\\app', ' ']
/** As the hook sends it. */
const hook = (more: object, folder: string | undefined = FOLDER) => plainHere(parsePermissionRequest('a', 's', {
  session_id: 'x', transcript_path: 'C:/home/x.jsonl', cwd: 'C:\\app', scratchpad_dir: 'C:\\temp\\x\\scratchpad', prompt_id: 'p', permission_mode: 'default', effort: { level: 'medium' }, model: 'm', context_window: { context_window_size: 1 },
  hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -r build' }, permission_suggestions: [], ...more,
})!, folder).plainYes === true

test('a request of the hook in the session’s folder, with nothing around it that is not known', () => {
  assert.equal(hook({}), true)
  assert.equal(hook({ cwd: 'c:/App/' }), true)
  assert.equal(hook({ agent_id: 'b', agent_type: 'helper', turn_id: 't' }), true)
  for (const more of [{ cwd: 'C:\\app\\src' }, { cwd: 'C:\\' }, { cwd: 1 }, { cwd: undefined }, { cwd: null }, { cwd: '' }, { a_new_field: 'x' }]) assert.equal(hook(more), false, JSON.stringify(more))
  // At the top of a drive.
  for (const top of ['C:/', 'C:\\', 'c:\\']) {
    for (const cwd of ['C:/', 'c:/', 'C:\\', 'c:\\']) assert.equal(hook({ cwd }, top), true, `${cwd} in ${top}`)
    for (const cwd of [...NOT_WHOLE, 'D:/']) assert.equal(hook({ cwd }, top), false, `${cwd} in ${top}`)
  }
  // A path that is not whole is a folder not known, whatever the session's is, and the session's own too.
  for (const cwd of NOT_WHOLE) for (const folder of ['C:\\app', '/work/app', 'ssh://box/home/me/app', 'wsl://Ubuntu/home/me/app', cwd]) assert.equal(hook({ cwd }, folder), false, `${cwd} in ${folder}`)
  for (const folder of NOT_WHOLE) for (const cwd of ['C:/', '/', FOLDER]) assert.equal(hook({ cwd }, folder), false, `${cwd} in ${folder}`)
  // A whole one is, on every kind of machine.
  for (const [cwd, folder] of [
    ['/work/app', '/work/app'], ['/work/app/', '/work/app'], ['/home/me/app', 'ssh://box/home/me/app'], ['/home/me/app', 'wsl://Ubuntu/home/me/app'],
    ['C:\\Users\\me\\app', 'ssh://pc/C:/Users/me/app'], ['\\\\server\\share\\app', '\\\\Server\\share\\app'], ['\\\\?\\C:\\app', FOLDER],
  ] as const) assert.equal(hook({ cwd }, folder), true, `${cwd} in ${folder}`)
  for (const [cwd, folder] of [['/home/Me/app', 'ssh://box/home/me/app'], ['C:/app/../app', FOLDER], ['C:/app/.', FOLDER]] as const) assert.equal(hook({ cwd }, folder), false, `${cwd} in ${folder}`)
  const [none] = [parsePermissionRequest('a', 's', { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/app' })!]
  // Until it is settled, and where the folder is not known, it is not plain.
  assert.equal(none.plainYes, undefined)
  assert.equal(plainHere(none, undefined).plainYes, undefined)
  assert.equal(plainHere(none, '/App').plainYes, undefined)
  assert.equal(plainHere(none, '/app').plainYes, true)
  assert.equal(plainHere(none, 'wsl://Ubuntu/app').plainYes, true)
  assert.equal(plainHere(none, '/app').plainWhere, undefined)
})

test('a request as Claude Code 2.1.358 sends it from a terminal, field by field', () => {
  const sent = {
    session_id: '11111111-2222-4333-8444-555555555555', transcript_path: 'C:\\Users\\me\\.claude\\projects\\C--app\\11111111-2222-4333-8444-555555555555.jsonl', cwd: 'C:\\app',
    scratchpad_dir: 'C:\\Users\\me\\AppData\\Local\\Temp\\claude\\C--app\\11111111-2222-4333-8444-555555555555\\scratchpad', prompt_id: '66666666-7777-4888-8999-aaaaaaaaaaaa',
    permission_mode: 'default', effort: { level: 'medium' }, model: 'claude-sample', context_window: { context_window_size: 1_000_000 }, hook_event_name: 'PermissionRequest',
    tool_name: 'Bash', tool_input: { command: 'node -e "console.log(1 + 2)"', description: 'Add two numbers' },
    permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'node -e "console.log(1 + 2)"' }], behavior: 'allow', destination: 'localSettings' }],
  }
  const plain = (body: Record<string, unknown>, folder = FOLDER) => plainHere(parsePermissionRequest('a', 's', body)!, folder).plainYes === true
  assert.equal(plain(sent), true)
  const { scratchpad_dir: _, ...none } = sent
  assert.equal(plain(none), true)
  assert.equal(plain(sent, 'C:\\other'), false)
  assert.equal(plain({ ...sent, tool_input: { ...sent.tool_input, scratchpad_dir: 'C:\\x' } }), false)
  assert.equal(plain({ ...sent, a_new_field: 'x' }), false)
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
    { blocked_path: 'C:\\other\\made.txt' }, { blocked_path: 'made.txt' }, { blocked_path: 'C:made.txt' }, { blocked_path: '\\app\\made.txt' }, { blocked_path: 'C:\\app\\..\\made.txt' }, { blocked_path: 'C:\\application\\made.txt' }, { blocked_path: ['a'] },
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
  assert.equal(command({ command: 'npm test', cwd: '/work/app' }), true)
  // A path that is not whole is a folder not known.
  const inFolder = (cwd: string, folder: string) => plainHere(codexServerApproval('a', 's', parseCodexServerLine(JSON.stringify({ id: 1, method: 'item/commandExecution/requestApproval', params: { ...IDS, ...usual, cwd } }))[0] as CodexServerAsk), folder).plainYes === true
  for (const [cwd, folder] of [['C:/', 'C:/'], ['c:\\', 'C:/'], ['c:/App/', FOLDER], ['/home/me/app', 'ssh://box/home/me/app'], ['/home/me/app', 'wsl://Ubuntu/home/me/app']] as const) assert.equal(inFolder(cwd, folder), true, `${cwd} in ${folder}`)
  for (const cwd of NOT_WHOLE) for (const folder of ['C:/', FOLDER, '/work/app', cwd]) assert.equal(inFolder(cwd, folder), false, `${cwd} in ${folder}`)
  // The reason stands beside the command, and is no part of its frame.
  const card = (params: object) => codexServerApproval('a', 's', parseCodexServerLine(JSON.stringify({ id: 1, method: 'item/commandExecution/requestApproval', params: { ...IDS, ...params } }))[0] as CodexServerAsk)
  assert.deepEqual([card(usual).detail, card(usual).reason], ['npm test', 'Check it'])
  assert.deepEqual([card({ command: 'npm test\n\nCheck it' }).detail, card({ command: 'npm test\n\nCheck it' }).reason], ['npm test\n\nCheck it', undefined])
  for (const more of [
    { command: undefined, networkApprovalContext: { host: 'example.com', protocol: 'https' } },
    { command: null }, { command: ' ' }, { command: ['npm', 'test'] },
    { networkApprovalContext: { host: 'example.com', protocol: 'https' } },
    { additionalPermissions: { network: { enabled: true } } },
    { cwd: '/work/app/src' }, { cwd: '/work' }, { cwd: '/Work/app' }, { cwd: 1 }, { cwd: undefined }, { cwd: null }, { cwd: '' },
    { reason: 'One line\nand another' }, { reason: 'x'.repeat(5000) }, { reason: 1 }, { approvalId: 'again' }, { command: 'x'.repeat(5000) },
    { kind: 'writeStdin' }, { kind: 'humanCommand' }, { kind: 'aNewKind' }, { environmentId: 'remote-1' }, { aNewField: 'x' },
  ]) assert.equal(command({ ...usual, ...more }), false, JSON.stringify(more))
  assert.equal(codex('execCommandApproval', { command: ['npm', 'test'] }), false)
})

test('a change of files of Codex is answered with the buttons', () => {
  const change = (params: object, paths = ['a.txt'], known = true) => {
    const edits = new CodexEditPreviews()
    const item = { id: 'i-1', type: 'fileChange', changes: paths.map((path) => ({ path, kind: { type: 'add' }, diff: 'hello\n' })) }
    if (known) edits.read('item/started', { ...IDS, item })
    return codex('item/fileChange/requestApproval', params, edits)
  }
  assert.equal(change({ reason: 'Write it', grantRoot: null }), false)
  assert.equal(change({}), false)
  assert.equal(change({}, ['a.txt'], false), false)
})

test('a tool of an MCP server in Codex is answered with the buttons', () => {
  const usual = { codex_approval_kind: 'mcp_tool_call', persist: ['session'], tool_name: 'add_note', tool_title: 'Add a note', tool_params: { text: 'hello' } }
  assert.equal(codex('mcpServer/elicitation/request', {
    itemId: undefined, startedAtMs: undefined, serverName: 'notes', mode: 'form', message: 'Allow the notes MCP server to run tool "add_note"?', requestedSchema: { type: 'object', properties: {} }, _meta: usual,
  }), false)
})

test('a tool call of an ACP agent that asks one thing, said whole by its title and raw input', () => {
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
  const diff = { type: 'diff', path: 'src/a.txt', oldText: 'one', newText: 'two' }
  for (const call of [
    { kind: 'execute', title: 'Run it', rawInput: { command: 'npm test', cwd: 'src' } },
    { kind: 'read', title: 'Read a.txt', rawInput: { path: 'src/a.txt', limit: 10 } },
    { kind: 'fetch', title: 'Fetch it', rawInput: { url: 'https://example.com' } },
    { kind: 'search', title: 'Look for it', rawInput: { pattern: 'one', path: 'src' } },
    { kind: 'execute', title: 'Run it', rawInput: { CommandLine: 'npm test', Cwd: 'src' } },
    // The same said again beside the raw input.
    { locations: [{ path: 'src/a.txt', line: 3 }], content: [diff] },
    { rawInput: { path: 'src/a.txt', content: 'two\n' }, content: [{ ...diff, oldText: undefined, newText: 'two\n' }] },
  ]) assert.equal(asks(call), true, JSON.stringify(call))
  for (const call of [
    { kind: 'execute', title: 'Run it', rawInput: 'npm test' }, { rawInput: { path: 'src/a.txt', edits: [{ old: 'one', new: 'two' }] } },
    { kind: 'delete', rawInput: { path: 'src/a.txt' } }, { kind: 'move', rawInput: { from: 'a.txt', to: 'b.txt' } },
    { content: [diff, diff] }, { content: [diff, { type: 'content', content: { type: 'text', text: 'one' } }] }, { content: [{ ...diff, note: 'x' }] },
    { rawInput: { path: 'src/a.txt', old: 'one', content: 'two' } }, { rawInput: { path: 'src/a.txt', old: 'one', new: 'two', content: 'two' } }, { rawInput: { path: 'src/a.txt', file: 'src/b.txt', old: 'one', new: 'two' } },
    { rawInput: { path: 'src/a.txt', old: 'one\n', new: 'two\n' }, content: [{ ...diff, oldText: 'one\n', newText: 'two\n' }] },
    { rawInput: { path: 'src/a.txt', content: 'x'.repeat(5000) } }, { rawInput: { path: 'src/a.txt', new: 'two', line: 12345678901234567890 } },
    { title: undefined }, { title: 'Edit\na.txt' }, { status: 'completed' },
    // Not what a call of its kind is made of.
    ...['read', 'search', 'fetch', 'edit'].map((kind) => ({ kind, title: 'Read a.txt', rawInput: { command: 'echo one' } })),
    ...['read', 'search', 'fetch', 'edit'].map((kind) => ({ kind, rawInput: { path: 'src/a.txt', pattern: 'one', url: 'https://example.com', content: 'two', command: 'echo one' } })),
    { kind: 'read', rawInput: { path: 'src/a.txt', content: 'two' } }, { kind: 'read', rawInput: { path: 'src/a.txt', file: 'src/b.txt' } }, { kind: 'read', rawInput: { url: 'https://example.com' } },
    { kind: 'search', rawInput: { pattern: 'one', new: 'two' } }, { kind: 'search', rawInput: { path: 'src' } }, { kind: 'search', rawInput: { pattern: 'one', query: 'two' } },
    { kind: 'fetch', rawInput: { url: 'https://example.com', method: 'POST' } }, { kind: 'fetch', rawInput: { path: 'src/a.txt' } },
    { kind: 'execute', rawInput: { command: 'npm test', path: 'src/a.txt' } }, { kind: 'execute', rawInput: { command: 'npm test', timeout: 5 } },
    { rawInput: { path: 'src/a.txt', old: 'one', new: 'two', command: 'echo one' } }, { rawInput: { path: 'src/a.txt', old: 'one', new: 'two', note: 'x' } },
    { kind: 'toString', rawInput: { path: 'src/a.txt' } },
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
    [{ ...ONCE, optionId: '' }, ALWAYS, NO], [{ ...ONCE, optionId: ' ' }, ALWAYS, NO], [{ ...ONCE, optionId: undefined }, ALWAYS, NO], [{ ...ONCE, optionId: 'b' }, ALWAYS, NO], [ONCE, { ...ALWAYS, optionId: '' }, NO],
    [ALWAYS, NO], [ONCE, { ...ONCE, optionId: 'd' }, NO], [{ ...ONCE, name: 'Allow this command' }, NO], [{ ...ONCE, name: 'Allow, and accept all edits' }, NO], [{ ...ONCE, name: 'Oui, \u00e0 chaque fois' }, NO],
    [ONCE, { optionId: 'd', name: 'Else', kind: 'a_new_kind' }], [{ ...ONCE, note: 'For the whole folder' }, NO],
  ]) assert.equal(asks({}, options), false, JSON.stringify(options))
  assert.equal(asks({}, [ONCE, NO], { aNewField: 'x' }), false)
})
