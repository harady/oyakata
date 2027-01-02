import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  JsonLineSplitter,
  claudeBackgroundTaskLine,
  claudeDenyLine,
  claudeInitializeLine,
  claudeInterruptLine,
  claudeSessionCommands,
  claudePlanAnswerLine,
  claudeResumeAgainMs,
  claudeSideAnswer,
  claudeAddDirectoriesLine,
  claudeGetSettingsLine,
  claudeReloadSkillsLine,
  claudeMcpReconnectLine,
  claudeMcpServers,
  claudeMcpStatusLine,
  claudeMcpToggleLine,
  claudeSideQuestionArgs,
  claudeStreamAnswerLine,
  claudeStreamAnswerMode,
  claudeStreamApproval,
  continueInChat,
  continueInTerminal,
  forkClaudeChat,
  forkCodexChat,
  setVendorSessionId,
  pane,
  parseState,
  permissionReply,
  planLaunch,
  type AppState,
  contextShown,
  claudeContextUsageLine,
  claudeFilesToRestoreLine,
  compactsBeforeMail,
  claudeStreamLiveChange,
  claudeChangeRefused,
  claudeStreamLiveChangeLines,
  claudeStreamPlan,
  createInitialState,
  rewindConversation,
  claudeStreamStatusLine,
  parseClaudeStatusLineInfo,
  parseClaudeStatusLineUsage,
  type ClaudeStreamStatus,
  usesClaudeStream,
  claudeQuestionAnswerLine,
  claudeStreamArgs,
  claudeOffersSuggestions,
  claudeShowsThinking,
  claudeTellsUpdates,
  claudeThinkingDisplayLine,
  isClaudeProgram,
  claudeStreamStatusEvent,
  claudeStreamStatusReader,
  claudeUserMessageLine,
  NO_STREAMING_REPLY,
  STREAMING_REPLY_LIMIT,
  nextStatus,
  parseClaudeStreamLine,
  parseClaudeTranscriptLine,
  pictureGoesByPath,
  cutReply,
  reduceStreamingReply,
  streamingReplyText,
  withCutReplies,
  CHAT_IMAGE_MAX_BYTES,
  type ChatItem,
  type Session,
  type ClaudeStreamEvent,
} from './index.ts'

// Lines as Claude Code 2.1.332 wrote them, cut down to the fields that matter (the real ones
// carry more, such as the whole tool list), with IDs shortened.

const INIT =
  '{"type":"system","subtype":"init","cwd":"/work/app","session_id":"s-1","tools":["Bash","Read"],"model":"claude-haiku-5-5","permissionMode":"default","slash_commands":["compact","review"],"uuid":"u1"}'
const HOOK_STARTED = '{"type":"system","subtype":"hook_started","hook_id":"h1","hook_name":"SessionStart:startup","hook_event":"SessionStart","session_id":"s-1"}'
const MESSAGE_START =
  '{"type":"stream_event","event":{"type":"message_start","message":{"model":"claude-haiku-5-5","id":"msg_1","type":"message","role":"assistant","content":[]}},"session_id":"s-1","parent_tool_use_id":null}'
const TEXT_DELTA =
  '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"still "}},"session_id":"s-1","parent_tool_use_id":null}'
const TOOL_INPUT_DELTA =
  '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"command\\""}},"session_id":"s-1"}'
const ASK =
  '{"type":"control_request","request_id":"r-ask","request":{"subtype":"can_use_tool","tool_name":"AskUserQuestion","display_name":"AskUserQuestion","input":{"questions":[{"question":"Which color?","header":"Color","options":[{"label":"Red","description":"r"},{"label":"Blue","description":"b"},{"label":"Green","description":"g"}],"multiSelect":false}]},"tool_use_id":"toolu_a","requires_user_interaction":true}}'
const CAN_USE_BASH =
  '{"type":"control_request","request_id":"r-bash","request":{"subtype":"can_use_tool","tool_name":"Bash","display_name":"Bash","input":{"command":"echo hi > a.txt","description":"Write hi into a.txt"},"description":"Write hi into a.txt","permission_suggestions":[],"tool_use_id":"toolu_b"}}'
const INTERRUPT_OK = '{"type":"control_response","response":{"subtype":"success","request_id":"int-1","response":{"still_queued":[]}}}'
const RESULT_OK =
  '{"duration_api_ms":3289,"stop_reason":"end_turn","session_id":"s-1","total_cost_usd":0.0088,"usage":{"input_tokens":4,"cache_creation_input_tokens":400,"cache_read_input_tokens":300,"output_tokens":309},"terminal_reason":"completed","is_error":false,"num_turns":2,"subtype":"success","result":"done","type":"result","duration_ms":4100}'
const RESULT_INTERRUPTED =
  '{"stop_reason":"end_turn","session_id":"s-1","terminal_reason":"aborted_streaming","is_error":true,"subtype":"error_during_execution","type":"result","duration_ms":1500}'
const RESULT_FAILED = '{"session_id":"s-1","terminal_reason":"completed","is_error":true,"subtype":"error_max_turns","type":"result"}'
const RATE_LIMIT =
  '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1796436000,"rateLimitType":"seven_day","isUsingOverage":false,"unifiedWindows":{"seven_day":{"utilization":0.38,"resetsAt":1796436000,"status":"allowed"}}},"session_id":"s-1"}'
// What the conversation file also holds; the chat reads it from there.
const ASSISTANT =
  '{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_1","type":"message","role":"assistant","content":[{"type":"text","text":"still here"}]},"session_id":"s-1"}'

const one = (line: string): ClaudeStreamEvent => {
  const events = parseClaudeStreamLine(line)
  assert.equal(events.length, 1, line)
  return events[0]!
}

test('reads the session start', () => {
  assert.deepEqual(one(INIT), {
    kind: 'init',
    sessionId: 's-1',
    model: 'claude-haiku-5-5',
    permissionMode: 'default',
    slashCommands: ['compact', 'review'],
  })
})

test('leaves out what the conversation file and the hooks already say', () => {
  for (const line of [HOOK_STARTED, ASSISTANT, TOOL_INPUT_DELTA]) assert.deepEqual(parseClaudeStreamLine(line), [])
})

test('skips lines it cannot read instead of failing', () => {
  for (const line of ['', 'not json', '[]', '42', 'null', '{"type":"result"', '{"type":"control_request","request":{}}'])
    assert.deepEqual(parseClaudeStreamLine(line), [])
})

test('reads the reply as it is being written', () => {
  assert.deepEqual(one(MESSAGE_START), { kind: 'message-start', messageId: 'msg_1' })
  assert.deepEqual(one(TEXT_DELTA), { kind: 'text-delta', index: 0, text: 'still ' })
})

test('reads a question the user has to answer', () => {
  const ask = one(ASK)
  assert.equal(ask.kind, 'question')
  if (ask.kind !== 'question') return
  assert.equal(ask.requestId, 'r-ask')
  assert.equal(ask.toolUseId, 'toolu_a')
  assert.deepEqual(
    ask.questions[0]!.options.map((o) => o.label),
    ['Red', 'Blue', 'Green'],
  )
})

test('answers a question with the chosen labels and the user’s own words', () => {
  const ask = one(ASK)
  if (ask.kind !== 'question') throw new Error('not a question')
  const reply = JSON.parse(claudeQuestionAnswerLine(ask, [{ indices: [2] }]))
  assert.deepEqual(reply, {
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: 'r-ask',
      response: { behavior: 'allow', updatedInput: { ...ask.input, answers: { 'Which color?': 'Green' } } },
    },
  })
  const several = JSON.parse(claudeQuestionAnswerLine(ask, [{ indices: [0, 1], other: ' teal ' }]))
  assert.deepEqual(several.response.response.updatedInput.answers, { 'Which color?': 'Red, Blue, teal' })
})

test('reads any other tool asked about, and answers it', () => {
  const bash = one(CAN_USE_BASH)
  assert.equal(bash.kind, 'permission')
  if (bash.kind !== 'permission') return
  assert.equal(bash.toolName, 'Bash')
  assert.deepEqual(JSON.parse(claudeDenyLine('r-bash', 'No')).response, {
    subtype: 'success',
    request_id: 'r-bash',
    response: { behavior: 'deny', message: 'No' },
  })
})

test('reads the answer to a request', () => {
  assert.deepEqual(one(INTERRUPT_OK), { kind: 'control-response', requestId: 'int-1', ok: true })
  assert.deepEqual(one('{"type":"control_response","response":{"subtype":"error","request_id":"m-1","error":"Unknown model"}}'), {
    kind: 'control-response',
    requestId: 'm-1',
    ok: false,
    error: 'Unknown model',
  })
})

test('reads the skills and commands it takes from its answer to the hello, leaving out those that open its own screen', () => {
  const commands = [
    { name: 'compact', description: 'Free up context', argumentHint: '<instructions>', builtin: true },
    { name: 'model', description: 'Set the AI model', argumentHint: '<model>', builtin: true },
    { name: 'agents', description: 'Manage subagents', builtin: true },
    { name: 'tidy', description: 'Review the changed code and clean it up, at length', menuDescription: 'Clean up the changed code', builtin: true },
    { name: 'my-skill', description: 'Does a thing (user)', argumentHint: '', descriptionEnding: ' (user)' },
    { name: 'tools:review', description: '(tools) Reviews a change', argumentHint: '<PR>', aliases: ['review'] },
    { name: 'mcp__docs__search', description: '' },
    { name: '__internal', description: 'Kept for itself' },
    { name: 'two words', description: 'Not a command' },
    { description: 'No name' },
    'not a command',
  ]
  const line = JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'hello-1', response: { commands, models: [] } } })
  assert.deepEqual(parseClaudeStreamLine(line), [
    { kind: 'control-response', requestId: 'hello-1', ok: true },
    {
      kind: 'commands',
      commands: [
        { name: 'compact', description: 'Free up context', kind: 'command' },
        { name: 'tidy', description: 'Clean up the changed code', kind: 'skill' },
        { name: 'my-skill', description: 'Does a thing', kind: 'skill' },
        { name: 'tools:review', description: '(tools) Reviews a change', kind: 'skill' },
        { name: 'mcp__docs__search', kind: 'skill' },
      ],
    },
  ])
  // The answer to any other request names none.
  assert.deepEqual(parseClaudeStreamLine(INTERRUPT_OK), [{ kind: 'control-response', requestId: 'int-1', ok: true }])
  assert.deepEqual(claudeSessionCommands([]), [])
  assert.match(claudeInitializeLine('hello-2'), /"subtype":"initialize"/)
})

test('the answer to the hello names the permission mode it runs in, whatever the app asked for', () => {
  const hello = (mode: unknown) => parseClaudeStreamLine(JSON.stringify({ type: 'control_response',
    response: { subtype: 'success', request_id: 'hello-3', response: { commands: [], current_permission_mode: mode } } }))[0]
  assert.deepEqual(hello('bypassPermissions'), { kind: 'control-response', requestId: 'hello-3', ok: true, permissionMode: 'bypassPermissions' })
  assert.equal((hello('default') as { permissionMode?: string }).permissionMode, 'manual')
  assert.equal((hello('no such mode') as { permissionMode?: string }).permissionMode, undefined)
  assert.equal((hello(undefined) as { permissionMode?: string }).permissionMode, undefined)
})

test('reads the end of a turn', () => {
  assert.deepEqual(one(RESULT_OK), {
    kind: 'turn-end',
    isError: false,
    interrupted: false,
    subtype: 'success',
    sessionId: 's-1',
    stopReason: 'end_turn',
    durationMs: 4100,
    costUsd: 0.0088,
    inputTokens: 704,
    outputTokens: 309,
  })
})

test('an interrupted turn is not an error', () => {
  const end = one(RESULT_INTERRUPTED)
  assert.equal(end.kind === 'turn-end' && end.interrupted, true)
  assert.equal(end.kind === 'turn-end' && end.isError, false)
  const failed = one(RESULT_FAILED)
  assert.equal(failed.kind === 'turn-end' && failed.isError, true)
})

test('reads a usage limit', () => {
  assert.deepEqual(one(RATE_LIMIT), {
    kind: 'rate-limit',
    status: 'allowed',
    window: 'seven_day',
    resetsAt: 1796436000000,
    utilization: 0.38,
    windows: [{ key: 'seven_day', utilization: 0.38, resetsAt: 1796436000000 }],
  })
})

test('what a terminal’s status line would say comes from the stream: the model, the context, the limits', () => {
  // A reply of the session's own, and the end of its turn with the model's context window.
  const reply =
    '{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_1","role":"assistant","content":[{"type":"text","text":"pong"}],"usage":{"input_tokens":2,"cache_creation_input_tokens":21709,"cache_read_input_tokens":17322,"output_tokens":4}},"parent_tool_use_id":null,"session_id":"s-1"}'
  const subagent = reply.replace('"parent_tool_use_id":null', '"parent_tool_use_id":"toolu_x"')
  const end =
    '{"type":"result","subtype":"success","is_error":false,"terminal_reason":"completed","modelUsage":{"claude-haiku-5-5":{"inputTokens":2,"contextWindow":1000000}},"session_id":"s-1"}'
  assert.deepEqual(one(reply), { kind: 'context', model: 'claude-haiku-5-5', usedTokens: 39033 })
  assert.deepEqual(parseClaudeStreamLine(subagent), [])
  // What Claude Code answers itself, as to /usage: no model gave it, and the window is as full as before.
  assert.deepEqual(parseClaudeStreamLine('{"type":"assistant","message":{"model":"<synthetic>","id":"m","role":"assistant","content":[{"type":"text","text":"Estimated cost: $0"}],"usage":{"input_tokens":0,"output_tokens":0}},"parent_tool_use_id":null}'), [])
  const ended = one(end)
  assert.equal(ended.kind === 'turn-end' && ended.contextWindow, 1000000)

  let status: ClaudeStreamStatus = {}
  const payloads: unknown[] = []
  for (const line of [INIT, reply, end, RATE_LIMIT, TEXT_DELTA]) {
    for (const event of parseClaudeStreamLine(line)) {
      const next = claudeStreamStatusLine(status, event)
      status = next.status
      if (next.payload) payloads.push(next.payload)
    }
  }
  assert.deepEqual(payloads, [
    { model: { id: 'claude-haiku-5-5' } },
    { model: { id: 'claude-haiku-5-5' } },
    { model: { id: 'claude-haiku-5-5' }, context_window: { context_window_size: 1000000, auto_compact_window: 1000000, current_usage: { input_tokens: 39033 } } },
    { rate_limits: { seven_day: { used_percentage: 38, resets_at: 1796436000 } } },
  ])
  // Read as the status line's would be.
  assert.deepEqual(parseClaudeStatusLineInfo(payloads[2])?.context, { used: 39033, size: 1000000, percent: 4, limit: 1000000 })
  assert.deepEqual(parseClaudeStatusLineUsage(payloads[3], 0)?.windows, [{ label: 'Week', usedPercent: 38, resetsAt: 1796436000000 }])
})

test('the ring uses the reported full window even when the model names a larger one', () => {
  const answer = one('{"type":"control_response","response":{"subtype":"success","request_id":"context-1","response":{"totalTokens":24261,"maxTokens":400000,"rawMaxTokens":400000,"percentage":6}}}')
  assert.deepEqual(answer, { kind: 'control-response', requestId: 'context-1', ok: true, fullWindow: 400000, autoCompactWindow: 400000 })
  const told = claudeStreamStatusLine({ model: 'm', usedTokens: 100000, contextWindow: 1000000 }, answer)
  assert.deepEqual(parseClaudeStatusLineInfo(told.payload)?.context, { used: 100000, size: 400000, percent: 25, limit: 400000 })
  const later = claudeStreamStatusLine(told.status, { kind: 'turn-end', contextWindow: 1000000, subtype: 'success', isError: false, interrupted: false })
  assert.equal(parseClaudeStatusLineInfo(later.payload)?.context?.size, 400000)
  const changed = claudeStreamStatusLine(later.status, { kind: 'context', model: 'other', usedTokens: 100000 })
  assert.equal(parseClaudeStatusLineInfo(changed.payload)?.context?.size, 1000000)
  // A Claude Code that does not answer: counted against the model's window, as before.
  const refused = one('{"type":"control_response","response":{"subtype":"error","request_id":"context-2","error":"Unsupported"}}')
  assert.equal(claudeStreamStatusLine({ usedTokens: 100000, contextWindow: 1000000 }, refused).payload, null)
  assert.deepEqual(JSON.parse(claudeContextUsageLine('context-3')).request, { subtype: 'get_context_usage' })
})

test('asks which files putting the code back would change, and reads the answer (2.1.358)', () => {
  assert.deepEqual(JSON.parse(claudeFilesToRestoreLine('files-1', 'm1')).request, { subtype: 'rewind_files', user_message_id: 'm1', dry_run: true })
  const answer = (response: object) => parseClaudeStreamLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'files-1', response } }))[0]
  assert.deepEqual(answer({ canRewind: true, filesChanged: ['C:\\work\\a.txt'], insertions: 2, deletions: 6 }), { kind: 'control-response', requestId: 'files-1', ok: true, filesChanged: ['C:\\work\\a.txt'] })
  assert.deepEqual(answer({ canRewind: false, error: 'No file checkpoint found for this message.' }), { kind: 'control-response', requestId: 'files-1', ok: true })
})

for (const limit of ['maxTokens', 'rawMaxTokens']) {
  test(`a lone ${limit} sizes the ring but leaves pre-send compaction on the model window`, () => {
    const response = { totalTokens: 50000, [limit]: 200000, categories: [{ name: 'Messages', tokens: 50000 }] }
    const answer = one(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'ctx', response } }))
    const { payload, status } = claudeStreamStatusLine({ usedTokens: 50000, contextWindow: 1000000 }, answer)
    const context = parseClaudeStatusLineInfo(payload)?.context
    assert.ok(context)
    assert.equal(contextShown(context).percent, 25)
    assert.equal(answer.kind === 'control-response' && answer.breakdown?.percent, 25)
    assert.equal(context.percent, 5)
    assert.equal(compactsBeforeMail('claude', context), false)
    const later = claudeStreamStatusLine(status, { kind: 'context', usedTokens: 60000 })
    assert.equal(parseClaudeStatusLineInfo(later.payload)?.context?.percent, 6)
    const early = claudeStreamStatusLine({ usedTokens: 50000 }, answer)
    assert.equal(compactsBeforeMail('claude', parseClaudeStatusLineInfo(early.payload)?.context), false)
    const known = claudeStreamStatusLine({ ...status, autoCompactWindow: 180000 }, answer)
    assert.equal(parseClaudeStatusLineInfo(known.payload)?.context?.percent, 28)
  })
}

test('a chat with a terminal and one without show the same context, menu included', () => {
  const answer = one(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'ctx', response: { totalTokens: 97700, rawMaxTokens: 1000000, maxTokens: 400000, categories: [{ name: 'Messages', tokens: 97700 }] } } }))
  const without = parseClaudeStatusLineInfo(claudeStreamStatusLine({ usedTokens: 97700, contextWindow: 1000000 }, answer).payload)?.context
  const withOne = parseClaudeStatusLineInfo({ context_window: { context_window_size: 1000000, used_percentage: 24, current_usage: { input_tokens: 97700 } } })?.context
  assert.ok(without && withOne)
  assert.deepEqual(contextShown(without), { used: 97700, size: 400000, percent: 24 })
  assert.deepEqual(contextShown(withOne), { ...contextShown(without), about: true })
  const menu = answer.kind === 'control-response' ? answer.breakdown : undefined
  assert.deepEqual([menu?.used, menu?.size, menu?.percent], [97700, 400000, 24])
})

test('context categories use the size it compacts within, keep deferred counts separate and ignore empty rows', () => {
  const reply = (response: unknown) => one(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'ctx', response } }))
  const categories = [
    { name: ' Messages ', tokens: 4000, details: 'private' },
    null, { name: ' ', tokens: 100 }, { name: 'Bad', tokens: '9' }, { name: 'Empty', tokens: 0 }, { name: 'Bad', tokens: -2 },
    { name: 'Tools', tokens: 5000, isDeferred: true }, { name: 'Free space', tokens: 16000 },
  ]
  const answer = reply({ totalTokens: 4000, rawMaxTokens: 20000, maxTokens: 18000, percentage: 22, categories })
  assert.deepEqual(answer, {
    kind: 'control-response', requestId: 'ctx', ok: true, fullWindow: 20000, autoCompactWindow: 18000,
    breakdown: { used: 4000, size: 18000, percent: 22, categories: [
      { name: 'Free space', tokens: 16000, deferred: false },
      { name: 'Tools', tokens: 5000, deferred: true },
      { name: 'Messages', tokens: 4000, deferred: false },
    ] },
  })
  const status = claudeStreamStatusLine({ usedTokens: 4000, contextWindow: 1000000 }, answer)
  const context = parseClaudeStatusLineInfo(status.payload)?.context
  assert.ok(context)
  assert.deepEqual(contextShown(context), { used: 4000, size: 18000, percent: 22 })
  assert.equal(context.percent, 22) // The compaction decision for session send --compact is unchanged.
  assert.equal(compactsBeforeMail('claude', context), true)
  const fallback = reply({ totalTokens: 4000, maxTokens: 20000, categories })
  assert.equal(fallback.kind === 'control-response' && fallback.breakdown?.percent, 20)
  for (const response of [{ categories }, { totalTokens: 0, maxTokens: 0, categories }, { totalTokens: 1, maxTokens: 4, categories: [] }]) {
    assert.deepEqual(reply(response), { kind: 'control-response', requestId: 'ctx', ok: true })
  }
})

test('gives the status events the hooks leave out', () => {
  const status = (line: string) => claudeStreamStatusEvent(one(line))
  assert.deepEqual(status(RESULT_OK), { name: 'Stop' })
  assert.deepEqual(status(RESULT_INTERRUPTED), { name: 'Interrupt' })
  assert.deepEqual(status(RESULT_FAILED), { name: 'StopFailure' })
  assert.deepEqual(status(ASK), { name: 'Notification', notificationType: 'elicitation_dialog' })
  assert.equal(status(TEXT_DELTA), null)
  assert.deepEqual(status(JSON.stringify({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })), { name: 'TurnGoesOn' })
  assert.deepEqual(status(JSON.stringify({ type: 'system', subtype: 'status', status: 'requesting', session_id: 's' })), { name: 'TurnGoesOn' })
  // The mode it changed to as it runs, as once a plan is approved.
  assert.deepEqual(one(JSON.stringify({ type: 'system', subtype: 'status', status: null, permissionMode: 'acceptEdits', session_id: 's' })), { kind: 'mode', permissionMode: 'acceptEdits' })
  const asks = (tool_name: string, more = {}) => status(JSON.stringify({ type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', tool_name, input: {}, ...more } }))
  assert.deepEqual(asks('Bash'), { name: 'PermissionRequest' })
  assert.deepEqual(asks('Bash', { agent_id: 'a1' }), { name: 'PermissionRequest', agentId: 'a1' })
  assert.equal(asks('mcp__oyakata__browser_open'), null)
  assert.equal(nextStatus('waiting', { kind: 'hook', hook: { name: 'TurnGoesOn' } }), 'working')
  assert.equal(nextStatus('needs-approval', { kind: 'hook', hook: { name: 'TurnGoesOn' } }), 'needs-approval')
  assert.equal(nextStatus('working', { kind: 'hook', hook: status(RESULT_INTERRUPTED)! }), 'waiting')
  assert.equal(nextStatus('working', { kind: 'hook', hook: status(ASK)! }), 'needs-approval')
})

test('a model or a mode its settings refuse is told apart from other failures', () => {
  // As Claude Code 2.1.358 says them, with `availableModels` and `disableAutoMode`.
  const error = 'Model "opus" is restricted by your organization\'s settings. Using claude-opus-5-6 instead.'
  const refused = { kind: 'option-refused', vendor: 'claude', option: 'model', asked: 'opus', used: 'claude-opus-5-6' }
  assert.deepEqual(claudeChangeRefused({ model: 'opus' }, error), refused)
  assert.deepEqual(one(JSON.stringify({ type: 'system', subtype: 'informational', content: error, level: 'warning', model_restriction: { requested_model: 'opus', effective_model: 'claude-opus-5-6', at: 'switch' } })), refused)
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'system', subtype: 'informational', content: 'Something else' })), [])
  for (const [asked, said] of [['auto', 'Cannot set permission mode to auto: auto mode disabled by settings'], ['bypassPermissions', 'Cannot set permission mode to bypassPermissions because it is disabled by settings or configuration']] as const) {
    assert.deepEqual(claudeChangeRefused({ permission: asked }, said), { kind: 'option-refused', vendor: 'claude', option: 'permission', asked, own: true })
  }
  assert.equal(claudeChangeRefused({ permission: 'auto' }, 'Failed'), null)
  assert.equal(claudeChangeRefused({ model: 'opus' }, undefined), null)
})

test('what is asked of the model between two turns is not a turn', () => {
  const read = claudeStreamStatusReader()
  const says = (o: object) => read(one(JSON.stringify(o)))?.name
  const init = { type: 'system', subtype: 'init', session_id: 's' }
  const requesting = { type: 'system', subtype: 'status', status: 'requesting', session_id: 's' }
  const start = { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } }
  assert.deepEqual([requesting, init, requesting, start].map(says), [undefined, undefined, 'TurnGoesOn', 'TurnGoesOn'])
  assert.equal(read(one(RESULT_OK))?.name, 'Stop')
  assert.deepEqual([requesting, start].map(says), [undefined, undefined])
  // One it starts itself, as when work in the background ends.
  assert.deepEqual([init, requesting].map(says), [undefined, 'TurnGoesOn'])
})

test('splits output into lines across chunks', () => {
  const split = new JsonLineSplitter()
  assert.deepEqual(split.push('{"a":1}\r\n{"b"'), ['{"a":1}'])
  assert.deepEqual(split.push(':2}\n\n'), ['{"b":2}'])
  assert.deepEqual(split.push(''), [])
})

test('reads the next message Claude Code predicts', () => {
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'prompt_suggestion', suggestion: ' add tests too ', uuid: 'u', session_id: 's' })), [{ kind: 'prompt-suggestion', text: 'add tests too' }])
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'prompt_suggestion', suggestion: '  ' })), [])
})

test('asks a side question in an unsaved copy with no tools', () => {
  const args = claudeSideQuestionArgs('c-1', 'opus')
  assert.deepEqual(args.slice(0, 9), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--resume', 'c-1', '--fork-session'])
  assert.ok(args.includes('--no-session-persistence'))
  assert.equal(args[args.indexOf('--tools') + 1], '')
  assert.equal(args[args.indexOf('--model') + 1], 'opus')
  assert.ok(!claudeSideQuestionArgs('c-1').includes('--model'))
  assert.ok(!claudeSideQuestionArgs('c-1', 'bad value; x').includes('--model'))
})

test('takes a side answer from the result among the lines Claude Code prints', () => {
  assert.deepEqual(claudeSideAnswer(JSON.stringify({ type: 'result', is_error: false, result: '  It is in src/a.ts.\n' })), { ok: true, answer: 'It is in src/a.ts.' })
  for (const bad of [{ type: 'result', is_error: true, result: 'x' }, { type: 'result', result: ' ' }]) assert.deepEqual(claudeSideAnswer(JSON.stringify(bad)), { ok: false })
  for (const other of [JSON.stringify({ type: 'assistant', result: 'x' }), 'not json', 'null']) assert.equal(claudeSideAnswer(other), null)
})

test('starts Claude Code in its stream mode, with the session’s options', () => {
  assert.deepEqual(claudeStreamArgs({ settingsFile: '/data/hooks.json', resume: 's-1', options: { model: 'opus', permission: 'acceptEdits' } }), [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio',
    '--settings',
    '/data/hooks.json',
    '--resume',
    's-1',
    '--model',
    'opus',
    '--permission-mode',
    'acceptEdits',
  ])
  assert.ok(claudeStreamArgs({ promptSuggestions: true }).includes('--prompt-suggestions'))
  assert.ok(!claudeStreamArgs({}).includes('--prompt-suggestions'))
  assert.equal(claudeOffersSuggestions('2.1.337 (Claude Code)'), true)
  assert.equal(claudeOffersSuggestions('2.1.100 (Claude Code)'), false)
  assert.equal(claudeOffersSuggestions(null), false)
  const fresh = claudeStreamArgs({ sessionId: 'new-id' })
  assert.deepEqual(fresh.slice(-2), ['--session-id', 'new-id'])
  // Values are not quoted: there is no shell in between.
  assert.ok(claudeStreamArgs({ options: { model: 'claude-opus-5-5' } }).includes('claude-opus-5-5'))
})

test('only Claude Code itself is asked its version, never a command of the user’s own', () => {
  assert.equal(isClaudeProgram(''), true)
  assert.equal(isClaudeProgram('claude'), true)
  assert.equal(isClaudeProgram('claude --model opus'), true)
  assert.equal(isClaudeProgram('"C:\\Program Files\\Claude\\claude.exe"'), true)
  assert.equal(isClaudeProgram('/home/me/.local/bin/claude'), true)
  assert.equal(isClaudeProgram('C:\\npm\\claude.cmd'), true)
  assert.equal(isClaudeProgram("node '/tmp/stand-in.mjs'"), false)
  assert.equal(isClaudeProgram('my-claude-wrapper'), false)
  assert.equal(isClaudeProgram('npx claude'), false)
})

test('asks a Claude Code that can to write what it thinks, and none that cannot or is not known', () => {
  const args = claudeStreamArgs({ sessionId: 'id', showThinking: true })
  assert.deepEqual(args.slice(args.indexOf('--thinking-display'), args.indexOf('--thinking-display') + 2), ['--thinking-display', 'summarized'])
  assert.equal(claudeStreamArgs({ sessionId: 'id' }).includes('--thinking-display'), false)
  assert.equal(claudeShowsThinking('2.1.333 (Claude Code)'), true)
  assert.equal(claudeShowsThinking('2.1.94 (Claude Code)'), true)
  assert.equal(claudeShowsThinking('2.2.0'), true)
  assert.equal(claudeShowsThinking('3.0.1'), true)
  assert.equal(claudeShowsThinking('2.1.93 (Claude Code)'), false)
  assert.equal(claudeShowsThinking('2.0.99'), false)
  assert.equal(claudeShowsThinking('1.9.200'), false)
  assert.equal(claudeShowsThinking(''), false)
  assert.equal(claudeShowsThinking(null), false)
})

test('sends a message with its images first', () => {
  const line = JSON.parse(claudeUserMessageLine('What is this?', ['data:image/png;base64,iVBORw0KGgo=', 'data:text/plain;base64,aGk=']))
  assert.deepEqual(line, {
    type: 'user',
    message: {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
        { type: 'text', text: 'What is this?' },
      ],
    },
    parent_tool_use_id: null,
    session_id: '',
  })
})

test('tells that the tools of a turn are done, a subagent’s aside', () => {
  const line = (more: object) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }, ...more })
  assert.deepEqual(parseClaudeStreamLine(line({ parent_tool_use_id: null })), [{ kind: 'tools-done' }])
  assert.deepEqual(parseClaudeStreamLine(line({ parent_tool_use_id: 'agent' })), [])
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'user', message: { role: 'user', content: 'words' } })), [])
})

test('sends an interrupt', () => {
  assert.deepEqual(JSON.parse(claudeInterruptLine('int-1')), { type: 'control_request', request_id: 'int-1', request: { subtype: 'interrupt' } })
})

test('follows the reply being written, and hands it over to the conversation file', () => {
  const events = [MESSAGE_START, TEXT_DELTA, '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"here"}},"session_id":"s-1"}']
  const reply = events.flatMap(parseClaudeStreamLine).reduce(reduceStreamingReply, NO_STREAMING_REPLY)
  assert.deepEqual(reply, { messageId: 'msg_1', blocks: [{ index: 0, text: 'still here' }] })
  assert.deepEqual(streamingReplyText(reply, []), ['still here'])
  // The file's line for the same reply (its text complete) takes over.
  const recorded = parseClaudeTranscriptLine(
    '{"type":"assistant","uuid":"u-9","message":{"id":"msg_1","role":"assistant","content":[{"type":"text","text":"still here"}]}}',
  )
  assert.deepEqual(recorded, [{ kind: 'text', id: 'u-9:0', text: 'still here', messageId: 'msg_1' }])
  assert.deepEqual(streamingReplyText(reply, recorded as ChatItem[]), [])
  // Another reply's text does not.
  const other = parseClaudeTranscriptLine('{"type":"assistant","uuid":"u-8","message":{"id":"msg_0","role":"assistant","content":[{"type":"text","text":"still here"}]}}')
  assert.deepEqual(streamingReplyText(reply, other as ChatItem[]), ['still here'])
})

test('puts a reply cut short back where it was', () => {
  const began = reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'message-start', messageId: 'msg_1', at: 200 })
  const reply = reduceStreamingReply(began, { kind: 'text-delta', index: 0, text: 'Half a' })
  const event = { kind: 'reply-cut', threadId: 't-1', turnId: 'u-1' } as const
  assert.equal(cutReply(began, event), null)
  const cut = cutReply(reply, event)!
  assert.deepEqual(cut, { threadId: 't-1', turnId: 'u-1', at: 200, item: { kind: 'text', id: 'cut:msg_1', text: 'Half a', messageId: 'msg_1' } })
  assert.deepEqual(streamingReplyText(reduceStreamingReply(reply, event), []), [])
  const asked: ChatItem = { kind: 'user', id: 'a', text: 'Count', images: [], at: 100 }
  const more: ChatItem = { kind: 'user', id: 'b', text: 'Stop there', images: [], at: 300 }
  const stopped: ChatItem = { kind: 'notice', id: 'u-1', text: 'Interrupted' }
  // Before the message that cut it, before the word that the turn was stopped, or last.
  assert.deepEqual(withCutReplies([asked, more], [cut]), [asked, cut.item, more])
  assert.deepEqual(withCutReplies([asked, stopped, more], [cut]), [asked, cut.item, stopped, more])
  assert.deepEqual(withCutReplies([asked], [cut]), [asked, cut.item])
  // Never above the message its turn began with, whose time can be the same, or later by the other clock.
  assert.deepEqual(withCutReplies([{ ...asked, at: 200 }, more], [cut]), [{ ...asked, at: 200 }, cut.item, more])
  const own: ChatItem = { ...asked, at: 203, codexTurnId: 'u-1' }
  assert.deepEqual(withCutReplies([own, more], [cut]), [own, cut.item, more])
  assert.deepEqual(withCutReplies([own, stopped, more], [cut]), [own, cut.item, stopped, more])
  assert.deepEqual(withCutReplies([own, { ...more, at: 200 }], [cut]), [own, cut.item, { ...more, at: 200 }])
  // Its place is before what is loaded, or the file has it after all: nothing is added.
  const items = [more]
  assert.equal(withCutReplies(items, [cut]), items)
  const recorded: ChatItem[] = [asked, { kind: 'text', id: 'x', text: 'Half a reply', messageId: 'msg_1' }, more]
  assert.equal(withCutReplies(recorded, [cut]), recorded)
  const unnamed: ChatItem[] = [asked, { kind: 'text', id: 'x', text: 'Half a reply' }, more]
  assert.equal(withCutReplies(unnamed, [cut]), unnamed)
  // The same words in another turn are another reply.
  const before: ChatItem = { kind: 'text', id: 'y', text: 'Half a reply' }
  assert.deepEqual(withCutReplies([before, asked, more], [cut]), [before, asked, cut.item, more])
  // With no time to place it by, it is not kept.
  assert.equal(cutReply({ ...reply, at: undefined }, event), null)
})

test('the end of a turn keeps what was written until the file has it, unless it was stopped', () => {
  const reply = [MESSAGE_START, TEXT_DELTA].flatMap(parseClaudeStreamLine).reduce(reduceStreamingReply, NO_STREAMING_REPLY)
  const ended = reduceStreamingReply(reply, one(RESULT_OK))
  assert.equal(ended.ended, true)
  assert.deepEqual(streamingReplyText(ended, []), streamingReplyText(reply, []))
  assert.deepEqual(reduceStreamingReply(reply, one(RESULT_INTERRUPTED)), NO_STREAMING_REPLY)
  assert.deepEqual(reduceStreamingReply(reply, one(RESULT_FAILED)), NO_STREAMING_REPLY)
})

test('a new reply starts afresh, and the end of the turn clears what was streamed', () => {
  let reply = [MESSAGE_START, TEXT_DELTA].flatMap(parseClaudeStreamLine).reduce(reduceStreamingReply, NO_STREAMING_REPLY)
  reply = reduceStreamingReply(reply, { kind: 'message-start', messageId: 'msg_2' })
  assert.deepEqual(reply, { messageId: 'msg_2', blocks: [] })
  reply = reduceStreamingReply(reply, { kind: 'text-delta', index: 2, text: 'b' })
  reply = reduceStreamingReply(reply, { kind: 'text-delta', index: 0, text: 'a' })
  assert.deepEqual(reply.blocks.map((b) => b.text), ['a', 'b'])
  assert.deepEqual(reduceStreamingReply(reply, one(RESULT_INTERRUPTED)), NO_STREAMING_REPLY)
})

test('the agent rests until it goes on, writes again or ends its turn', () => {
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 4000, error: 'unknown' })), [{ kind: 'retrying', attempt: 2, max: 10 }])
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'system', subtype: 'api_retry', attempt: 1 })), [{ kind: 'retrying', attempt: 1 }])
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'system', subtype: 'api_retry' })), [])
  const retrying = reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'retrying', attempt: 2, max: 10 })
  assert.deepEqual(retrying, { blocks: [], retrying: { attempt: 2, max: 10 } })
  assert.deepEqual(reduceStreamingReply(retrying, { kind: 'text-delta', index: 0, text: 'Hi' }), { blocks: [{ index: 0, text: 'Hi' }] })
  assert.deepEqual(reduceStreamingReply(retrying, { kind: 'message-start' }), { blocks: [] })
  assert.deepEqual(reduceStreamingReply(retrying, { kind: 'retried' }), NO_STREAMING_REPLY)
  assert.deepEqual(reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'retried' }), NO_STREAMING_REPLY)
  assert.deepEqual(reduceStreamingReply(retrying, { kind: 'turn-end', isError: true, interrupted: false, subtype: 'error' } as never), NO_STREAMING_REPLY)
  const resting = reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'resting', on: true, durationMs: 600000 })
  assert.deepEqual(resting, { blocks: [], resting: { durationMs: 600000 } })
  assert.deepEqual(reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'resting', on: true }), { blocks: [], resting: {} })
  assert.equal(reduceStreamingReply(resting, { kind: 'resting', on: false }), NO_STREAMING_REPLY)
  assert.equal(reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'resting', on: false }), NO_STREAMING_REPLY)
  assert.equal(reduceStreamingReply(resting, { kind: 'message-start', messageId: 'msg_3' }).resting, undefined)
  assert.equal(reduceStreamingReply(resting, one(RESULT_INTERRUPTED)), NO_STREAMING_REPLY)
  // Text written before it rested stays.
  const written = reduceStreamingReply(reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'text-delta', index: 0, text: 'a' }), { kind: 'resting', on: true })
  assert.deepEqual(reduceStreamingReply(written, { kind: 'resting', on: false }), { blocks: [{ index: 0, text: 'a' }] })
})

test('that requests were allowed for full access stays past the turn, till the next turn starts', () => {
  let reply = reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'message-start', messageId: 'm' })
  reply = reduceStreamingReply(reply, { kind: 'codex-allowed', on: true })
  reply = reduceStreamingReply(reply, { kind: 'message-start', messageId: 'n' })
  reply = reduceStreamingReply(reply, { kind: 'text-delta', index: 0, text: 'done' })
  assert.deepEqual(reply, { messageId: 'n', blocks: [{ index: 0, text: 'done' }], allowed: true })
  reply = reduceStreamingReply(reply, { kind: 'turn-end', isError: false, interrupted: false, subtype: 'completed' })
  const written = { messageId: 'n', blocks: [{ index: 0, text: 'done' }], ended: true as const }
  assert.deepEqual(reply, { ...written, allowed: true })
  assert.equal(reduceStreamingReply(reply, { kind: 'codex-allowed', on: true }), reply)
  assert.deepEqual(reduceStreamingReply(reply, { kind: 'codex-allowed', on: false }), written)
  assert.equal(reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'codex-allowed', on: false }), NO_STREAMING_REPLY)
})

test('a streamed reply does not grow without bound', () => {
  let reply = reduceStreamingReply(NO_STREAMING_REPLY, { kind: 'message-start', messageId: 'm' })
  const chunk = 'x'.repeat(STREAMING_REPLY_LIMIT / 2 + 1)
  for (let i = 0; i < 3; i++) reply = reduceStreamingReply(reply, { kind: 'text-delta', index: 0, text: chunk })
  assert.equal(reply.blocks[0]!.text.length, STREAMING_REPLY_LIMIT)
})

const PLAN =
  '{"type":"control_request","request_id":"r-plan","request":{"subtype":"can_use_tool","tool_name":"ExitPlanMode","display_name":"ExitPlanMode","input":{"plan":"# Plan\\n1. Write hello.txt"},"tool_use_id":"toolu_p"}}'

test('reads the agent’s plan, and answers it', () => {
  const plan = one(PLAN)
  assert.equal(plan.kind, 'plan')
  if (plan.kind !== 'plan') return
  assert.equal(plan.plan, '# Plan\n1. Write hello.txt')
  assert.deepEqual(claudeStreamStatusEvent(plan), { name: 'Notification', notificationType: 'elicitation_dialog' })
  assert.deepEqual(JSON.parse(claudePlanAnswerLine(plan, { approve: true, mode: 'acceptEdits' })).response.response, {
    behavior: 'allow',
    updatedInput: plan.input,
    updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
  })
  assert.deepEqual(JSON.parse(claudePlanAnswerLine(plan, { approve: true })).response.response, { behavior: 'allow', updatedInput: plan.input })
  assert.deepEqual(JSON.parse(claudePlanAnswerLine(plan, { approve: false, feedback: ' Use a.txt ' })).response.response, { behavior: 'deny', message: 'Use a.txt' })
})

test('its answer to a hello sent again names what it still waits for, which is read as asked', () => {
  const open = { type: 'control_request', request_id: 'r-open', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'a' }, tool_use_id: 'toolu_open' } }
  const answer = (pending: unknown, subtype = 'success') =>
    parseClaudeStreamLine(JSON.stringify({ type: 'control_response', response: { subtype, request_id: 'hello-2', response: { commands: [] }, pending_permission_requests: pending, pending_user_dialog_requests: [] } }))
  const events = answer([open, { type: 'control_request' }, 'not one'])
  assert.deepEqual(events.map((e) => e.kind), ['control-response', 'commands', 'permission'])
  assert.deepEqual(events[2], { kind: 'permission', requestId: 'r-open', toolName: 'Write', toolUseId: 'toolu_open', input: { file_path: 'a.txt', content: 'a' }, suggestions: [], plain: { plainYes: true } })
  // An older Claude Code answers a second hello with an error, and may name them there.
  assert.deepEqual(answer([open], 'error').map((e) => e.kind), ['control-response', 'permission'])
  // None open, or a Claude Code that says nothing of them.
  assert.deepEqual(answer([]).map((e) => e.kind), ['control-response', 'commands'])
  assert.deepEqual(answer(undefined).map((e) => e.kind), ['control-response', 'commands'])
})

test('a request says which subagent asks, when one does', () => {
  assert.equal((one(CAN_USE_BASH) as { agentId?: string }).agentId, undefined)
  const asked = JSON.parse(CAN_USE_BASH)
  asked.request.agent_id = 'a1b2'
  assert.equal((one(JSON.stringify(asked)) as { agentId?: string }).agentId, 'a1b2')
})

test('a request Claude Code takes back is read', () => {
  assert.deepEqual(parseClaudeStreamLine('{"type":"control_cancel_request","request_id":"r-bash"}'), [{ kind: 'ask-withdrawn', requestId: 'r-bash' }])
  assert.deepEqual(parseClaudeStreamLine('{"type":"control_cancel_request"}'), [])
})

test('what the stream asks becomes the chat’s approval, and its answer goes back to the stream', () => {
  const ask = one(ASK)
  const plan = one(PLAN)
  const bash = one(CAN_USE_BASH)
  if (ask.kind !== 'question' || plan.kind !== 'plan' || bash.kind !== 'permission') throw new Error('kinds')
  const q = claudeStreamApproval('a1', 's_1', ask)!
  assert.equal(q.viaStream, true)
  assert.equal(q.answerInTerminal, false)
  assert.equal(q.questions?.[0]?.question, 'Which color?')
  assert.deepEqual(JSON.parse(claudeStreamAnswerLine(ask, q, { behavior: 'answer', selections: [{ indices: [1] }] })).response.response.updatedInput.answers, {
    'Which color?': 'Blue',
  })
  const p = claudeStreamApproval('a2', 's_1', plan)!
  assert.equal(p.plan, '# Plan\n1. Write hello.txt')
  assert.equal(JSON.parse(claudeStreamAnswerLine(plan, p, { behavior: 'plan', approve: false, feedback: 'No' })).response.response.behavior, 'deny')
  const b = claudeStreamApproval('a3', 's_1', bash)!
  assert.equal(b.toolName, 'Bash')
  assert.equal(b.canExplainDenial, true)
  assert.equal(q.canExplainDenial, undefined)
  assert.equal(p.canExplainDenial, undefined)
  const declined = claudeStreamAnswerLine(bash, b, { behavior: 'deny', reason: '  Show a diff first.  ' })
  assert.deepEqual(JSON.parse(declined).response.response, { behavior: 'deny', message: 'The user declined this in Oyakata and said: Show a diff first.' })
  assert.deepEqual(JSON.parse(claudeStreamAnswerLine(bash, b, { behavior: 'allow' })).response.response, { behavior: 'allow', updatedInput: bash.input })
  // No answer (the app went, the turn ended) declines, so the agent does not wait.
  // It says that nobody answered, never that the user declined: only the user's own No says so.
  for (const [asked, request] of [[ask, q], [plan, p], [bash, b]] as const) {
    const none = JSON.parse(claudeStreamAnswerLine(asked, request, null)).response.response
    assert.equal(none.behavior, 'deny')
    assert.match(none.message, /^Nobody answered this in Oyakata/)
    const no = JSON.parse(claudeStreamAnswerLine(asked, request, { behavior: 'deny' })).response.response
    assert.deepEqual(no, { behavior: 'deny', message: 'The user declined this in Oyakata.' })
  }
  // The hook's reply says nothing for these: the stream gets the answer.
  assert.equal(permissionReply(q, { behavior: 'answer', selections: [] }), '{}')
})

test('an answer that puts the session in another permission mode says which', () => {
  const plan = one(PLAN)
  const write = one(
    '{"type":"control_request","request_id":"r-w","request":{"subtype":"can_use_tool","tool_name":"Write","input":{"file_path":"a.txt","content":"hi"},"permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Write"}],"behavior":"allow","destination":"session"},{"type":"setMode","mode":"acceptEdits","destination":"session"}],"tool_use_id":"toolu_w"}}',
  )
  const ask = one(ASK)
  if (plan.kind !== 'plan' || write.kind !== 'permission' || ask.kind !== 'question') throw new Error('kinds')
  const p = claudeStreamApproval('m1', 's_1', plan)!
  const w = claudeStreamApproval('m2', 's_1', write)!
  const q = claudeStreamApproval('m3', 's_1', ask)!
  const auto = w.suggestions.findIndex((s) => s.update.type === 'setMode')
  const rule = w.suggestions.findIndex((s) => s.update.type === 'addRules')
  assert.ok(auto >= 0 && rule >= 0)
  // "Yes, and auto-accept edits", and a plan approved in a mode (Claude Code's `default` is Manual).
  assert.equal(claudeStreamAnswerMode(write, w, { behavior: 'allow', suggestion: auto }), 'acceptEdits')
  assert.equal(claudeStreamAnswerMode(plan, p, { behavior: 'plan', approve: true, mode: 'acceptEdits' }), 'acceptEdits')
  assert.equal(claudeStreamAnswerMode(plan, p, { behavior: 'plan', approve: true, mode: 'default' }), 'manual')
  // The mode it ran in before planning, only where the card offered it.
  for (const mode of ['auto', 'bypassPermissions'] as const) {
    const answer = { behavior: 'plan', approve: true, mode } as const
    const sent = (request: typeof p): string => JSON.parse(claudeStreamAnswerLine(plan, request, answer)).response.response.updatedPermissions[0].mode
    assert.deepEqual([sent({ ...p, planMode: mode }), claudeStreamAnswerMode(plan, { ...p, planMode: mode }, answer)], [mode, mode])
    assert.deepEqual([sent(p), claudeStreamAnswerMode(plan, p, answer)], ['default', 'manual'])
  }
  // Answers that leave the mode as it is.
  assert.equal(claudeStreamAnswerMode(write, w, { behavior: 'allow' }), undefined)
  assert.equal(claudeStreamAnswerMode(write, w, { behavior: 'allow', suggestion: rule }), undefined)
  assert.equal(claudeStreamAnswerMode(write, w, { behavior: 'deny' }), undefined)
  assert.equal(claudeStreamAnswerMode(write, w, null), undefined)
  assert.equal(claudeStreamAnswerMode(plan, p, { behavior: 'plan', approve: true }), undefined)
  assert.equal(claudeStreamAnswerMode(plan, p, { behavior: 'plan', approve: false, feedback: 'No' }), undefined)
  assert.equal(claudeStreamAnswerMode(ask, q, { behavior: 'answer', selections: [{ indices: [0] }] }), undefined)
  // A mode the answer line would not send is not told either.
  assert.equal(claudeStreamAnswerMode(plan, p, { behavior: 'plan', approve: true, mode: 'accept edits' }), undefined)
})

test('a new model or permission mode goes to a running stream; an effort or fast mode needs a new start', () => {
  assert.deepEqual(claudeStreamLiveChange({ model: 'haiku' }, { model: 'sonnet' }), { model: 'sonnet' })
  assert.deepEqual(claudeStreamLiveChange({ model: 'haiku' }, {}), { model: null })
  assert.deepEqual(claudeStreamLiveChange({}, { permission: 'acceptEdits' }), { permission: 'acceptEdits' })
  assert.deepEqual(claudeStreamLiveChange({ permission: 'plan' }, undefined), { permission: 'default' })
  assert.equal(claudeStreamLiveChange({ model: 'haiku' }, { model: 'haiku', effort: 'high' }), null)
  assert.equal(claudeStreamLiveChange({}, { fast: true }), null)
  let n = 0
  const lines = claudeStreamLiveChangeLines({ model: null, permission: 'acceptEdits' }, () => `c${++n}`).map((l) => JSON.parse(l))
  assert.deepEqual(lines, [
    { type: 'control_request', request_id: 'c1', request: { subtype: 'set_model' } },
    { type: 'control_request', request_id: 'c2', request: { subtype: 'set_permission_mode', mode: 'acceptEdits' } },
  ])
  assert.deepEqual(claudeStreamLiveChangeLines({ permission: 'bad mode!' }, () => 'x'), [])
})

test('a chat-only conversation continues in a terminal as a copy, and a terminal one in a chat', () => {
  const conv = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const chat: Session = { id: 's_chat', vendor: 'claude', cwd: '/w', title: 'Work', createdAt: 0, chatOnly: true, view: 'chat', vendorSessionId: conv, launch: { model: 'opus' } }
  const state: AppState = { version: 2, sessions: [chat], workbenches: [{ id: 'w', name: 'W', layout: pane('s_chat') }], activeWorkbenchId: 'w' }
  const moved = continueInTerminal(state, 's_chat', 's_term')!
  assert.deepEqual(
    { ...moved.session, createdAt: 0 },
    { id: 's_term', vendor: 'claude', cwd: '/w', title: 'Work', createdAt: 0, forkOf: conv, launch: { model: 'opus' } },
  )
  // A tab beside it, shown; the chat stays.
  const layout = moved.state.workbenches[0]!.layout
  assert.equal(layout.kind === 'pane' && layout.sessionId, 's_term')
  assert.deepEqual(layout.kind === 'pane' && layout.tabs, ['s_chat', 's_term'])
  assert.equal(moved.state.sessions.find((s) => s.id === 's_chat')?.chatOnly, true)
  // It starts from a copy of the conversation, until its own is known.
  assert.equal(planLaunch(moved.session, 'x').command, `claude --resume ${conv} --fork-session --model 'opus'`)
  assert.equal(planLaunch({ ...moved.session, vendorSessionId: 'aaaaaaaa-375c-4363-ab0a-9f192e0a26f5' }, 'x').command, "claude --resume aaaaaaaa-375c-4363-ab0a-9f192e0a26f5 --model 'opus'")
  // Nothing to copy yet, or not a chat-only session: nothing happens.
  assert.equal(continueInTerminal({ ...state, sessions: [{ ...chat, vendorSessionId: undefined }] }, 's_chat'), null)
  assert.equal(continueInTerminal({ ...state, sessions: [{ ...chat, chatOnly: undefined }] }, 's_chat'), null)

  const term: Session = { id: 's_t', vendor: 'claude', cwd: '/w', title: 'T', createdAt: 0, vendorSessionId: conv }
  const asChat = continueInChat({ ...state, sessions: [term] }, 's_t').sessions[0]!
  assert.equal(asChat.chatOnly, true)
  assert.equal(asChat.view, 'chat')
  assert.equal(continueInChat({ ...state, sessions: [{ ...term, vendor: 'codex' }] }, 's_t').sessions[0]!.chatOnly, true)
  assert.equal(continueInChat({ ...state, sessions: [{ ...term, vendor: 'grok' }] }, 's_t').sessions[0]!.chatOnly, undefined)

  // Codex: the copy is made with \`codex fork\`, and its own conversation is looked for as a new one's.
  const codexChat: Session = { ...chat, vendor: 'codex', launch: undefined }
  const codexMoved = continueInTerminal({ ...state, sessions: [codexChat] }, 's_chat', 's_ct')!
  assert.deepEqual(planLaunch(codexMoved.session, 'x'), { command: `codex fork ${conv}`, resumed: false })
})

test('a Codex chat forks into a named chat in the same folder and resumes by its new ID', () => {
  const source = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const own = 'aaaaaaaa-375c-4363-ab0a-9f192e0a26f5'
  const chat: Session = {
    id: 's_chat', vendor: 'codex', cwd: '/work/feature', title: 'Work', createdAt: 0,
    chatOnly: true, view: 'chat', vendorSessionId: source,
    worktree: { root: '/work', path: '/work/feature', branch: 'feature' },
    launch: { permission: 'read-only' }, chosenPermission: 'read-only',
  }
  const state: AppState = { version: 2, sessions: [chat], workbenches: [{ id: 'w', name: 'W', layout: pane(chat.id) }], activeWorkbenchId: 'w' }
  const fork = forkCodexChat(state, chat.id, 'Work (fork)', 's_fork')!
  assert.equal(fork.state.sessions[0], chat)
  assert.deepEqual(fork.session, {
    id: 's_fork', vendor: 'codex', title: 'Work (fork)', createdAt: fork.session.createdAt, cwd: chat.cwd,
    chatOnly: true, view: 'chat', forkOf: source, worktree: chat.worktree, titleTracksCodex: true,
    launch: chat.launch, chosenPermission: chat.chosenPermission,
  })
  const layout = fork.state.workbenches[0]!.layout
  assert.equal(layout.kind === 'pane' && layout.sessionId, 's_fork')
  assert.equal(parseState(fork.state)?.sessions[1]?.forkOf, source)
  const opened = setVendorSessionId(fork.state, 's_fork', own)
  assert.equal(opened.sessions[1]?.forkOf, undefined)
  assert.deepEqual(parseState(opened)?.sessions.map((s) => s.vendorSessionId), [source, own])
  const beforeTurn = 'bbbbbbbb-375c-4363-ab0a-9f192e0a26f5'
  const rewind = forkCodexChat(state, chat.id, 'Work (fork)', 's_rewind', beforeTurn)!
  const awaitingStart = parseState(rewind.state)!
  assert.equal(awaitingStart.sessions[1]?.forkOf, source)
  assert.equal(awaitingStart.sessions[1]?.forkAt, beforeTurn)
  assert.equal(setVendorSessionId(awaitingStart, 's_rewind', own).sessions[1]?.forkAt, undefined)
  assert.equal(forkCodexChat(state, chat.id, 'Work (fork)', 's_rewind', 'invalid'), null)
  assert.equal(forkCodexChat({ ...state, sessions: [{ ...chat, vendorSessionId: undefined }] }, chat.id, 'Work (fork)'), null)
})

test('a Claude chat forks up to before a message into a new chat, the original kept', () => {
  const source = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const after = 'bbbbbbbb-375c-4363-ab0a-9f192e0a26f5'
  const chat: Session = { id: 's_chat', vendor: 'claude', cwd: '/work', title: 'Work', createdAt: 0, chatOnly: true, view: 'chat', vendorSessionId: source }
  const state: AppState = { version: 2, sessions: [chat], workbenches: [{ id: 'w', name: 'W', layout: pane(chat.id) }], activeWorkbenchId: 'w' }
  const fork = forkClaudeChat(state, chat.id, 'Work (fork)', 's_fork', after)!
  assert.equal(fork.state.sessions[0], chat)
  assert.equal(fork.session.forkOf, source)
  assert.equal(fork.session.forkAt, after)
  assert.equal(fork.session.chatOnly, true)
  // It starts as a copy of the conversation up to there (see claudeStreamPlan).
  const plan = claudeStreamPlan(fork.session, 'cccccccc-375c-4363-ab0a-9f192e0a26f5')
  assert.deepEqual(plan.start.forkSession, { at: after })
  assert.equal(plan.start.resume, source)
  // Not from another vendor's chat, an invalid point, or a chat with no conversation yet.
  assert.equal(forkClaudeChat(state, chat.id, 'x', 's_x', 'invalid'), null)
  assert.equal(forkClaudeChat({ ...state, sessions: [{ ...chat, vendorSessionId: undefined }] }, chat.id, 'x'), null)
  assert.equal(forkClaudeChat({ ...state, sessions: [{ ...chat, vendor: 'codex' }] }, chat.id, 'x'), null)
})

test('a Claude session started as a chat with no terminal runs in the stream mode, and starts with its conversation', () => {
  const base = { id: 's', vendor: 'claude' as const, cwd: '/w', title: 'T', createdAt: 0 }
  assert.equal(usesClaudeStream({ ...base, chatOnly: true }), true)
  // A chat view over a terminal still runs the terminal.
  assert.equal(usesClaudeStream({ ...base, view: 'chat' } as Session), false)
  assert.equal(usesClaudeStream(base), false)
  assert.equal(usesClaudeStream({ ...base, vendor: 'codex', chatOnly: true }), false)
  // Kept through a save and load, for Claude only.
  const saved = (s: object) => parseState({ version: 2, sessions: [s], workbenches: [{ id: 'w', name: 'W', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'w' })!.sessions[0]!
  assert.equal(saved({ ...base, chatOnly: true }).chatOnly, true)
  assert.equal(saved({ ...base, chatOnly: 'yes' }).chatOnly, undefined)
  assert.equal(saved({ ...base, vendor: 'codex', chatOnly: true }).chatOnly, true)
  assert.equal(saved({ ...base, vendor: 'shell', chatOnly: true }).chatOnly, undefined)
  const id = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  assert.deepEqual(claudeStreamPlan({ ...base, view: 'chat', vendorSessionId: id }, 'x'), { start: { resume: id }, resumed: true })
  const fresh = claudeStreamPlan({ ...base, view: 'chat', launch: { model: 'opus' } }, id)
  assert.deepEqual(fresh, { start: { sessionId: id, options: { model: 'opus' } }, resumed: false, assignedId: id })
})

test('a chat taken back to before one of its messages goes on in a copy of its conversation up to there', () => {
  const base = { id: 's', vendor: 'claude' as const, cwd: '/w', title: 'T', createdAt: 1, chatOnly: true as const }
  const old = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const at = 'd0185785-b3a2-4046-89b3-fb6c38a5ea14'
  const next = '378d9e98-d164-4442-a2e9-34325f2d0676'
  const state = { ...createInitialState(), sessions: [{ ...base, vendorSessionId: old }] }
  const back = rewindConversation(state, 's', at).sessions[0]!
  assert.equal(back.vendorSessionId, undefined)
  assert.equal(back.forkOf, old)
  assert.equal(back.forkAt, at)
  const plan = claudeStreamPlan(back, next)
  assert.deepEqual(plan, { start: { resume: old, forkSession: { at }, sessionId: next }, resumed: false, assignedId: next })
  const args = claudeStreamArgs(plan.start)
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 7), ['--resume', old, '--resume-session-at', at, '--fork-session', '--session-id', next])
  // Kept through a save and load until it has started.
  const saved = parseState(JSON.parse(JSON.stringify({ ...state, sessions: [back] })))!.sessions[0]!
  assert.equal(saved.forkAt, at)
  // Before its first message: a new conversation.
  const first = rewindConversation(state, 's', null).sessions[0]!
  assert.equal(first.vendorSessionId, undefined)
  assert.equal(first.forkOf, undefined)
  assert.deepEqual(claudeStreamPlan(first, next), { start: { sessionId: next }, resumed: false, assignedId: next })
  // Only a chat-only Claude Code session with a conversation, and a record that can be one.
  assert.equal(rewindConversation({ ...state, sessions: [{ ...base, vendorSessionId: old, chatOnly: undefined }] }, 's', at).sessions[0]!.vendorSessionId, old)
  const noConversation = { ...state, sessions: [{ ...base }] }
  assert.equal(rewindConversation(noConversation, 's', at), noConversation)
  assert.equal(rewindConversation(state, 's', 'not an id'), state)
})

test('a compaction says what is left of the context, until a reply counts it all', () => {
  const [left] = parseClaudeStreamLine('{"type":"system","subtype":"compact_boundary","compact_metadata":{"trigger":"manual","pre_tokens":41408,"post_tokens":9033}}')
  assert.deepEqual(left, { kind: 'context', usedTokens: 9033, compacted: true })
  const after = claudeStreamStatusLine({ model: 'claude-haiku-5-5', usedTokens: 41000, contextWindow: 1000000 }, left!)
  assert.deepEqual(after.payload?.context_window, { context_window_size: 1000000, auto_compact_window: 1000000, current_usage: { input_tokens: 9033 }, compacted: true })
  const replied = claudeStreamStatusLine(after.status, { kind: 'context', usedTokens: 30000 })
  assert.deepEqual(replied.payload?.context_window, { context_window_size: 1000000, auto_compact_window: 1000000, current_usage: { input_tokens: 30000 } })
})

test('a resume Claude Code could not check is run again, a few times, and nothing else is', () => {
  const error = 'Error: could not verify worktree C:\work\.claude\worktrees\api for this resume, so the resume was aborted rather than continuing without isolation. This is usually transient — the worktree binding is kept; re-run the command to retry.'
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((tries) => claudeResumeAgainMs(error, tries)), [5_000, 15_000, 45_000, 120_000, 300_000, null])
  assert.equal(claudeResumeAgainMs('Error: No conversation found with session ID: 0', 0), null)
  assert.equal(claudeResumeAgainMs(undefined, 0), null)
})

test('claudeStreamArgs adds the app\'s MCP servers file beside the user\'s own, never in place of them', () => {
  const args = claudeStreamArgs({ mcpConfigFile: '/data/mcp.json' })
  assert.equal(args[args.indexOf('--mcp-config') + 1], '/data/mcp.json')
  assert.ok(!args.includes('--strict-mcp-config'))
  assert.ok(!claudeStreamArgs({}).includes('--mcp-config'))
})

test('the skills and commands are heard again when they change', () => {
  assert.deepEqual(JSON.parse(claudeReloadSkillsLine('k1')).request, { subtype: 'reload_skills' })
  assert.deepEqual(parseClaudeStreamLine(JSON.stringify({ type: 'system', subtype: 'commands_changed', commands: [
    { name: 'check-links', description: 'Finds dead links (project)', argumentHint: '', source: 'project', descriptionEnding: ' (project)' },
  ] })), [{ kind: 'commands', commands: [{ name: 'check-links', description: 'Finds dead links', kind: 'skill' }] }])
})

test('a folder is added through the stream, and the folders it has are read first', () => {
  assert.deepEqual(JSON.parse(claudeGetSettingsLine('f1')).request, { subtype: 'get_settings' })
  assert.deepEqual(JSON.parse(claudeAddDirectoriesLine('f2', ['/a', '/b'])).request,
    { subtype: 'apply_flag_settings', settings: { permissions: { additionalDirectories: ['/a', '/b'] } } })
  const read = (sources: unknown) => {
    const answer = parseClaudeStreamLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'f1', response: { sources } } }))[0]
    return answer?.kind === 'control-response' ? answer.flagDirectories : null
  }
  assert.deepEqual(read([{ source: 'userSettings', settings: { permissions: { additionalDirectories: ['/user'] } } }, { source: 'flagSettings', settings: { permissions: { additionalDirectories: ['/a', 7] } } }]), ['/a'])
  assert.deepEqual(read([]), [])
  // An answer that lists no sources says nothing of the folders.
  assert.equal(read(undefined), undefined)
})

test('each settings file it leaves out is told once, and none once they are right', () => {
  const read = (response: unknown) => parseClaudeStreamLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 's1', response } }))
    .find((event) => event.kind === 'settings-problems')
  const project = 'C:\\work\\.claude\\settings.json'
  assert.deepEqual(read({ sources: [], errors: [
    { file: project, path: 'hooks.PreToolUse', message: 'Hook event "PreToolUse" must be an array of matchers' },
    { file: project, path: 'hooks.PreToolUse', message: 'Expected array, but received string' },
    { file: '/home/me/.claude/settings.local.json', path: '', message: 'Invalid or malformed JSON' },
    { file: '/etc/claude-code/managed-settings.json', path: 'model', message: 'Expected string' },
    { file: '/work/.mcp.json', path: '', message: 'Invalid or malformed JSON' },
    { path: 'model', message: 'Expected string' },
  ] }), { kind: 'settings-problems', problems: [
    { file: project, path: 'hooks.PreToolUse', message: 'Hook event "PreToolUse" must be an array of matchers' },
    { file: '/home/me/.claude/settings.local.json', message: 'Invalid or malformed JSON' },
  ] })
  assert.deepEqual(read({ sources: [] }), { kind: 'settings-problems', problems: [] })
  // An answer to something else says nothing of them.
  assert.equal(read({ mcpServers: [] }), undefined)
})

test('MCP servers are asked about and changed through the stream, and its answer is read', () => {
  assert.deepEqual(JSON.parse(claudeMcpStatusLine('m1')), { type: 'control_request', request_id: 'm1', request: { subtype: 'mcp_status' } })
  assert.deepEqual(JSON.parse(claudeMcpReconnectLine('m2', 'docs')).request, { subtype: 'mcp_reconnect', serverName: 'docs' })
  assert.deepEqual(JSON.parse(claudeMcpToggleLine('m3', 'docs', false)).request, { subtype: 'mcp_toggle', serverName: 'docs', enabled: false })
  const events = parseClaudeStreamLine(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'm1', response: { mcpServers: [
    { name: 'docs', status: 'connected', scope: 'project' },
    { name: 'notes', status: 'needs-auth', error: 'sign in\nfirst' },
    { name: 'odd', status: 'something' },
    { name: 7 },
  ] } } }))
  const answer = events.find((e) => e.kind === 'control-response')
  assert.deepEqual(answer && answer.kind === 'control-response' ? answer.mcpServers : null, [
    { name: 'docs', state: 'connected', scope: 'project' },
    { name: 'notes', state: 'needs-auth', error: 'sign in first' },
    { name: 'odd', state: 'unknown' },
  ])
  assert.deepEqual(claudeMcpServers([{ name: 'a\nb', status: 'connected' }]), [])
})

test('a picture over the limit goes by its path only where the chat puts pictures in the message', () => {
  const big = CHAT_IMAGE_MAX_BYTES + 1
  assert.equal(pictureGoesByPath({ vendor: 'claude', chatOnly: true }, big), true)
  assert.equal(pictureGoesByPath({ vendor: 'grok', chatOnly: true }, big), true)
  assert.equal(pictureGoesByPath({ vendor: 'antigravity', chatOnly: true }, big), true)
  assert.equal(pictureGoesByPath({ vendor: 'claude', chatOnly: true }, CHAT_IMAGE_MAX_BYTES), false)
  // A terminal and Codex's app-server take every picture by its path and resize it themselves.
  assert.equal(pictureGoesByPath({ vendor: 'claude' }, big), false)
  assert.equal(pictureGoesByPath({ vendor: 'codex', chatOnly: true }, big), false)
})

test('an Antigravity chat forks into a named chat of its own, and a Grok Build chat does not', () => {
  const source = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const chat: Session = { id: 's_agy', vendor: 'antigravity', cwd: '/work', title: 'Work', createdAt: 0, chatOnly: true, view: 'chat', vendorSessionId: source }
  const state: AppState = { version: 2, sessions: [chat], workbenches: [{ id: 'w', name: 'W', layout: pane(chat.id) }], activeWorkbenchId: 'w' }
  const fork = forkCodexChat(state, chat.id, 'Work (fork)', 's_agy_fork')!
  assert.equal(fork.session.forkOf, source)
  assert.equal(fork.session.vendor, 'antigravity')
  assert.equal(parseState(fork.state)?.sessions[1]?.forkOf, source)
  const grok: AppState = { ...state, sessions: [{ ...chat, vendor: 'grok' }] }
  assert.equal(forkCodexChat(grok, chat.id, 'x', 's_g'), null)
})

test('a chat whose terminal can not copy goes on there only in the copy its agent made', () => {
  const conv = '11111111-1111-4111-8111-111111111111'
  const copy = '22222222-2222-4222-8222-222222222222'
  const chat = { id: 's_chat', vendor: 'antigravity' as const, cwd: '/w', title: 'Work', createdAt: 0, vendorSessionId: conv, chatOnly: true as const, view: 'chat' as const }
  const state: AppState = { ...createInitialState(), sessions: [chat] }
  assert.equal(continueInTerminal(state, 's_chat', 's_term'), null)
  const moved = continueInTerminal(state, 's_chat', 's_term', copy)!
  assert.equal(moved.session.vendorSessionId, copy)
  assert.equal(moved.session.forkOf, undefined)
  assert.equal(planLaunch(moved.session, 's_new').command, `agy --conversation ${copy}`)
})

test('a Grok chat goes on in a terminal from a copy of its conversation', () => {
  const conv = '11111111-1111-4111-8111-111111111111'
  const id = '33333333-3333-4333-8333-333333333333'
  const plan = planLaunch({ id: 's_term', vendor: 'grok', cwd: '/w', title: 'Work', createdAt: 0, forkOf: conv }, id)
  assert.equal(plan.command, `grok --resume ${conv} --fork-session --session-id ${id}`)
  assert.equal(plan.assignedId, id)
})

test('reads the model a set_model request now runs, which an older Claude Code reads an alias as', () => {
  assert.deepEqual(
    one('{"type":"control_response","response":{"subtype":"success","request_id":"options-1","response":{"model":"claude-opus-5-5"}}}'),
    { kind: 'control-response', requestId: 'options-1', ok: true, model: 'claude-opus-5-5' },
  )
  assert.deepEqual(one(INTERRUPT_OK), { kind: 'control-response', requestId: 'int-1', ok: true })
})

test('a task the turn waits for can be moved to the background by the tool call that started it', () => {
  const line = (extra: Record<string, unknown>) => parseClaudeStreamLine(JSON.stringify({
    type: 'system', subtype: 'task_started', task_id: 'b1', task_type: 'local_bash', description: 'Build', tool_use_id: 'toolu_1', ...extra,
  }))
  assert.deepEqual(line({ is_backgrounded: false }), [{ kind: 'task-foreground', id: 'b1', runId: undefined, toolUseId: 'toolu_1' }])
  // One a subagent started is the subagent's, and one already in the background is listed as before.
  assert.deepEqual(line({ is_backgrounded: false, parent_task_id: 'a1' }), [])
  assert.equal((line({ is_backgrounded: true })[0] as { kind: string }).kind, 'task-started')
  assert.deepEqual(line({ is_backgrounded: false, tool_use_id: 'no spaces allowed' }), [])
  assert.deepEqual(JSON.parse(claudeBackgroundTaskLine('bg-1', 'toolu_1')),
    { type: 'control_request', request_id: 'bg-1', request: { subtype: 'background_tasks', tool_use_id: 'toolu_1' } })
  const answer = (backgrounded: unknown) => parseClaudeStreamLine(JSON.stringify({ type: 'control_response',
    response: { subtype: 'success', request_id: 'bg-1', response: { backgrounded } } }))[0] as { backgrounded?: boolean }
  assert.equal(answer(true).backgrounded, true)
  assert.equal(answer(false).backgrounded, false)
  assert.equal(answer('yes').backgrounded, undefined)
  // Asked so, a stop ends the turn and leaves the tasks moved to the background running.
  assert.equal(JSON.parse(claudeInitializeLine('hello-4')).request.perTaskStopAffordance, true)
})

test('changes the display of thoughts as it runs, how much it thinks left alone, and only where the version is known to take it', () => {
  assert.deepEqual(JSON.parse(claudeThinkingDisplayLine('r1', true)), { type: 'control_request', request_id: 'r1', request: { subtype: 'set_max_thinking_tokens', thinking_display: 'summarized' } })
  assert.deepEqual(JSON.parse(claudeThinkingDisplayLine('r2', false)).request, { subtype: 'set_max_thinking_tokens', thinking_display: null })
  assert.deepEqual(['2.1.358 (Claude Code)', '2.1.299', '2.1.298', '2.1.94', '', null].map((v) => claudeTellsUpdates(v)), [true, true, false, false, false, false])
})
