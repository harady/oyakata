import { createInitialState, startDraft, VENDORS } from './index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  acpAgentArgs,
  acpListedSessions,
  acpListSessionsLine,
  acpListsSessions,
  acpSetupWords,
  acpStartLaunch,
  acpCarriesPermission,
  acpLiveChange,
  acpLiveModes,
  acpSessionConfig,
  acpSetConfigLine,
  acpApproval,
  acpApprovalAnswerLine,
  acpCancelLine,
  acpDeclineLine,
  acpInitializeLine,
  acpLoadSessionLine,
  acpNewSessionLine,
  acpPromptImages,
  acpPromptLine,
  acpLoadMode,
  acpSessionMode,
  acpSetModeLine,
  acpTurnEndStatus,
  nextStatus,
  parseAcpLine,
  usesAcp,
  acpSignInWords,
  acpCommandLine,
  signInCommand,
  type AcpEvent,
} from './index.ts'

// Lines as Antigravity CLI 1.5.20's `agy acp` wrote them, cut down, with IDs shortened.
const NEW_SESSION = '{"jsonrpc":"2.0","result":{"sessionId":"s-1","models":{"availableModels":[{"modelId":"m-high","name":"M (High)"}]}},"id":1}'
const USAGE = '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"usage_update","used":11301,"size":1048576}}}'
const THOUGHT = '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"Planning"}}}}'
const TOOL_CALL =
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call","toolCallId":"call_1","name":"run_command","status":"in_progress","kind":"execute","title":"Set-Content -Path \\"note.txt\\" -Value \\"hi\\"","rawInput":{"CommandLine":"Set-Content -Path \\"note.txt\\" -Value \\"hi\\""}}}}'
const TOOL_DONE =
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call_update","toolCallId":"call_1","status":"completed","kind":"execute","content":[{"type":"content","content":{"type":"text","text":"Command exited with code 0.\\n\\nCommand output:\\nhi"}}],"locations":[{"path":"C:/w/note.txt"}]}}}'
const PERMISSION =
  '{"jsonrpc":"2.0","method":"session/request_permission","params":{"sessionId":"s-1","toolCall":{"sessionUpdate":"tool_call","toolCallId":"call_1","status":"pending","kind":"execute","title":"Set-Content -Path \\"note.txt\\" -Value \\"hi\\"","rawInput":{"CommandLine":"Set-Content -Path \\"note.txt\\" -Value \\"hi\\""}},"options":[{"optionId":"allow","name":"Allow","kind":"allow_once"},{"optionId":"deny","name":"Deny","kind":"reject_once"}]},"id":7}'
const REPLY = '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"done"}}}}'
const TURN_DONE = '{"jsonrpc":"2.0","result":{"stopReason":"end_turn","usage":{"inputTokens":13441,"outputTokens":757}},"id":2}'
const OTHER_REQUEST = '{"jsonrpc":"2.0","method":"fs/read_text_file","params":{"sessionId":"s-1","path":"/w/a.txt"},"id":8}'
const NOISE = '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"available_modes_update","availableModes":[]}}}'

const one = (line: string): AcpEvent => {
  const events = parseAcpLine(line)
  assert.equal(events.length, 1, line)
  return events[0]!
}

test('reads answers, with an error’s message', () => {
  assert.deepEqual(one(NEW_SESSION), { kind: 'response', id: 1, result: { sessionId: 's-1', models: { availableModels: [{ modelId: 'm-high', name: 'M (High)' }] } } })
  assert.deepEqual(one('{"jsonrpc":"2.0","id":3,"error":{"code":-32603,"message":"No session"}}'), { kind: 'response', id: 3, error: 'No session' })
  assert.deepEqual(one(TURN_DONE), { kind: 'response', id: 2, result: { stopReason: 'end_turn', usage: { inputTokens: 13441, outputTokens: 757 } } })
})

test('reads what happens in a session: chunks, tool calls, the context used', () => {
  assert.deepEqual(one(USAGE), { kind: 'update', sessionId: 's-1', update: { type: 'usage', used: 11301, size: 1048576 } })
  assert.deepEqual(one(THOUGHT), { kind: 'update', sessionId: 's-1', update: { type: 'chunk', role: 'thought', text: 'Planning' } })
  assert.deepEqual(one(REPLY), { kind: 'update', sessionId: 's-1', update: { type: 'chunk', role: 'agent', text: 'done' } })
  const call = one(TOOL_CALL)
  assert.equal(call.kind === 'update' && call.update.type === 'tool-call' && call.update.started, true)
  assert.equal(call.kind === 'update' && call.update.type === 'tool-call' && call.update.kind, 'execute')
  assert.deepEqual(one(TOOL_DONE), {
    kind: 'update',
    sessionId: 's-1',
    update: { type: 'tool-call', toolCallId: 'call_1', started: false, kind: 'execute', status: 'completed', text: 'Command exited with code 0.\n\nCommand output:\nhi', paths: ['C:/w/note.txt'] },
  })
})

test('reads the title the agent gives its conversation', () => {
  const line = (update: object) => JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update } })
  assert.deepEqual(one(line({ sessionUpdate: 'session_info_update', title: 'Login form tests' })), { kind: 'update', sessionId: 's-1', update: { type: 'title', title: 'Login form tests' } })
  assert.deepEqual(parseAcpLine(line({ sessionUpdate: 'session_info_update', title: null })), [])
})

test('reads the slash commands the agent takes, with or without a slash, once each', () => {
  const line = (availableCommands: unknown) => JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'available_commands_update', availableCommands } } })
  assert.deepEqual(
    one(line([{ name: '/compact', description: 'Summarize the conversation', input: { hint: 'focus' } }, { name: 'review' }, { name: 'review', description: 'again' }, { name: 'two words' }, { name: '' }, 'x', { description: 'no name' }])),
    { kind: 'update', sessionId: 's-1', update: { type: 'commands', commands: [{ name: 'compact', description: 'Summarize the conversation' }, { name: 'review' }] } },
  )
  // An empty list is the agent taking them all back.
  assert.deepEqual(one(line([])), { kind: 'update', sessionId: 's-1', update: { type: 'commands', commands: [] } })
  assert.deepEqual(one(line('nope')), { kind: 'update', sessionId: 's-1', update: { type: 'commands', commands: [] } })
})

test('skips what it cannot read, and what the app has no use for', () => {
  for (const line of ['', 'no', '[]', '{"jsonrpc":"2.0"}', '{"method":"session/update","params":{}}', NOISE]) assert.deepEqual(parseAcpLine(line), [])
})

test('a permission request becomes the chat’s approval, and its answer is one of its options', () => {
  const ask = one(PERMISSION)
  if (ask.kind !== 'permission') throw new Error('not a permission')
  const request = acpApproval('a1', 'sess', ask)
  assert.equal(request.summary, 'Set-Content -Path "note.txt" -Value "hi"')
  assert.equal(request.viaStream, true)
  assert.ok(request.detail.includes('CommandLine'))
  // Antigravity gives no "always" option: none is offered.
  assert.deepEqual(request.suggestions, [])
  const answer = (a: Parameters<typeof acpApprovalAnswerLine>[1]) => JSON.parse(acpApprovalAnswerLine(ask, a))
  assert.deepEqual(answer({ behavior: 'allow' }), { jsonrpc: '2.0', id: 7, result: { outcome: { outcome: 'selected', optionId: 'allow' } } })
  assert.deepEqual(answer({ behavior: 'deny' }).result, { outcome: { outcome: 'selected', optionId: 'deny' } })
  assert.deepEqual(answer(null).result, { outcome: { outcome: 'cancelled' } })
  // An agent that offers "always" has it as the card's second choice.
  const always = { ...ask, options: [...ask.options, { optionId: 'ever', name: 'Always allow', kind: 'allow_always' }] }
  assert.deepEqual(acpApproval('a2', 'sess', always).suggestions.map((s) => s.label), ['Always allow'])
  assert.equal(JSON.parse(acpApprovalAnswerLine(always, { behavior: 'allow', suggestion: 0 })).result.outcome.optionId, 'ever')
})

test('any other request is declined at once', () => {
  const other = one(OTHER_REQUEST)
  assert.equal(other.kind, 'unsupported-request')
  assert.equal(JSON.parse(acpDeclineLine(8, 'fs/read_text_file')).error.code, -32601)
})

test('why a turn ended gives its status', () => {
  assert.deepEqual(acpTurnEndStatus({ stopReason: 'end_turn' }, undefined), { name: 'Stop' })
  assert.deepEqual(acpTurnEndStatus({ stopReason: 'cancelled' }, undefined), { name: 'Interrupt' })
  assert.deepEqual(acpTurnEndStatus({ stopReason: 'refusal' }, undefined), { name: 'StopFailure' })
  assert.deepEqual(acpTurnEndStatus(undefined, 'Quota exhausted'), { name: 'StopFailure' })
  assert.equal(nextStatus('working', { kind: 'hook', hook: acpTurnEndStatus({ stopReason: 'cancelled' }, undefined) }), 'waiting')
})

test('what the app sends', () => {
  const hello = JSON.parse(acpInitializeLine(0, '0.0.1'))
  assert.equal(hello.method, 'initialize')
  assert.deepEqual(hello.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false })
  assert.deepEqual(JSON.parse(acpNewSessionLine(1, '/w')).params, { cwd: '/w', mcpServers: [] })
  assert.deepEqual(JSON.parse(acpSetModeLine(4, 's-1', 'plan')), { jsonrpc: '2.0', id: 4, method: 'session/set_mode', params: { sessionId: 's-1', modeId: 'plan' } })
  assert.deepEqual(JSON.parse(acpLoadSessionLine(2, 's-1', '/w')).params, { sessionId: 's-1', cwd: '/w', mcpServers: [] })
  assert.deepEqual(JSON.parse(acpPromptLine(3, 's-1', 'Look', ['data:image/png;base64,iVBORw0KGgo='])).params.prompt, [
    { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' },
    { type: 'text', text: 'Look' },
  ])
  // A note for the agent goes after the text, so a message starting with a command still starts with it.
  assert.deepEqual(JSON.parse(acpPromptLine(3, 's-1', 'Hi', [], 'Note')).params.prompt, [
    { type: 'text', text: 'Hi' },
    { type: 'text', text: '<oyakata-note>\nNote\n</oyakata-note>' },
  ])
  assert.deepEqual(JSON.parse(acpCancelLine('s-1')), { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's-1' } })
})

test('Muse Code: how it starts, with the variable that turns ACP on, and what it says when signed out', () => {
  assert.deepEqual(acpAgentArgs('muse'), ['acp'])
  assert.equal(usesAcp({ vendor: 'muse', chatOnly: true }), true)
  assert.equal(usesAcp({ vendor: 'muse' }), false)
  assert.deepEqual(acpCommandLine('muse', ''), { command: 'muse', args: ['acp'], env: { MUSE_EXPERIMENTAL_ACP: 'on' } })
  assert.match(acpSignInWords('muse') ?? '', /Run muse in a terminal/)
})

test('Kiro: how it starts, in its own program, and what it says when signed out', () => {
  assert.deepEqual(acpAgentArgs('kiro'), ['acp'])
  assert.equal(usesAcp({ vendor: 'kiro', chatOnly: true }), true)
  assert.equal(usesAcp({ vendor: 'kiro' }), false)
  // Its terminal command (`kiro-cli chat --tui`) is not run for the chat.
  assert.deepEqual(acpCommandLine('kiro', ''), { command: 'kiro-cli', args: ['acp'], env: {} })
  assert.deepEqual(acpCommandLine('kiro', 'kiro-cli chat --tui'), { command: 'kiro-cli', args: ['acp'], env: {} })
  assert.equal(acpCommandLine('kiro', 'my-kiro')?.command, 'my-kiro')
  assert.match(acpSignInWords('kiro') ?? '', /kiro-cli login in a terminal/)
  assert.equal(signInCommand('kiro', 'kiro-cli chat --tui'), 'kiro-cli login')
})

test('Auggie: how it starts, with its own updates off, and how to sign in', () => {
  assert.deepEqual(acpCommandLine('auggie', ''), { command: 'auggie', args: ['--acp'], env: { AUGMENT_DISABLE_AUTO_UPDATE: '1' } })
  assert.equal(usesAcp({ vendor: 'auggie', chatOnly: true }), true)
  assert.equal(usesAcp({ vendor: 'auggie' }), false)
  assert.match(acpSignInWords('auggie') ?? '', /auggie auth login in a terminal/)
})

test('Droid: how it starts, with its own updates off, and how to sign in', () => {
  assert.deepEqual(acpCommandLine('droid', ''), { command: 'droid', args: ['exec', '--output-format', 'acp'], env: { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' } })
  assert.equal(usesAcp({ vendor: 'droid', chatOnly: true }), true)
  assert.equal(usesAcp({ vendor: 'droid' }), false)
  assert.match(acpSignInWords('droid') ?? '', /droid in a terminal/)
})

test('each agent with a chat over ACP starts it only as a chat, and says how to sign in or set up', () => {
  const agents = VENDORS.filter((v) => v.chat)
  assert.ok(agents.length >= 13)
  for (const { id, chat, signIn } of agents) {
    assert.ok(acpAgentArgs(id)?.length, id)
    assert.equal(usesAcp({ vendor: id, chatOnly: true }), true, id)
    assert.equal(usesAcp({ vendor: id }), false, id)
    // The words a chat shows name the command that signs in, by the program it starts with.
    assert.ok(acpSignInWords(id) || chat?.setupWords, id)
    if (acpSignInWords(id)) assert.ok(acpSignInWords(id)!.includes(`Run ${signIn} in a terminal`), id)
    // An agent that keeps its own approval policy is given no permission mode, not even at its start.
    if (chat?.permissions.length) continue
    assert.deepEqual(acpAgentArgs(id, { permission: 'bypassPermissions' }), acpAgentArgs(id), id)
    assert.deepEqual(acpStartLaunch({ vendor: id, chatOnly: true }, { permission: 'bypassPermissions' }), {}, id)
  }
})

test('how Antigravity and Grok Build start over ACP, and the agents that are not run so', () => {
  assert.deepEqual(acpAgentArgs('antigravity'), ['acp'])
  // Bypass permissions is the one mode `agy acp` takes as a flag (CLI 1.5.25). The others are
  // session modes, set after the session opens; a mode it does not list is not sent.
  assert.deepEqual(acpAgentArgs('antigravity', { permission: 'bypassPermissions' }), ['acp', '--dangerously-skip-permissions'])
  assert.deepEqual(acpAgentArgs('antigravity', { permission: 'plan' }), ['acp'])
  assert.equal(acpSessionMode('antigravity', 'plan'), 'plan')
  assert.equal(acpSessionMode('antigravity', 'acceptEdits'), 'accept-edits')
  assert.equal(acpSessionMode('antigravity', 'auto'), 'auto')
  assert.equal(acpSessionMode('antigravity', 'bypassPermissions'), null)
  assert.equal(acpSessionMode('antigravity'), null)
  // Grok Build: plan is a session mode; asking is how it starts, and never asking its flag.
  assert.equal(acpSessionMode('grok', 'plan'), 'plan')
  assert.equal(acpSessionMode('grok', 'default'), null)
  assert.equal(acpSessionMode('grok', 'bypassPermissions'), null)
  assert.equal(acpAgentArgs('claude'), null)
  assert.equal(usesAcp({ vendor: 'antigravity', chatOnly: true }), true)
  assert.equal(usesAcp({ vendor: 'antigravity' }), false)
  assert.equal(usesAcp({ vendor: 'claude', chatOnly: true }), false)
  // Grok Build: its own updates off, with the model and effort chosen; asking nothing only when so chosen.
  assert.deepEqual(acpAgentArgs('grok'), ['--no-auto-update', 'agent', 'stdio'])
  assert.deepEqual(acpAgentArgs('grok', { model: 'grok-4.7', effort: 'high', permission: 'bypassPermissions' }), ['--no-auto-update', 'agent', '-m', 'grok-4.7', '--reasoning-effort', 'high', '--always-approve', 'stdio'])
  assert.deepEqual(acpAgentArgs('grok', { permission: 'acceptEdits' }), ['--no-auto-update', 'agent', 'stdio'])
  assert.equal(usesAcp({ vendor: 'grok', chatOnly: true }), true)
})


test('which permission modes a chat run over ACP can carry', () => {
  assert.equal(acpCarriesPermission('grok', 'default'), true)
  assert.equal(acpCarriesPermission('grok', 'bypassPermissions'), true)
  assert.equal(acpCarriesPermission('grok', 'plan'), true)
  for (const p of ['acceptEdits', 'auto']) assert.equal(acpCarriesPermission('grok', p), false)
  for (const p of ['acceptEdits', 'plan', 'auto', 'bypassPermissions']) assert.equal(acpCarriesPermission('antigravity', p), true)
  // Agents not run over ACP are not limited here.
  assert.equal(acpCarriesPermission('claude', 'plan'), true)
})

test('a running ACP chat takes a new model, effort or mode at once where it can, and is started again where not', () => {
  // Antigravity: config options and session modes, as it is given them as it opens.
  assert.deepEqual(acpLiveChange('antigravity', { model: 'a' }, { model: 'b', effort: 'low' }), {
    config: [{ configId: 'model', value: 'b' }, { configId: 'thought_level', value: 'low' }],
  })
  assert.deepEqual(acpLiveChange('antigravity', { permission: 'plan' }, { permission: 'acceptEdits' }), { config: [], mode: 'accept-edits' })
  assert.deepEqual(acpLiveChange('antigravity', { permission: 'auto' }, {}), { config: [], mode: 'default' })
  assert.deepEqual(acpLiveChange('antigravity', undefined, { permission: 'plan', model: 'm' }), { config: [{ configId: 'model', value: 'm' }], mode: 'plan' })
  // Never asking is a start flag; a cleared model or effort has no name to set.
  assert.equal(acpLiveChange('antigravity', {}, { permission: 'bypassPermissions' }), null)
  assert.equal(acpLiveChange('antigravity', { permission: 'bypassPermissions' }, { permission: 'plan' }), null)
  assert.equal(acpLiveChange('antigravity', { model: 'a' }, {}), null)
  assert.equal(acpLiveChange('antigravity', { effort: 'low' }, {}), null)
  // Grok Build takes them as flags only.
  assert.equal(acpLiveChange('grok', { model: 'a' }, { model: 'b' }), null)
  // Grok Build takes plan at once, and goes back to the mode it starts in; its model and effort are flags.
  assert.deepEqual(acpLiveChange('grok', {}, { permission: 'plan' }), { config: [], mode: 'plan' })
  assert.deepEqual(acpLiveChange('grok', { permission: 'plan' }, { permission: 'default' }), { config: [], mode: 'agent' })
  assert.deepEqual(acpLiveChange('grok', { permission: 'plan' }, {}), { config: [], mode: 'agent' })
  assert.equal(acpLiveChange('grok', { permission: 'plan' }, { permission: 'plan', model: 'b' }), null)
  assert.equal(acpLiveChange('grok', { permission: 'plan' }, { permission: 'bypassPermissions' }), null)
  assert.equal(acpLiveChange('grok', { permission: 'bypassPermissions' }, { permission: 'plan' }), null)
  assert.equal(acpLiveChange('grok', { permission: 'plan' }, { permission: 'acceptEdits' }), null)
  assert.deepEqual(acpLiveModes('grok'), ['agent', 'plan'])
  assert.equal(acpLiveChange('claude', { model: 'a' }, { model: 'b' }), null)
})

test('the model and effort an ACP chat sets once its session is open', () => {
  // Antigravity CLI 1.5.20: the config options model and thought_level, set by session/set_config_option.
  assert.deepEqual(acpSessionConfig('antigravity'), [])
  assert.deepEqual(acpSessionConfig('antigravity', { permission: 'plan' }), [])
  assert.deepEqual(acpSessionConfig('antigravity', { model: 'gemini-4-hydrogen', effort: 'low', permission: 'acceptEdits' }), [
    { configId: 'model', value: 'gemini-4-hydrogen' },
    { configId: 'thought_level', value: 'low' },
  ])
  assert.deepEqual(acpSessionConfig('antigravity', { effort: 'xhigh' }), [{ configId: 'thought_level', value: 'xhigh' }])
  // Grok Build's model and effort are flags already.
  assert.deepEqual(acpSessionConfig('grok', { model: 'grok-4.7', effort: 'high' }), [])
  assert.deepEqual(JSON.parse(acpSetConfigLine(4, 's-1', 'thought_level', 'low')), { jsonrpc: '2.0', id: 4, method: 'session/set_config_option', params: { sessionId: 's-1', configId: 'thought_level', value: 'low' } })
})

test('a chat that cannot carry a permission mode starts without it; a terminal keeps it', () => {
  const draft = (launch: { model?: string; permission: string }) => ({
    ...createInitialState(),
    sessions: [{ id: 'd', vendor: 'grok' as const, cwd: '/w', title: 'New', createdAt: 0, draft: true as const, launch }],
  })
  const started = (launch: { model?: string; permission: string }, view: 'chat' | 'terminal') => {
    const s = startDraft(draft(launch), 'd', { view }).sessions[0]!
    return [s.launch, s.chosenPermission]
  }
  assert.deepEqual(started({ permission: 'plan' }, 'chat'), [{ permission: 'plan' }, 'plan'])
  assert.deepEqual(started({ permission: 'acceptEdits' }, 'chat'), [undefined, undefined])
  assert.deepEqual(started({ model: 'grok-4.7', permission: 'acceptEdits' }, 'chat'), [{ model: 'grok-4.7' }, undefined])
  assert.deepEqual(started({ permission: 'bypassPermissions' }, 'chat'), [{ permission: 'bypassPermissions' }, 'bypassPermissions'])
  assert.deepEqual(started({ permission: 'plan' }, 'terminal'), [{ permission: 'plan' }, 'plan'])
})

// Lines as Grok Build 1.0.98's `grok agent stdio` wrote them (an image file read; an image made), cut down.
const IMAGE_READ =
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call_update","toolCallId":"call_r","status":"completed","content":[{"type":"content","content":{"type":"image","data":"AAAA","mimeType":"image/jpeg"}}],"rawOutput":{"type":"ReadFile"}}}}'
const IMAGE_MADE =
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call_update","toolCallId":"call_g","status":"completed","content":[{"type":"content","content":{"type":"text","text":"{\\"path\\":\\"C:\\\\\\\\grok\\\\\\\\sessions\\\\\\\\p\\\\\\\\01a0-0001\\\\\\\\images\\\\\\\\1.jpg\\"}"}}],"rawOutput":{"type":"ImageGen","path":"C:\\\\grok\\\\sessions\\\\p\\\\01a0-0001\\\\images\\\\1.jpg","filename":"1.jpg"}}}}'

test('a tool’s images are read: the data of an image file read, and the file an image made was saved to', () => {
  const read = one(IMAGE_READ)
  assert.ok(read.kind === 'update' && read.update.type === 'tool-call')
  assert.deepEqual(read.update.images, ['data:image/jpeg;base64,AAAA'])
  assert.equal(read.update.imageFiles, undefined)
  const made = one(IMAGE_MADE)
  assert.ok(made.kind === 'update' && made.update.type === 'tool-call')
  assert.deepEqual(made.update.imageFiles, ['C:\\grok\\sessions\\p\\01a0-0001\\images\\1.jpg'])
  assert.equal(made.update.images, undefined)
  // Another tool's output that merely has a path is not an image made.
  const other = one(IMAGE_MADE.replace('"type":"ImageGen"', '"type":"WriteFile"'))
  assert.ok(other.kind === 'update' && other.update.type === 'tool-call')
  assert.equal(other.update.imageFiles, undefined)
})

test('an error’s detail is added to its message, once', () => {
  const err = (e: string) => one(`{"jsonrpc":"2.0","id":3,"error":${e}}`)
  assert.deepEqual(err('{"code":-32603,"message":"Internal error","data":"API error (status 403 Forbidden): permission-denied"}'), { kind: 'response', id: 3, error: 'Internal error: API error (status 403 Forbidden): permission-denied' })
  assert.deepEqual(err('{"code":-32603,"message":"Internal error","data":{"message":"refused"}}'), { kind: 'response', id: 3, error: 'Internal error: refused' })
  assert.deepEqual(err('{"code":-32603,"message":"Internal error","data":"Internal error"}'), { kind: 'response', id: 3, error: 'Internal error' })
  assert.deepEqual(err('{"code":-32603,"message":"Internal error","data":42}'), { kind: 'response', id: 3, error: 'Internal error' })
})

test('whether the agent takes images, from its answer to the hello', () => {
  assert.equal(acpPromptImages({ agentCapabilities: { promptCapabilities: { image: true } } }), true)
  assert.equal(acpPromptImages({ agentCapabilities: { promptCapabilities: { image: false, audio: true } } }), false)
  assert.equal(acpPromptImages({ agentCapabilities: { loadSession: true } }), false)
  // No capabilities given at all: nothing is known, so nothing is claimed.
  assert.equal(acpPromptImages({ protocolVersion: 1 }), undefined)
  assert.equal(acpPromptImages(undefined), undefined)
  assert.equal(acpPromptImages('x'), undefined)
})

test('a Grok chat read back in is told to leave Plan, which it remembers with the conversation', () => {
  assert.deepEqual(acpLoadMode('grok', 'plan'), { mode: 'plan', required: true })
  assert.deepEqual(acpLoadMode('grok', 'bypassPermissions'), { mode: 'agent', required: false })
  assert.deepEqual(acpLoadMode('grok', undefined), { mode: 'agent', required: false })
  assert.deepEqual(acpLoadMode('antigravity', 'plan'), { mode: 'plan', required: true })
  assert.equal(acpLoadMode('antigravity', 'default'), null)
})

test('Goose: how it starts, how it asks, and what it says when no provider is set up', () => {
  assert.deepEqual(acpAgentArgs('goose'), ['acp'])
  assert.equal(usesAcp({ vendor: 'goose', chatOnly: true }), true)
  assert.equal(usesAcp({ vendor: 'goose' }), false)
  // It starts approving everything: the chat asks, unless never asking was chosen.
  assert.equal(acpSessionMode('goose', undefined), 'approve')
  assert.equal(acpSessionMode('goose', 'default'), 'approve')
  assert.equal(acpSessionMode('goose', 'bypassPermissions'), 'auto')
  assert.equal(acpCarriesPermission('goose', 'plan'), false)
  assert.equal(acpCarriesPermission('goose', 'bypassPermissions'), true)
  assert.equal(signInCommand('goose', 'goose'), 'goose configure')
  assert.equal(acpSetupWords('goose', 'Failed to resolve provider and model: Configuration value not found: GOOSE_PROVIDER'), 'Goose has no model provider set up. Run goose configure in a terminal, then try again.')
  // Ordinary errors that mention a provider or a model are left as they are.
  assert.equal(acpSetupWords('goose', 'The model is overloaded, try again later'), undefined)
  assert.equal(acpSetupWords('goose', 'Rate limit exceeded for provider openai'), undefined)
  assert.equal(acpSetupWords('goose', 'The folder is not there'), undefined)
  assert.equal(acpSetupWords('opencode', 'No model'), undefined)
})

test('a listed page keeps the sessions with a folder, without child sessions', () => {
  const page = acpListedSessions({
    sessions: [
      { sessionId: 'ses_a', cwd: '/p', title: ' Fix it ', updatedAt: '2026-01-02T03:04:05Z' },
      { sessionId: 'ses_child', cwd: '/p', _meta: { child: { parentID: 'ses_a' } } },
      { sessionId: 'ses_nowhere' },
    ],
    nextCursor: 'more',
  })
  assert.deepEqual(page, { sessions: [{ id: 'ses_a', cwd: '/p', title: 'Fix it', updatedAt: Date.parse('2026-01-02T03:04:05Z') }], next: 'more' })
  assert.deepEqual(acpListedSessions(null), { sessions: [] })
  assert.equal(acpListsSessions({ agentCapabilities: { sessionCapabilities: { list: {} } } }), true)
  assert.equal(acpListsSessions({ agentCapabilities: { loadSession: true } }), false)
  const openCode = (version: string) => ({ agentInfo: { name: 'OpenCode', version }, agentCapabilities: { sessionCapabilities: { list: {} } } })
  assert.equal(acpListsSessions(openCode('1.19.6')), false)
  assert.equal(acpListsSessions(openCode('2.6.7')), true)
  assert.equal(JSON.parse(acpListSessionsLine(2, 'more')).params.cursor, 'more')
})

const permissionOf = (toolCall: Record<string, unknown>, options: { optionId: string; name: string; kind: string }[] = [{ optionId: 'y', name: 'Allow', kind: 'allow_once' }]) => {
  const ask = one(JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'session/request_permission', params: { sessionId: 's-1', toolCall: { toolCallId: 'p1', ...toolCall }, options } }))
  if (ask.kind !== 'permission') throw new Error('not a permission')
  return ask
}
const PLAN_OPTIONS = [
  { optionId: 'auto', name: 'Yes, and use auto mode', kind: 'allow_always' },
  { optionId: 'bypass', name: 'Yes, and bypass permissions', kind: 'allow_always' },
  { optionId: 'edits', name: 'Yes, manually approve edits', kind: 'allow_once' },
  { optionId: 'plan', name: 'No, keep planning', kind: 'reject_once' },
]

test('a plan to go ahead with shows the plan its input gives, with the rest of what came below it', () => {
  const plan = (content: unknown[], rawInput: unknown, options = PLAN_OPTIONS) => permissionOf({ title: 'Ready to code?', kind: 'switch_mode', content, rawInput }, options)
  const same = plan([{ type: 'content', content: { type: 'text', text: '## Plan\n1. Do it' } }], { plan: '## Plan\n1. Do it' })
  const card = acpApproval('p', 's', same)
  assert.equal(card.planText, '## Plan\n1. Do it')
  assert.equal(card.detail, '')
  assert.deepEqual(card.suggestions.map((s) => s.label), ['Yes, and use auto mode'])
  assert.equal(card.yesLabel, undefined)
  const pick = (ask: typeof same, answer: Parameters<typeof acpApprovalAnswerLine>[1]) => JSON.parse(acpApprovalAnswerLine(ask, answer)).result.outcome.optionId
  assert.equal(pick(same, { behavior: 'allow' }), 'edits')
  assert.equal(pick(same, { behavior: 'allow', suggestion: 0 }), 'auto')
  assert.equal(pick(same, { behavior: 'deny' }), 'plan')
  // What else its input holds, and a text that says something else, stay below the plan.
  const more = acpApproval('p', 's', plan([{ type: 'content', content: { type: 'text', text: 'Also: tidy up' } }], { plan: 'Do it', allowedPrompts: [{ tool: 'Bash', prompt: 'run tests' }] }))
  assert.equal(more.planText, 'Do it')
  assert.ok(more.detail.includes('Also: tidy up'))
  assert.ok(more.detail.includes('"allowedPrompts"') && more.detail.includes('run tests'))
  // No plan in its input: not a plan card, and its title and texts stay.
  const switchOnly = acpApproval('p', 's', permissionOf({ title: 'Switch to full access', kind: 'switch_mode', content: [{ type: 'content', content: { type: 'text', text: 'To go faster' } }] }))
  assert.equal(switchOnly.planText, undefined)
  assert.equal(switchOnly.summary, 'Switch to full access')
  assert.ok(switchOnly.detail.includes('To go faster'))
  // Only "always" choices: Yes is named by the first, the button is the next.
  const always = plan([], { plan: 'x' }, [
    { optionId: 'auto', name: 'Yes, and auto-accept edits', kind: 'allow_always' },
    { optionId: 'bypass', name: 'Yes, and bypass permissions', kind: 'allow_always' },
    { optionId: 'no', name: 'No', kind: 'reject_once' },
  ])
  const alwaysCard = acpApproval('p', 's', always)
  assert.equal(alwaysCard.yesLabel, 'Yes, and auto-accept edits')
  assert.deepEqual(alwaysCard.suggestions.map((s) => s.label), ['Yes, and bypass permissions'])
  assert.equal(pick(always, { behavior: 'allow' }), 'auto')
  assert.equal(pick(always, { behavior: 'allow', suggestion: 0 }), 'bypass')
  const single = plan([], { plan: 'x' }, [{ optionId: 'auto', name: 'Yes', kind: 'allow_always' }, { optionId: 'no', name: 'No', kind: 'reject_always' }])
  assert.deepEqual(acpApproval('p', 's', single).suggestions, [])
  assert.equal(pick(single, { behavior: 'deny' }), 'no')
  // A choice with no name leaves Yes as it is.
  assert.equal(acpApproval('p', 's', plan([], { plan: 'x' }, [{ optionId: 'auto', name: '  ', kind: 'allow_always' }])).yesLabel, undefined)
  const other = one(PERMISSION)
  if (other.kind !== 'permission') throw new Error('not a permission')
  assert.equal(acpApproval('a', 's', other).planText, undefined)
})

test('a change found only in its content shows as lines taken out and put in, and keeps its title unless that only names the file', () => {
  const edit = (title: string, kind: string, content: unknown[], rawInput?: unknown) =>
    acpApproval('e', 's', permissionOf({ title, kind, content, ...(rawInput !== undefined ? { rawInput } : {}) }))
  const diff = { type: 'diff', path: '/w/a.ts', oldText: 'let a = 1', newText: 'const a = 1\nexport { a }' }
  for (const title of ['/w/a.ts', 'a.ts']) {
    const card = edit(title, 'edit', [diff])
    assert.equal(card.summary, '/w/a.ts')
    assert.equal(card.detail, '- let a = 1\n+ const a = 1\n+ export { a }')
    assert.equal(card.diffFrom, 0)
  }
  // A title that says more, or a call that is not an edit, keeps it: the file goes in the frame.
  const run = edit('Run npm install, then edit', 'execute', [{ type: 'content', content: { type: 'text', text: 'Installs first' } }, diff])
  assert.equal(run.summary, 'Run npm install, then edit')
  assert.equal(run.detail, 'Installs first\n\n/w/a.ts\n- let a = 1\n+ const a = 1\n+ export { a }')
  assert.equal(run.diffFrom, 2)
  assert.equal(edit('Edit a.ts to export it', 'edit', [diff]).summary, 'Edit a.ts to export it')
  const two = edit('Edit two files', 'edit', [{ type: 'diff', path: '/w/a.ts', newText: 'x' }, { type: 'diff', path: '/w/b.ts', oldText: 'y', newText: 'z' }])
  assert.equal(two.summary, 'Edit two files')
  assert.equal(two.detail, '/w/a.ts\n+ x\n\n/w/b.ts\n- y\n+ z')
  // Its input, when it gives one, stays what the card shows, and the changes follow it.
  const withInput = edit('a.ts', 'edit', [{ type: 'diff', path: '/w/a.ts', newText: 'x' }], { path: '/w/a.ts' })
  assert.equal(withInput.summary, 'a.ts')
  assert.ok(withInput.detail.startsWith('{') && withInput.detail.includes('"path"') && withInput.detail.endsWith('/w/a.ts\n+ x'))
  assert.ok(edit('a.ts', 'edit', [{ type: 'diff', path: '/w/a.ts', newText: 'x'.repeat(5000) }]).detail.endsWith('(1002 more characters)'))
})

const askEdit = (content: unknown[], rawInput?: unknown, kind = 'edit') =>
  acpApproval('e', 's', permissionOf({ title: 'Edit a.ts to fix it', kind, content, ...(rawInput !== undefined ? { rawInput } : {}) }))
const FILE = Array.from({ length: 200 }, (_, i) => `line ${i + 1} of a file, as long as such lines are`)
const fileWith = (changed: Record<number, string>) => FILE.map((line, i) => changed[i + 1] ?? line).join('\n') + '\n'

test('a file given whole before and after shows the lines that change, with a few around them', () => {
  const change = (oldText: string | undefined, newText: string) => askEdit([{ type: 'diff', path: '/w/a.ts', oldText, newText }]).detail
  const at = (...lines: number[]) => lines.map((n) => '  ' + FILE[n - 1])
  assert.equal(change(fileWith({}), fileWith({ 120: 'now this' })), ['/w/a.ts', '…', ...at(117, 118, 119), '- ' + FILE[119], '+ now this', ...at(121, 122, 123), '…'].join('\n'))
  assert.equal(change(fileWith({}).replaceAll('\n', '\r\n'), fileWith({ 200: 'the end' })), ['/w/a.ts', '…', ...at(197, 198, 199), '- ' + FILE[199], '+ the end'].join('\n'))
  // Two changes far apart: what stays between them is left out, and said to be.
  assert.equal(change(fileWith({}), fileWith({ 10: 'one', 150: 'two' })),
    ['/w/a.ts', '…', ...at(7, 8, 9), '- ' + FILE[9], '+ one', ...at(11, 12, 13), '…', ...at(147, 148, 149), '- ' + FILE[149], '+ two', ...at(151, 152, 153), '…'].join('\n'))
  // Only line breaks differ.
  assert.equal(change('a\nb', 'a\nb\n'), '/w/a.ts\n  a\n  b\n+ ')
  assert.equal(change('a\r\nb', 'a\nb'), '/w/a.ts\n- a\r\n+ a\n  b')
  // A carriage return that ends no line.
  assert.equal(change(undefined, 'a # b\rc\r\nd'), '/w/a.ts\n+ a # b\rc\n+ d')
  // A new file, an empty one, and one emptied.
  assert.equal(change(undefined, 'a\nb\n'), '/w/a.ts\n+ a\n+ b')
  assert.equal(change(undefined, ''), '/w/a.ts\n+ ')
  assert.equal(change('a\nb\n', ''), '/w/a.ts\n- a\n- b')
})

test('what a request gives both in its input and beside it is shown once', () => {
  const text = FILE.slice(0, 60).join('\n')
  const fresh = { type: 'diff', path: '/w/a.ts', newText: text }
  const input = { path: '/w/a.ts', content: text }
  // As lines, under the rest of the input.
  const lines = text.split('\n').map((line) => '\n+ ' + line).join('')
  const both = askEdit([fresh], input)
  assert.equal(both.detail, JSON.stringify({ path: '/w/a.ts', content: '…' }, null, 2) + '\n\n/w/a.ts' + lines)
  assert.equal(both.plainYes, true)
  const swap = askEdit([{ ...fresh, oldText: 'a\nb', newText: 'a\nc' }], { path: '/w/a.ts', old: 'a\nb', new: 'a\nc', all: true })
  assert.equal(swap.detail, JSON.stringify({ path: '/w/a.ts', all: true }, null, 2) + '\n\n/w/a.ts\n  a\n- b\n+ c')
  // Each place it stands in, which is not on the list (see ACP_FORMS in plainYes.ts).
  assert.equal(swap.plainYes, undefined)
  // With every line of it, also those that stay.
  const long = (line: string) => [...FILE.slice(0, 9), line, ...FILE.slice(10, 20), 'x', ...FILE.slice(21, 30)].join('\n')
  const stays = askEdit([{ ...fresh, oldText: long('a'), newText: long('b') }], { path: '/w/a.ts', old: long('a'), new: long('b') })
  assert.equal(stays.detail, JSON.stringify({ path: '/w/a.ts' }, null, 2) + '\n\n/w/a.ts\n' + long('a').split('\n').map((line) => (line === 'a' ? '- a\n+ b' : '  ' + line)).join('\n'))
  assert.equal(stays.plainYes, true)
  // In the input, where that is the one place that says all of it: deeper in it, and where line breaks change too.
  for (const [change, given] of [
    [{ oldText: 'a', newText: 'b' }, { path: '/w/a.ts', edits: [{ old: 'a', new: 'b' }] }],
    [{ oldText: 'a\nb', newText: 'a\r\nc' }, { path: '/w/a.ts', old: 'a\nb', new: 'a\r\nc' }],
    [{ newText: 'a\rb' }, { path: '/w/a.ts', content: 'a\rb' }],
    [{ oldText: '# a\n', newText: '# b' }, { path: '/w/a.ts', old: '# a\n', new: '# b' }],
  ]) {
    const card = askEdit([{ ...fresh, ...change }], given)
    assert.equal(card.detail, JSON.stringify(given, null, 2))
    assert.equal(card.diffFrom, undefined)
    assert.equal(card.plainYes, 'edits' in given! ? undefined : true)
  }
  // Put in where nothing was: the field that says it stays, and the lines say how the text ends.
  for (const [oldText, old] of [[undefined, undefined], ['', undefined], [undefined, ''], ['', '']]) for (const key of ['content', 'new_string', 'text']) {
    for (const [now, lines] of [['a', '+ a'], ['a\n', '+ a\n+ '], ['a\n\n', '+ a\n+ \n+ '], ['…', '+ …']] as const) {
      const before = { path: '/w/a.ts', ...(old === undefined ? {} : { old }) }
      const card = askEdit([{ ...fresh, oldText, newText: now }], { ...before, [key]: now })
      assert.equal(card.detail, JSON.stringify({ ...before, [key]: '…' }, null, 2) + '\n\n/w/a.ts\n' + lines)
      assert.equal(card.plainYes, true)
    }
  }
  const gone = { path: '/w/a.ts', old: '# a\n', new: '' }
  assert.equal(askEdit([{ ...fresh, oldText: '# a\n', newText: '' }], gone).detail, JSON.stringify(gone, null, 2))
  const words = { type: 'content', content: { type: 'text', text: 'npm test' } }
  assert.equal(askEdit([words], { command: 'npm test' }, 'execute').detail, JSON.stringify({ command: 'npm test' }, null, 2))
  // Said in part, or otherwise, the change is there; and for another file, or one emptied, too.
  for (const other of [{ ...fresh, newText: 'x' }, { ...fresh, path: '/w/b.ts' }, { ...fresh, oldText: text, newText: '' }]) {
    const card = askEdit([other], input)
    assert.match(card.detail, /\n[+-] /, JSON.stringify(other).slice(0, 80))
    assert.equal(card.plainYes, undefined)
  }
  assert.ok(askEdit([{ ...fresh, newText: 'x' }], input).detail.includes(JSON.stringify(text)))
})

test('only fields whose names say what the lines do are shown as them, and the rest stays as it is', () => {
  const change = { type: 'diff', path: '/w/a.ts', oldText: 'one()', newText: 'two()' }
  const both = (input: object, diff: object) => {
    const card = askEdit([diff], { path: '/w/a.ts', ...input })
    assert.ok(card.detail.startsWith(JSON.stringify({ path: '/w/a.ts', ...input }, null, 2) + '\n\n/w/a.ts\n'), card.detail)
    assert.equal(card.plainYes, undefined)
  }
  // The input and the change say different things: both are there, whole.
  both({ old_string: 'two()', new_string: 'one()' }, change)
  both({ old_string: 'three()', new_string: 'two()' }, change)
  both({ old_string: 'one()', new_string: 'two()' }, { ...change, oldText: undefined })
  both({ content: 'two()', text: 'three()' }, { ...change, oldText: undefined })
  both({ edits: [{ old: 'one()', new: 'x' }, { old: 'y', new: 'two()' }] }, change)
  // A field of another name is not one of them.
  both({ a_new_field: 'two()' }, { ...change, oldText: undefined })
  const more = askEdit([{ ...change, oldText: undefined }], { path: '/w/a.ts', content: 'two()', a_new_field: 'two()' })
  assert.equal(more.detail, JSON.stringify({ path: '/w/a.ts', content: '…', a_new_field: 'two()' }, null, 2) + '\n\n/w/a.ts\n+ two()')
  for (const [old, now] of [['oldText', 'newText'], ['TargetContent', 'ReplacementContent'], ['old_str', 'new_str']] as const) {
    const card = askEdit([change], { path: '/w/a.ts', [old]: 'one()', [now]: 'two()' })
    assert.equal(card.detail, JSON.stringify({ path: '/w/a.ts' }, null, 2) + '\n\n/w/a.ts\n- one()\n+ two()')
    assert.equal(card.plainYes, true)
  }
})

test('a change names its file, unless the input or the title is that path', () => {
  const edits = { edits: [{ old: 'one', new: 'two' }] }
  const asks = (title: string, path: string, rawInput: object) => acpApproval('e', 's', permissionOf({ title, kind: 'edit', content: [{ type: 'diff', path, oldText: 'one', newText: 'two' }], rawInput }))
  for (const title of ['/w/a.ts', 'Edit /w/a.ts', 'Edit /w/a b.ts', 'Edit a.ts']) for (const path of ['/w/a', 'a', 'b.ts']) {
    const card = asks(title, path, edits)
    assert.equal(card.detail, JSON.stringify(edits, null, 2) + '\n\n' + path + '\n- one\n+ two', title + ' ' + path)
    assert.equal(card.plainYes, undefined)
  }
  for (const card of [asks('/w/a.ts', '/w/a.ts', edits), asks('Edit it', '/w/a.ts', { path: '/w/a.ts', ...edits })]) {
    assert.ok(!card.detail.includes('- one'))
    assert.equal(card.plainYes, undefined)
  }
})

test('a change is said by the input only where its file and its words stand together', () => {
  const edits = [{ path: 'a.txt', old: 'one', new: 'two' }, { path: 'b.txt', old: 'three', new: 'four' }]
  const asks = (paths: string[], rawInput: object = { edits }) => askEdit(edits.map((r, i) => ({ type: 'diff', path: paths[i], oldText: r.old, newText: r.new })), rawInput)
  assert.equal(asks(['a.txt', 'b.txt']).detail, JSON.stringify({ edits }, null, 2))
  assert.equal(asks(['b.txt', 'a.txt']).detail, JSON.stringify({ edits }, null, 2) + '\n\nb.txt\n- one\n+ two\n\na.txt\n- three\n+ four')
  // A file around the edits is theirs, unless they name one.
  const bare = edits.map(({ path: _, ...rest }) => rest)
  assert.equal(asks(['c.txt', 'c.txt'], { path: 'c.txt', edits: bare }).detail, JSON.stringify({ path: 'c.txt', edits: bare }, null, 2))
  assert.ok(asks(['c.txt', 'c.txt'], { path: 'c.txt', edits }).detail.endsWith('\n\nc.txt\n- one\n+ two\n\nc.txt\n- three\n+ four'))
  for (const paths of [['a.txt', 'b.txt'], ['b.txt', 'a.txt']]) assert.equal(asks(paths).plainYes, undefined)
})

test('a file written over shows what changes in it, and the rest of the input', () => {
  const before = fileWith({})
  const after = fileWith({ 120: 'now this' })
  const diff = { type: 'diff', path: '/w/a.ts', oldText: before, newText: after }
  const card = askEdit([diff], { path: '/w/a.ts', content: after, mode: 'overwrite' })
  assert.ok(card.detail.startsWith(JSON.stringify({ path: '/w/a.ts', mode: 'overwrite' }, null, 2) + '\n\n/w/a.ts\n…\n  '), card.detail)
  assert.ok(card.detail.includes('\n+ now this\n'))
  assert.equal(card.detail.split('\n')[card.diffFrom!], '/w/a.ts')
  assert.equal(card.plainYes, undefined)
  assert.equal(askEdit([diff], after).diffFrom, 0)
  // A command stays as it is, whatever comes beside it.
  assert.ok(askEdit([diff], { command: after }, 'execute').detail.startsWith(JSON.stringify({ command: after }, null, 2).slice(0, 3000)))
})

test('the agent’s own list over a change is not part of it', () => {
  const card = askEdit([{ type: 'content', content: { type: 'text', text: 'Why:\n- it is slow\n- it is long' } }, { type: 'diff', path: '/w/a.ts', oldText: 'x', newText: 'y' }])
  assert.deepEqual(card.detail.split('\n').slice(card.diffFrom), ['/w/a.ts', '- x', '+ y'])
})

test('whatever a permission request holds shows somewhere on its card', () => {
  // A plan card's heading is its own, so its summary is not on it.
  const shown = (card: ReturnType<typeof acpApproval>) => [card.planText === undefined ? card.summary : '', card.detail, card.planText ?? ''].join('\n')
  const words = (value: unknown): string[] => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(words)
    : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...words(v)]) : value === undefined ? [] : [String(value)]
  const text = { type: 'content', content: { type: 'text', text: 'A word from the agent' } }
  const diff = { type: 'diff', path: '/w/some.ts', oldText: 'old line', newText: 'new line' }
  const input = { command: 'npm test', plan: 'The plan', somethingNew: { deep: ['first', 2, true] } }
  for (const kind of ['execute', 'edit', 'switch_mode', 'think', 'something_new']) {
    for (const call of [
      { title: 'The title', kind, content: [text, diff], rawInput: input },
      { title: 'The title', kind, content: [text, diff] },
      { title: 'The title', kind, rawInput: 'a string input' },
    ]) {
      const card = acpApproval('w', 's', permissionOf(call))
      const all = shown(card)
      const plan = kind === 'switch_mode' && 'rawInput' in call && typeof call.rawInput === 'object'
      // A plan card heads itself as a plan: the title, a question put to the person, is the one thing it leaves out.
      const expected = [...(plan ? [] : [call.title]), ...words(call.rawInput), 'A word from the agent'.repeat('content' in call ? 1 : 0)].filter(Boolean)
      if ('content' in call) expected.push('/w/some.ts', 'old line', 'new line')
      for (const word of expected) assert.ok(all.includes(word), kind + ': ' + word + ' not in ' + JSON.stringify(all))
    }
  }
})
