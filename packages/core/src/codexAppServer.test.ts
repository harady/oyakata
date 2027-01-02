import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isCodexPlanCommand,
  planRequest,
  cleanCodexNextTurn,
  cleanCodexTurnOverrides,
  codexNextTurnStill,
  codexTurnOverrides,
  codexInitializeLines,
  codexMcpLetGoLine,
  codexServerAnswerLine,
  codexServerApproval,
  codexServerDeclineLine,
  codexServerStatusEvent,
  codexLimitReset,
  codexOwnSandbox,
  codexRequirementsRefuse,
  codexReviewTarget,
  codexSkillItems,
  codexRolloutInfo,
  codexStartsAsItRuns,
  codexThreadOptions,
  codexThreadPreset,
  codexThreadActive,
  codexThreadAtRest,
  codexTurnNamed,
  codexUserInput,
  withCodexSandbox,
  nextStatus,
  parseCodexServerLine,
  CODEX_OVERLONG_LINE,
  CodexEditPreviews,
  JsonLineSplitter,
  type ApprovalAnswer,
  type CodexServerEvent,
} from './index.ts'

test('a review has exactly one target, with a full commit ID or nonempty instructions', () => {
  const sha = 'ab'.repeat(20)
  assert.deepEqual(codexReviewTarget(null), { type: 'uncommittedChanges' })
  assert.deepEqual(codexReviewTarget('main'), { type: 'baseBranch', branch: 'main' })
  assert.deepEqual(codexReviewTarget({ type: 'commit', sha }), { type: 'commit', sha })
  assert.deepEqual(codexReviewTarget({ type: 'custom', instructions: '  Check the UI\nand tests ' }),
    { type: 'custom', instructions: 'Check the UI\nand tests' })
  for (const scope of ['--all', '', { type: 'commit', sha: 'HEAD' }, { type: 'commit', sha, instructions: 'extra' },
    { type: 'custom', instructions: '   ' }, { type: 'custom', instructions: 'a'.repeat(16_001) },
    { type: 'custom', instructions: 'extra', sha }]) assert.equal(codexReviewTarget(scope), null)
})

// Lines as codex-cli 0.172.0's app-server wrote them, cut down to the fields that matter, with IDs
// and paths shortened.
const RESPONSE = '{"id":2,"result":{"thread":{"id":"t-1","cwd":"/work/app"},"model":"gpt-5.5"}}'
const ERROR_RESPONSE = '{"id":3,"error":{"code":-32600,"message":"Unknown thread"}}'
const TURN_STARTED = '{"method":"turn/started","params":{"threadId":"t-1","turn":{"id":"u-1","items":[],"status":"inProgress"}},"emittedAtMs":1}'
const REVIEW_STARTED = '{"method":"item/started","params":{"threadId":"t-1","turnId":"rev-1","item":{"type":"enteredReviewMode","id":"ent-1","review":"uncommitted changes"}}}'
const DELTA = '{"method":"item/agentMessage/delta","params":{"threadId":"t-1","turnId":"u-1","itemId":"msg_1","delta":"do"}}'
const APPROVE_COMMAND =
  '{"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":"command","threadId":"t-1","turnId":"u-1","itemId":"exec-1","startedAtMs":1,"command":"pwsh.exe -Command \'echo hi > c.txt\'","cwd":"/work/app","reason":null}}'
const APPROVE_EDIT = '{"method":"item/fileChange/requestApproval","id":1,"params":{"threadId":"t-1","turnId":"u-1","itemId":"patch-1","startedAtMs":1,"reason":"Write the notes","grantRoot":null}}'
const QUESTION =
  '{"method":"item/tool/requestUserInput","id":"q-7","params":{"threadId":"t-1","turnId":"u-1","itemId":"ask-1","questions":[{"id":"color","header":"Color","question":"Which color?","isOther":true,"isSecret":false,"options":[{"label":"Red","description":"r"},{"label":"Blue","description":"b"}]},{"id":"pin","header":"","question":"Your PIN?","isOther":true,"isSecret":true,"options":null}],"isBlocking":true}}'
const TOOL_CALL = '{"method":"item/tool/call","id":9,"params":{"threadId":"t-1"}}'
const TOKENS =
  '{"method":"thread/tokenUsage/updated","params":{"threadId":"t-1","turnId":"u-1","tokenUsage":{"total":{"totalTokens":42125,"inputTokens":42051},"last":{"totalTokens":21116,"inputTokens":21087},"modelContextWindow":258400}}}'
const LIMITS = '{"method":"account/rateLimits/updated","params":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":35,"windowDurationMins":10080,"resetsAt":1796313623},"secondary":null}}}'
const TURN_DONE = '{"method":"turn/completed","params":{"threadId":"t-1","turn":{"id":"u-1","status":"completed","error":null}}}'
const TURN_FAILED = '{"method":"turn/completed","params":{"threadId":"t-1","turn":{"id":"u-2","status":"failed","error":{"message":"The model is not supported"}}}}'
const TURN_STOPPED = '{"method":"turn/completed","params":{"threadId":"t-1","turn":{"id":"u-3","status":"interrupted","error":null}}}'
test('an oversized JSON line is reported once and the following frame is kept', () => {
  const splitter = new JsonLineSplitter(CODEX_OVERLONG_LINE)
  const notification = '{"method":"turn/diff/updated","params":{"diff":"' + 'x'.repeat(4_000_000)
  assert.deepEqual(splitter.push(notification), [CODEX_OVERLONG_LINE])
  assert.deepEqual(splitter.push('tail'), [])
  assert.deepEqual(splitter.push('"}}\n{"id":2,"result":{}}\n'), ['{"id":2,"result":{}}'])
  assert.deepEqual(parseCodexServerLine(notification + '"}}'), [{ kind: 'line-too-large' }])
  assert.deepEqual(parseCodexServerLine(CODEX_OVERLONG_LINE), [{ kind: 'line-too-large' }])
})

const NOISE = '{"method":"mcpServer/startupStatus/updated","params":{"threadId":"t-1","name":"x","status":"ready"}}'

const one = (line: string): CodexServerEvent => {
  const events = parseCodexServerLine(line)
  assert.equal(events.length, 1, line)
  return events[0]!
}

test('reads answers to the app’s requests', () => {
  assert.deepEqual(one(RESPONSE), { kind: 'response', id: 2, result: { thread: { id: 't-1', cwd: '/work/app' }, model: 'gpt-5.5' } })
  assert.deepEqual(one(ERROR_RESPONSE), { kind: 'response', id: 3, error: 'Unknown thread' })
})

test('reads a turn, the reply as it is written, the context and the limits', () => {
  assert.deepEqual(one(TURN_STARTED), { kind: 'turn-start', threadId: 't-1', turnId: 'u-1' })
  assert.deepEqual(one(DELTA), { kind: 'text-delta', threadId: 't-1', itemId: 'msg_1', text: 'do' })
  assert.deepEqual(one(TOKENS), { kind: 'context', usedTokens: 21087, contextWindow: 258400 })
  assert.equal(one(LIMITS).kind, 'rate-limits')
  assert.deepEqual(one(TURN_DONE), { kind: 'turn-end', threadId: 't-1', turnId: 'u-1', status: 'completed' })
  assert.deepEqual(one(TURN_FAILED), { kind: 'turn-end', threadId: 't-1', turnId: 'u-2', status: 'failed', error: 'The model is not supported' })
})

// As codex-cli 0.177.3 ends a turn its usage limit stopped, after it says its limits.
const LIMIT_MESSAGE = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at 3:45 PM.'
const TURN_LIMITED = JSON.stringify({ method: 'turn/completed', params: { threadId: 't-1', turn: { id: 'u-4', status: 'failed', error: { message: LIMIT_MESSAGE, codexErrorInfo: 'usageLimitExceeded', additionalDetails: null } } } })
test('a turn its usage limit ended says so, with which limit and when it resets', () => {
  assert.deepEqual(one(TURN_LIMITED), { kind: 'turn-end', threadId: 't-1', turnId: 'u-4', status: 'failed', error: LIMIT_MESSAGE, usageLimit: true })
  assert.equal((one(TURN_FAILED) as { usageLimit?: true }).usageLimit, undefined)
  const now = new Date(2026, 11, 12, 10, 0).getTime()
  const fiveHours = { usedPercent: 100, windowDurationMins: 300, resetsAt: 1796313000 }
  const week = { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1796700000 }
  // The window used up, from the limits Codex said just before; of two, the later to reset.
  assert.deepEqual(codexLimitReset({ primary: fiveHours, secondary: { ...week, usedPercent: 61 } }, LIMIT_MESSAGE, now), { window: 'five_hour', resetsAt: 1796313000_000 })
  assert.deepEqual(codexLimitReset({ primary: fiveHours, secondary: week }, LIMIT_MESSAGE, now), { window: 'seven_day', resetsAt: 1796700000_000 })
  assert.deepEqual(codexLimitReset({ primary: { ...fiveHours, windowDurationMins: 60 } }, undefined, now), { resetsAt: 1796313000_000 })
  // None used up: the time its message gives, at the end of that minute.
  assert.deepEqual(codexLimitReset({ primary: { ...fiveHours, usedPercent: 98 } }, LIMIT_MESSAGE, now), { resetsAt: new Date(2026, 11, 12, 15, 46).getTime() })
  assert.deepEqual(codexLimitReset(null, 'Switch to another model now, or try again at Dec 13th, 2026 12:05 AM.', now), { resetsAt: new Date(2026, 11, 13, 0, 6).getTime() })
  assert.deepEqual(codexLimitReset(undefined, '... or try again at 12:30 PM.', now), { resetsAt: new Date(2026, 11, 12, 12, 31).getTime() })
  // Nothing says when.
  assert.deepEqual(codexLimitReset(undefined, 'Your workspace is out of credits. Add credits to continue.', now), {})
  assert.deepEqual(codexLimitReset({ primary: { usedPercent: 100 } }, undefined, now), {})
})

test('a turn refused because nobody is signed in says so', () => {
  const failed = (codexErrorInfo: unknown, url = 'https://api.openai.com/v1/responses') =>
    (one(JSON.stringify({ method: 'turn/completed', params: { threadId: 't-1', turn: { id: 'u-5', status: 'failed', error: { message: `unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: ${url}, cf-ray: x`, codexErrorInfo } } } })) as { signInFailed?: true }).signInFailed
  assert.equal(failed('unauthorized'), true)
  // As codex-cli 0.177.3 ends the first turn of a Codex that was never signed in to.
  assert.equal(failed({ httpConnectionFailed: { httpStatusCode: 401 } }), true)
  assert.equal(failed({ httpConnectionFailed: { httpStatusCode: 503 } }), undefined)
  assert.equal(failed({ httpConnectionFailed: { httpStatusCode: 401 } }, 'http://127.0.0.1:8080/v1/responses'), undefined)
  assert.equal(failed('other'), undefined)
})

test('a subagent’s turn is told apart, and leaves the status alone', () => {
  // As codex-cli 0.173.0 sends them: a subagent's turn names the turn it came from.
  const started = one('{"method":"turn/started","params":{"threadId":"t-2","turn":{"id":"a-1","rootTurnId":"u-1","status":"inProgress"}}}')
  const ended = one('{"method":"turn/completed","params":{"threadId":"t-2","turn":{"id":"a-1","rootTurnId":"u-1","status":"completed","error":null}}}')
  assert.deepEqual(started, { kind: 'turn-start', threadId: 't-2', turnId: 'a-1', subagent: true })
  assert.deepEqual(ended, { kind: 'turn-end', threadId: 't-2', turnId: 'a-1', status: 'completed', subagent: true })
  assert.equal(codexServerStatusEvent(started), null)
  assert.equal(codexServerStatusEvent(ended), null)
  // Its own turn names itself.
  assert.deepEqual(one('{"method":"turn/started","params":{"threadId":"t-1","turn":{"id":"u-1","rootTurnId":"u-1"}}}'), { kind: 'turn-start', threadId: 't-1', turnId: 'u-1' })
})

test('reads commands, their output, subagents and whole messages from items', () => {
  const item = (phase: string, item: Record<string, unknown>, threadId = 't-1') => parseCodexServerLine(JSON.stringify({ method: `item/${phase}`, params: { threadId, turnId: 'u-1', item } }))
  const exec = { type: 'commandExecution', id: 'exec-1', command: '"pwsh.exe" -Command \'ping x\'', processId: '7', source: 'unifiedExecStartup', status: 'inProgress', commandActions: [{ type: 'unknown', command: 'ping x' }], aggregatedOutput: null, exitCode: null }
  assert.deepEqual(item('started', exec), [
    { kind: 'item-start', threadId: 't-1', itemId: 'exec-1' },
    { kind: 'command', ended: false, threadId: 't-1', itemId: 'exec-1', processId: '7', canRunOn: true, command: 'ping x', status: 'inProgress' },
  ])
  assert.deepEqual(item('completed', { ...exec, source: 'agent', processId: null, commandActions: [], status: 'failed', exitCode: 2, aggregatedOutput: 'no' }), [
    { kind: 'command', ended: true, threadId: 't-1', itemId: 'exec-1', canRunOn: false, command: '"pwsh.exe" -Command \'ping x\'', status: 'failed', exitCode: 2, output: 'no' },
  ])
  assert.deepEqual(one('{"method":"item/commandExecution/outputDelta","params":{"threadId":"t-1","turnId":"u-1","itemId":"exec-1","delta":"hi"}}'), { kind: 'command-output', threadId: 't-1', itemId: 'exec-1', text: 'hi' })
  assert.deepEqual(item('completed', { type: 'subAgentActivity', id: 'c-1', kind: 'started', agentThreadId: 't-2', agentPath: '/root/reviewer' }), [
    { kind: 'subagent', threadId: 't-1', agentThreadId: 't-2', name: 'reviewer', activity: 'started' },
  ])
  assert.deepEqual(item('completed', { type: 'subAgentActivity', id: 'c-2', kind: 'interacted', agentThreadId: 't-2', agentPath: '/root/reviewer' }), [])
  assert.deepEqual(item('completed', { type: 'agentMessage', id: 'm-1', text: 'hello', phase: 'final_answer' }, 't-2'), [{ kind: 'reply-end', threadId: 't-2', itemId: 'm-1' }, { kind: 'agent-message', threadId: 't-2', text: 'hello' }])
  assert.deepEqual(item('started', { type: 'agentMessage', id: 'm-2', text: '', startedAtMs: 1000 }), [{ kind: 'item-start', threadId: 't-1', itemId: 'm-2' }, { kind: 'reply-start', threadId: 't-1', itemId: 'm-2', at: 1000 }])
  assert.deepEqual(item('completed', { type: 'plan', id: 'p-1', text: 'Do it' }), [{ kind: 'reply-end', threadId: 't-1', itemId: 'p-1' }])
  assert.deepEqual(item('started', { type: 'userMessage', id: 'w-1', content: [] }), [{ kind: 'item-start', threadId: 't-1', itemId: 'w-1' }, { kind: 'message-taken', threadId: 't-1', turnId: 'u-1' }])
  assert.deepEqual(item('completed', { type: 'userMessage', id: 'w-1', content: [] }), [])
  assert.deepEqual(item('started', { type: 'agentMessage', id: 'm-1', text: '' }, 't-2'), [{ kind: 'item-start', threadId: 't-2', itemId: 'm-1' }])
  // A request that failed and is tried again, and one that is not.
  assert.deepEqual(one('{"method":"error","params":{"threadId":"t-1","turnId":"u-1","willRetry":true,"error":{"message":"Reconnecting... 2/5"}}}'), { kind: 'retrying', threadId: 't-1', attempt: 2, max: 5 })
  assert.deepEqual(one('{"method":"error","params":{"willRetry":true,"error":{"message":"stream disconnected"}}}'), { kind: 'retrying', attempt: 1 })
  assert.deepEqual(one('{"method":"error","params":{"willRetry":false,"error":{"message":"stream disconnected"}}}'), { kind: 'error', message: 'stream disconnected' })
  // Compaction says which conversation compacts: an agent's own is not the chat's.
  assert.deepEqual(item('started', { type: 'contextCompaction', id: 'c-9' }, 't-2'), [{ kind: 'compacting', threadId: 't-2', on: true }])
  // Resting in persistent mode (its sleep tool): for how long, when it says.
  assert.deepEqual(item('started', { type: 'sleep', id: 's-1', durationMs: 600000 }), [
    { kind: 'item-start', threadId: 't-1', itemId: 's-1' },
    { kind: 'resting', threadId: 't-1', on: true, durationMs: 600000 },
  ])
  assert.deepEqual(item('completed', { type: 'sleep', id: 's-1', durationMs: 600000 }), [{ kind: 'resting', threadId: 't-1', on: false, durationMs: 600000 }])
  assert.deepEqual(item('started', { type: 'sleep', id: 's-2', durationMs: 'soon' }), [
    { kind: 'item-start', threadId: 't-1', itemId: 's-2' },
    { kind: 'resting', threadId: 't-1', on: true },
  ])
})

test('skips what it cannot read, and what the app has no use for', () => {
  for (const line of ['', 'nope', '[]', '{"method":7}', '{"id":{}}', NOISE]) assert.deepEqual(parseCodexServerLine(line), [])
})

test('reads a bounded turn diff only with both conversation and turn IDs', () => {
  const note = (params: unknown) => JSON.stringify({ method: 'turn/diff/updated', params })
  const ids = { threadId: 't-1', turnId: 'u-1' }
  assert.deepEqual(one(note({ ...ids, diff: '' })), { kind: 'turn-diff', ...ids, diff: '' })
  assert.deepEqual(one(note({ ...ids, diff: 'x'.repeat(512 * 1024 + 1) })), { kind: 'turn-diff', ...ids, diff: null })
  assert.deepEqual(parseCodexServerLine(note({ threadId: 't-1', diff: '' })), [])
  assert.deepEqual(parseCodexServerLine(note({ ...ids, diff: {} })), [])
})

test('the turn tells the status, as the hooks would', () => {
  const status = (line: string) => codexServerStatusEvent(one(line))
  assert.deepEqual(status(TURN_STARTED), { name: 'UserPromptSubmit' })
  assert.deepEqual(one(REVIEW_STARTED), { kind: 'turn-start', threadId: 't-1', turnId: 'rev-1' })
  assert.deepEqual(status(REVIEW_STARTED), { name: 'UserPromptSubmit' })
  assert.deepEqual(status(TURN_DONE), { name: 'Stop' })
  assert.deepEqual(status(TURN_FAILED), { name: 'StopFailure' })
  assert.deepEqual(status(TURN_STOPPED), { name: 'Interrupt' })
  assert.equal(nextStatus('working', { kind: 'hook', hook: status(APPROVE_COMMAND)! }), 'needs-approval')
  assert.equal(nextStatus('working', { kind: 'hook', hook: status(TURN_STOPPED)! }), 'waiting')
  assert.equal(status(DELTA), null)
})

test('a command or a file change to allow becomes the chat’s approval, and its answer goes back by its ID', () => {
  const command = one(APPROVE_COMMAND)
  if (command.kind !== 'approval') throw new Error('not an approval')
  const request = codexServerApproval('a1', 's_1', command)
  assert.equal(request.toolName, 'Shell')
  assert.equal(request.viaStream, true)
  assert.ok(request.detail.includes("echo hi > c.txt"), request.detail)
  assert.deepEqual(JSON.parse(codexServerAnswerLine(command, { behavior: 'allow' })), { id: 0, result: { decision: 'accept' } })
  assert.deepEqual(JSON.parse(codexServerAnswerLine(command, { behavior: 'allow', suggestion: 0 })), { id: 0, result: { decision: 'acceptForSession' } })
  assert.deepEqual(JSON.parse(codexServerAnswerLine(command, { behavior: 'deny' })), { id: 0, result: { decision: 'decline' } })
  // No answer (the turn ended, the app went) declines, so Codex never waits.
  assert.deepEqual(JSON.parse(codexServerAnswerLine(command, null)), { id: 0, result: { decision: 'decline' } })
  const edit = one(APPROVE_EDIT)
  assert.equal(edit.kind === 'approval' && edit.toolName, 'Edit')
  assert.equal(edit.kind === 'approval' && edit.detail, 'Write the notes')
})

test('file approval shows the matching change from this thread, turn and item only', () => {
  const edits = new CodexEditPreviews()
  const ids = { threadId: 't', turnId: 'a', itemId: 'patch' }
  const change = { path: '/work/colors.js', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-gray\n+teal\n' }
  const item = { type: 'fileChange', id: ids.itemId, changes: [change] }
  const read = (method: string, params: object) => parseCodexServerLine(JSON.stringify({ method, params }), edits)
  const ask = (extra = {}) => {
    const [event] = parseCodexServerLine(JSON.stringify({ method: 'item/fileChange/requestApproval', id: 1, params: { ...ids, ...extra } }), edits)
    assert.ok(event?.kind === 'approval')
    return codexServerApproval('a', 's', event)
  }
  for (const extra of [{}, { reason: 'Save' }, { grantRoot: '/work' }, { reason: 'Save', grantRoot: '/work' }]) {
    assert.equal(ask(extra).diffUnavailable, true)
  }
  read('item/started', { ...ids, item })
  for (const other of [{ threadId: 'other' }, { turnId: 'other' }, { itemId: 'other' }]) {
    assert.equal(ask(other).detail, 'Apply the changes it made')
  }
  const card = ask()
  assert.equal(card.summary, change.path)
  assert.equal(card.diffUnavailable, undefined)
  assert.equal(card.file, change.path)
  assert.equal(card.detail, '- gray\n+ teal')
  assert.equal(ask({ reason: 'Change color', grantRoot: '/work' }).detail, 'Write access to /work\nChange color\n' + card.detail)
  // The change begins under what is said of it.
  assert.equal(card.diffFrom, 0)
  assert.equal(ask({ reason: 'Why:\n- it is dull', grantRoot: '/work' }).diffFrom, 3)
  read('item/fileChange/patchUpdated', { ...ids, changes: [{ ...change, diff: change.diff + '@@ -9 +9 @@\n-blue\n+green\n' }] })
  assert.equal(ask().detail, '@@ -1 +1 @@\n- gray\n+ teal\n@@ -9 +9 @@\n- blue\n+ green')
  read('item/fileChange/patchUpdated', { ...ids, changes: [
    { path: 'before', kind: { type: 'delete' }, diff: 'old\n' },
    { path: 'after', kind: { type: 'add' }, diff: 'new\nline\n' },
  ] })
  assert.equal(ask().detail, '--- before\n- old\n\n+++ after\n+ new\n+ line')
  assert.equal(ask().file, undefined)
  read('item/completed', { ...ids, item })
  assert.equal(ask().file, undefined)
  read('item/started', { ...ids, item })
  read('turn/completed', { threadId: 't', turn: { id: 'a', status: 'completed' } })
  assert.equal(ask().file, undefined)
  read('item/started', { ...ids, item })
  read('item/fileChange/patchUpdated', { ...ids, changes: [null] })
  assert.equal(ask().file, undefined)
  read('item/started', { ...ids, item: { ...item, changes: [{ ...change, diff: 'x'.repeat(10000) }] } })
  assert.equal(ask({ reason: 'Save' }).detail, '… (6005 more characters)\nSave\n' + 'x'.repeat(3995))
  assert.equal(ask({ reason: 'Save' }).diffFrom, 2)
  read('item/fileChange/patchUpdated', { ...ids, changes: [{ ...change, diff: 'x'.repeat(10000) }, { ...change, path: 'other.js' }] })
  assert.equal(ask().summary, '/work/colors.js, other.js')
  assert.match(ask({ grantRoot: '/work' }).detail, /^… \(\d+ more characters\)\nWrite access to \/work\n/)
  assert.equal(ask({ grantRoot: '/work' }).summary, '/work/colors.js, other.js')
  read('item/fileChange/patchUpdated', { ...ids, changes: Array.from({ length: 8 }, (_, i) => ({ ...change, path: i + '.js' })) })
  assert.equal(ask().summary, '0.js, 1.js, 2.js')
  assert.equal(ask().moreFiles, 5)
  const deep = 'nested/'.repeat(25)
  read('item/fileChange/patchUpdated', { ...ids, changes: ['a', 'b'].map((name) => ({ ...change, path: deep + name })) })
  assert.equal(ask().summary, deep + 'a')
  assert.equal(ask().moreFiles, 1)
  read('item/fileChange/patchUpdated', { ...ids, changes: [{ ...change, kind: { type: 'update', move_path: '/work/theme.js' }, diff: '' }] })
  assert.equal(ask().summary, '/work/colors.js → /work/theme.js')
  parseCodexServerLine(CODEX_OVERLONG_LINE, edits)
  assert.equal(ask().file, undefined)
})

test('a sandbox retry keeps the command item but has its own request and decisions', () => {
  const command = JSON.parse(APPROVE_COMMAND) as { method: string; params: { command: string } }
  const reason = 'command failed; retry without sandbox?'
  const retry = (availableDecisions: unknown[], text = command.params.command) => {
    const params = { ...command.params, command: text, approvalId: 'second-review', reason, availableDecisions }
    const ask = one(JSON.stringify({ method: command.method, id: 7, params }))
    if (ask.kind !== 'approval') throw new Error('not an approval')
    return ask
  }
  const unsupported = one(JSON.stringify({ method: command.method, id: 8, params: { ...command.params, availableDecisions: ['cancel'] } }))
  assert.equal(unsupported.kind, 'unsupported-request')
  const ask = retry(['accept', 'cancel'])
  const card = codexServerApproval('retry', 's_1', ask)
  assert.equal(ask.itemId, 'exec-1')
  // Beside the command, whose frame holds the command alone.
  assert.equal(card.reason, reason)
  assert.equal(card.detail, command.params.command)
  assert.deepEqual(card.suggestions, [])
  const answer = (behavior: ApprovalAnswer | null) => JSON.parse(codexServerAnswerLine(ask, behavior))
  assert.deepEqual(answer({ behavior: 'allow' }), { id: 7, result: { decision: 'accept' } })
  for (const refused of [{ behavior: 'deny' }, { behavior: 'allow', suggestion: 0 }, null] as const) {
    assert.deepEqual(answer(refused), { id: 7, result: { decision: 'decline' } })
  }
  assert.equal(codexServerApproval('long', 's_1', retry(['accept', 'cancel'], 'echo ' + 'x'.repeat(5000))).reason, reason)
  const network = retry(['accept', 'acceptForSession', 'decline', 'cancel'])
  assert.equal(codexServerApproval('network', 's_1', network).suggestions.length, 1)
  assert.equal(JSON.parse(codexServerAnswerLine(network, { behavior: 'allow', suggestion: 0 })).result.decision, 'acceptForSession')
  assert.equal(JSON.parse(codexServerAnswerLine(network, { behavior: 'deny' })).result.decision, 'decline')
})

test('only an explicit Codex prefix choice can save a command rule', () => {
  const proposal = (args: unknown) => ({ acceptWithExecpolicyAmendment: { execpolicy_amendment: args } })
  const prefix = ['git', '-C', 'my work', 'status']
  const command = (choices: unknown[], proposed: unknown = prefix) => {
    const params = { command: 'git -C "my work" status --short', proposedExecpolicyAmendment: proposed,
      availableDecisions: ['accept', ...choices, 'cancel'] }
    const ask = one(JSON.stringify({ id: 4, method: 'item/commandExecution/requestApproval', params }))
    if (ask.kind !== 'approval') throw new Error('not an approval')
    const card = codexServerApproval('a', 's', ask)
    const decide = (answer: ApprovalAnswer | null) => JSON.parse(codexServerAnswerLine(ask, answer)).result.decision
    return { card, decide }
  }
  const { card, decide } = command([proposal(prefix)])
  assert.equal(card.suggestions.length, 1)
  assert.ok(card.suggestions[0]!.label.includes('git -C "my work" status'))
  assert.ok(card.suggestions[0]!.label.includes('saved in Codex settings'))
  assert.equal(decide({ behavior: 'allow' }), 'accept')
  assert.equal(decide({ behavior: 'deny' }), 'decline')
  assert.equal(decide(null), 'decline')
  assert.equal(decide({ behavior: 'allow', suggestion: 0 }), 'decline')
  assert.deepEqual(decide({ behavior: 'allow', suggestion: 0, saveCodexRule: true }), proposal(prefix))
  assert.equal(decide({ behavior: 'allow', suggestion: 1 }), 'decline')
  const both = command(['acceptForSession', proposal(prefix)])
  assert.equal(both.decide({ behavior: 'allow', suggestion: 0 }), 'acceptForSession')
  assert.equal(both.decide({ behavior: 'allow', suggestion: 0, saveCodexRule: true }), 'decline')
  assert.deepEqual(both.decide({ behavior: 'allow', suggestion: 1, saveCodexRule: true }), proposal(prefix))

  for (const invalid of [null, [], [''], ['git', 1], ['git', 'a\nb'], ['git', '\u202estatus']]) {
    assert.deepEqual(command([proposal(invalid)], invalid).card.suggestions, [])
  }
  for (const choices of [[], [proposal(['git'])], [{ acceptWithExecpolicyAmendment: {} }]]) {
    const plain = command(choices)
    assert.deepEqual(plain.card.suggestions, [])
    assert.equal(plain.decide({ behavior: 'allow', suggestion: 0, saveCodexRule: true }), 'decline')
  }
})

test('questions become the chat’s question card, and the answers go back by question', () => {
  const ask = one(QUESTION)
  if (ask.kind !== 'question') throw new Error('not a question')
  // A secret one (a PIN) is never asked in the chat.
  assert.deepEqual(ask.questions.map((q) => q.id), ['color'])
  const request = codexServerApproval('a2', 's_1', ask)
  assert.deepEqual(request.questions?.[0]?.options.map((o) => o.label), ['Red', 'Blue'])
  assert.deepEqual(JSON.parse(codexServerAnswerLine(ask, { behavior: 'answer', selections: [{ indices: [1], other: ' teal ' }] })), {
    id: 'q-7',
    result: { answers: { color: { answers: ['Blue', 'teal'] } } },
  })
  assert.deepEqual(JSON.parse(codexServerAnswerLine(ask, null)), { id: 'q-7', result: { answers: {} } })
})

const mcpRequest = (params: Record<string, unknown>) => one(JSON.stringify({
  method: 'mcpServer/elicitation/request', id: 8,
  params: { threadId: 't-1', turnId: 'u-1', serverName: 'notes', mode: 'form', message: 'Allow it?', requestedSchema: { type: 'object', properties: {} }, ...params },
}))
const TOOL_MARK = { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_name: 'add_note', tool_params: { text: 'hello' } }

test('a tool of an MCP server is asked about by its server, its name and what it is given', () => {
  const ask = mcpRequest({ _meta: TOOL_MARK })
  if (ask.kind !== 'mcp-approval') throw new Error('not a tool approval')
  const card = codexServerApproval('a5', 's_1', ask)
  assert.equal(card.toolName, 'notes add_note')
  assert.equal(card.detail, JSON.stringify({ text: 'hello' }, null, 2))
  assert.deepEqual(card.suggestions.map((s) => s.label), ["Yes, and don't ask again this session for notes add_note"])
  assert.deepEqual(codexServerStatusEvent(ask), { name: 'Notification', notificationType: 'permission_prompt' })
  const answered = (answer: ApprovalAnswer | null) => JSON.parse(codexServerAnswerLine(ask, answer))
  assert.deepEqual(answered({ behavior: 'allow' }), { id: 8, result: { action: 'accept', content: {}, _meta: null } })
  assert.deepEqual(answered({ behavior: 'allow', suggestion: 0 }), { id: 8, result: { action: 'accept', content: {}, _meta: { persist: 'session' } } })
  for (const no of [{ behavior: 'deny' }, { behavior: 'allow', suggestion: 1 }] as const) assert.equal(answered(no).result.action, 'decline')
  // Nobody answered: not the person's no.
  assert.deepEqual(answered(null), { id: 8, result: { action: 'cancel', content: null, _meta: { codex_approval_cancellation_reason: 'interrupted' } } })
})

test('a yes for the session is offered only when Codex takes one', () => {
  for (const persist of [undefined, 'always', ['always']]) {
    const ask = mcpRequest({ _meta: { ...TOOL_MARK, persist } })
    if (ask.kind !== 'mcp-approval') throw new Error('not a tool approval')
    assert.equal(codexServerApproval('a6', 's_1', ask).suggestions.length, 0)
    assert.equal(JSON.parse(codexServerAnswerLine(ask, { behavior: 'allow', suggestion: 0 })).result.action, 'decline')
  }
})

test('a form or a page of an MCP server gets the card, and its answer goes back as Codex takes it', () => {
  const answerOf = (params: Record<string, unknown>, answer: ApprovalAnswer | null) => {
    const ask = mcpRequest(params)
    if (ask.kind !== 'mcp-ask') throw new Error('not a question: ' + ask.kind)
    // The app says the status itself (see main/codexAppServerSessions.ts).
    assert.equal(codexServerStatusEvent(ask), null)
    assert.equal(codexServerApproval('a7', 's_1', ask).mcpAsk?.server, 'notes')
    return JSON.parse(codexServerAnswerLine(ask, answer)).result
  }
  const form = { _meta: null, requestedSchema: { type: 'object', properties: { color: { type: 'string', enum: ['Red', 'Blue'] } }, required: ['color'] } }
  assert.deepEqual(answerOf(form, { behavior: 'mcp', answer: { action: 'accept', values: { color: 'Red' } } }), { action: 'accept', content: { color: 'Red' }, _meta: null })
  assert.deepEqual(answerOf(form, { behavior: 'mcp', answer: { action: 'decline' } }), { action: 'decline', content: null, _meta: null })
  // A plain yes is no answer to it.
  assert.equal(answerOf(form, { behavior: 'allow' }).action, 'cancel')
  assert.deepEqual(answerOf(form, null), { action: 'cancel', content: null, _meta: { codex_approval_cancellation_reason: 'interrupted' } })
  assert.deepEqual(answerOf({ _meta: null, mode: 'url', url: 'https://example.com', requestedSchema: undefined }, { behavior: 'mcp', answer: { action: 'accept' } }), { action: 'accept', content: null, _meta: null })
})

test('what an MCP server asks that the chat has no card for is let go of', () => {
  const asked = (params: Record<string, unknown>) => {
    const ask = mcpRequest(params)
    return ask.kind === 'mcp-unanswered' ? [ask.server, ask.permission] : ask.kind
  }
  assert.deepEqual(asked({ _meta: null, requestedSchema: { type: 'object', properties: { deep: { type: 'object' } } } }), ['notes', false])
  assert.deepEqual(asked({ _meta: null, mode: 'url', url: 'file:///secret', requestedSchema: undefined }), ['notes', false])
  assert.deepEqual(asked({ _meta: { ...TOOL_MARK, tool_name: 5 } }), ['notes', true])
  const fields = { type: 'object', properties: { color: { type: 'string' } } }
  assert.deepEqual(asked({ _meta: TOOL_MARK, requestedSchema: fields }), ['notes', true])
  for (const kind of ['connector_auth', 'tool_suggestion', '', 1]) {
    assert.deepEqual(asked({ _meta: { ...TOOL_MARK, codex_approval_kind: kind }, requestedSchema: fields }), ['notes', false])
    assert.deepEqual(asked({ _meta: { codex_approval_kind: kind }, mode: 'url', url: 'https://example.com', requestedSchema: undefined }), ['notes', false])
  }
  assert.equal(JSON.parse(codexMcpLetGoLine(8)).result.action, 'cancel')
  // What it is about stands beside the form (here the fields of a sign-in): not shown as a plain question.
  assert.deepEqual(asked({ _meta: { codex_approval_kind: 'browser_auth', origin: 'https://example.com', fields: [{ id: 'password', type: 'password' }] } }), ['notes', false])
})

test('only the server Codex keeps for connected services is shown by the name of the service', () => {
  const name = (serverName: string) => {
    const ask = mcpRequest({ serverName, _meta: { ...TOOL_MARK, source: 'connector', connector_name: 'Calendar' } })
    return ask.kind === 'mcp-approval' ? ask.server : ask.kind
  }
  assert.equal(name('codex_apps'), 'Calendar')
  assert.equal(name('notes'), 'notes')
})

const PERMISSIONS_METHOD = 'item/permissions/requestApproval'
const REQUESTED_ACCESS = {
  network: { enabled: true },
  fileSystem: {
    read: ['/work/reference'],
    write: null,
    entries: [
      { access: 'read', path: { type: 'path', path: '/work/reference' } },
      { access: 'write', path: { type: 'path', path: 'C:/work/output' } },
    ],
  },
}
const requestPermissions = (permissions: unknown) => one(JSON.stringify({
  method: PERMISSIONS_METHOD, id: 7,
  params: { threadId: 't-1', turnId: 'u-1', reason: 'Read the reference and save the result', permissions },
}))

test('shows the precise network and file access and grants it only for this turn', () => {
  const ask = requestPermissions(REQUESTED_ACCESS)
  if (ask.kind !== 'permissions') throw new Error('not a permissions request')
  const card = codexServerApproval('a3', 's_1', ask)
  assert.deepEqual(card.turnPermissions, { network: true, read: ['/work/reference'], write: ['C:/work/output'] })
  assert.equal(card.detail, 'Read the reference and save the result')
  assert.deepEqual(card.suggestions, [])
  assert.deepEqual(codexServerStatusEvent(ask), { name: 'Notification', notificationType: 'permission_prompt' })
  assert.deepEqual(JSON.parse(codexServerAnswerLine(ask, { behavior: 'allow' })), { id: 7, result: { permissions: REQUESTED_ACCESS, scope: 'turn' } })
  for (const answer of [null, { behavior: 'deny' }, { behavior: 'allow', suggestion: 0 }] as const) {
    assert.deepEqual(JSON.parse(codexServerAnswerLine(ask, answer)), { id: 7, result: { permissions: {}, scope: 'turn' } })
  }
})

test('handles legacy paths and declines requests whose scope cannot be shown', () => {
  const requested = { fileSystem: { read: ['C:\\work\\input'], write: null } }
  const ask = requestPermissions(requested)
  if (ask.kind !== 'permissions') throw new Error('not a permissions request')
  assert.deepEqual(codexServerApproval('a4', 's_1', ask).turnPermissions, { network: false, read: requested.fileSystem.read, write: [] })
  assert.deepEqual(JSON.parse(codexServerAnswerLine(ask, { behavior: 'allow' })).result.permissions, requested)
  for (const invalid of [
    {},
    { network: { enabled: 'yes' } },
    { fileSystem: { read: ['relative/path'] } },
    { fileSystem: { entries: [{ access: 'write', path: { type: 'glob_pattern', pattern: '/work/**' } }] } },
  ]) {
    assert.deepEqual(requestPermissions(invalid), { kind: 'unsupported-request', rpcId: 7, method: PERMISSIONS_METHOD })
  }
  assert.deepEqual(JSON.parse(codexServerDeclineLine(7, PERMISSIONS_METHOD)), { id: 7, result: { permissions: {}, scope: 'turn' } })
})

test('anything else Codex asks is declined at once', () => {
  assert.deepEqual(one(TOOL_CALL), { kind: 'unsupported-request', rpcId: 9, method: 'item/tool/call' })
  assert.equal(JSON.parse(codexServerDeclineLine(9, 'item/tool/call')).id, 9)
})

test('what the app sends', () => {
  const [hello, ready] = codexInitializeLines(1, '0.0.1').map((l) => JSON.parse(l))
  assert.deepEqual(hello, { id: 1, method: 'initialize', params: { clientInfo: { name: 'oyakata', title: 'Oyakata', version: '0.0.1' } } })
  assert.deepEqual(ready, { method: 'initialized' })
  assert.deepEqual(codexThreadOptions('/work/app', { model: 'gpt-5.5', effort: 'high', permission: 'workspace-write' }), {
    cwd: '/work/app',
    model: 'gpt-5.5',
    config: { model_reasoning_effort: 'high' },
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
  })
  assert.deepEqual(codexThreadOptions('/w', undefined), { cwd: '/w' })
  // A bot's folders, written in as its own folder is, for this thread alone.
  assert.deepEqual(codexThreadOptions('/w', { effort: 'low' }, ['/work/app', '/work/docs']), {
    cwd: '/w',
    config: { model_reasoning_effort: 'low', sandbox_workspace_write: { writable_roots: ['/work/app', '/work/docs'] } },
  })
  // With what goes before Codex's settings for the thread (see codexFolderSettings.ts).
  assert.deepEqual(codexThreadOptions('/w', { effort: 'low' }, ['/work/app'], { sandbox_workspace_write: { network_access: false, writable_roots: [] }, projects: {} }).config, {
    model_reasoning_effort: 'low', sandbox_workspace_write: { network_access: false, writable_roots: ['/work/app'] }, projects: {},
  })
  assert.deepEqual(codexThreadOptions('/w', undefined, []), { cwd: '/w' })
  // Those of the user's own settings, read from Codex; none when it does not say.
  const answer = (own: object, folder: object = {}) => ({ config: {}, layers: [{ name: { type: 'project' }, config: folder }, { name: { type: 'user' }, config: own }] })
  assert.deepEqual(codexOwnSandbox(answer({ sandbox_workspace_write: { writable_roots: ['/data', 3, ''], network_access: true, exclude_slash_tmp: false } })), { writableRoots: ['/data'], on: { networkAccess: true } })
  const none = { writableRoots: [], on: {} }
  for (const settings of [undefined, {}, answer({ sandbox_workspace_write: null }), answer({ sandbox_workspace_write: { writable_roots: '/data', network_access: 'yes' } }), answer({}, { sandbox_workspace_write: { network_access: true } })]) assert.deepEqual(codexOwnSandbox(settings), none)
  // A permission chosen later keeps them; other changes and other sandboxes are left as they are.
  assert.deepEqual(withCodexSandbox({ approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspaceWrite' } }, none, ['/work/app']), {
    approvalPolicy: 'on-request',
    sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/work/app'] },
  })
  const readOnly = { approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' } }
  const own = { writableRoots: ['/data'], on: { networkAccess: true, excludeSlashTmp: true } } as const
  assert.equal(withCodexSandbox(readOnly, { ...own, writableRoots: ['/data'] }, ['/work/app']), readOnly)
  // Never wider than the settings: a network they do not allow, or say nothing of, is not asked for.
  for (const network_access of [false, undefined]) assert.equal(JSON.stringify(withCodexSandbox({ sandboxPolicy: { type: 'workspaceWrite' } }, codexOwnSandbox(answer({ sandbox_workspace_write: { network_access } })), ['/work/app'])).includes('networkAccess'), false)
  const model = { model: 'gpt-5.5' }
  assert.equal(withCodexSandbox(model, none, ['/work/app']), model)
  const write = { sandboxPolicy: { type: 'workspaceWrite' } }
  assert.equal(withCodexSandbox(write, none, []), write)
  // What the user's settings turn on goes with it, or the turn would turn it off; Codex keeps their folders itself unless it is given others.
  assert.deepEqual(withCodexSandbox(write, { ...own, writableRoots: ['/data'] }, []), { sandboxPolicy: { type: 'workspaceWrite', networkAccess: true, excludeSlashTmp: true } })
  assert.deepEqual(withCodexSandbox(write, { ...own, writableRoots: ['/data'] }, ['/data', '/work/app']), { sandboxPolicy: { type: 'workspaceWrite', networkAccess: true, excludeSlashTmp: true, writableRoots: ['/data', '/work/app'] } })
  assert.deepEqual(codexUserInput('Look', ['/tmp/a.png']), [
    { type: 'localImage', path: '/tmp/a.png' },
    { type: 'text', text: 'Look', text_elements: [] },
  ])
})

test('a change of model, effort, speed or permission goes with the next turn, so the session is not started again', () => {
  assert.deepEqual(codexTurnOverrides({ permission: 'workspace-write' }, { permission: 'full-access' }), { approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } })
  assert.deepEqual(codexTurnOverrides(undefined, { permission: 'read-only' }), { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: { type: 'readOnly' } })
  assert.deepEqual(codexTurnOverrides({ model: 'a', effort: 'low' }, { model: 'b', effort: 'high' }), { model: 'b', effort: 'high' })
  assert.deepEqual(codexTurnOverrides({ model: 'a' }, { model: 'a' }), {})
  assert.deepEqual(codexTurnOverrides({ model: 'a' }, { model: 'a', speed: 'priority' }), { serviceTier: 'priority' })
  // Fast turned off, or a model with no Fast tier chosen: standard speed, which a turn can ask for.
  assert.deepEqual(codexTurnOverrides({ model: 'a', speed: 'priority' }, { model: 'b' }), { model: 'b', serviceTier: null })
  assert.deepEqual(codexTurnOverrides({ speed: 'priority' }, {}), { serviceTier: null })
})

test('going back to Codex’s own default is not something a turn can ask for', () => {
  assert.equal(codexTurnOverrides({ model: 'a' }, {}), null)
  assert.equal(codexTurnOverrides({ effort: 'low' }, {}), null)
  assert.equal(codexTurnOverrides({ permission: 'full-access' }, {}), null)
  assert.equal(codexTurnOverrides({}, { permission: 'nonsense' }), null)
})

test('a planning request takes only the words after the command and preserves line breaks', () => {
  assert.equal(planRequest('  /plan  map the files\nthen list tests  '), 'map the files\nthen list tests')
  assert.equal(planRequest('/plan\ncheck the tests'), 'check the tests')
  for (const other of ['/plan', '/plan  ', '/planner task', '/plan.md', 'ask /plan first']) assert.equal(planRequest(other), undefined)
  assert.equal(isCodexPlanCommand('/plan ', 0), true)
  assert.equal(isCodexPlanCommand('/plan', 1), false)
})

test('only what a turn takes is passed on', () => {
  assert.deepEqual(cleanCodexTurnOverrides({ model: 'b', effort: 'high', serviceTier: 'priority', approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess', extra: 1 }, cwd: '/x' }), {
    model: 'b',
    effort: 'high',
    serviceTier: 'priority',
    approvalPolicy: 'never',
    sandboxPolicy: { type: 'dangerFullAccess' },
  })
  assert.deepEqual(cleanCodexTurnOverrides({ approvalPolicy: 'whatever', sandboxPolicy: { type: 'externalSandbox' }, effort: 'Hi there', serviceTier: 'Fast please' }), {})
  assert.deepEqual(cleanCodexTurnOverrides({ serviceTier: null }), { serviceTier: null })
  assert.deepEqual(cleanCodexTurnOverrides(null), {})
})

test('a conversation stopped by an error is at rest, as an idle one is', () => {
  // Codex keeps systemError after a turn fails (a usage limit) until the next turn starts.
  assert.equal(codexThreadAtRest({ type: 'idle' }), true)
  assert.equal(codexThreadAtRest({ type: 'systemError' }), true)
  assert.equal(codexThreadAtRest({ type: 'active', activeFlags: [] }), false)
  assert.equal(codexThreadAtRest({ type: 'notLoaded' }), false)
  assert.equal(codexThreadAtRest(undefined), false)
  assert.equal(codexThreadAtRest('idle'), false)
})

test('the turn under way is known by what is done in it, once the word of its start is gone', () => {
  assert.equal(codexThreadActive({ type: 'active', activeFlags: [] }), true)
  for (const status of [{ type: 'idle' }, { type: 'notLoaded' }, 'active', undefined]) assert.equal(codexThreadActive(status), false)
  const named = (method: string, params: object) => codexTurnNamed(JSON.stringify({ method, params }))
  const at = { threadId: 't', turnId: 'u' }
  assert.deepEqual(named('item/started', { ...at, item: { type: 'commandExecution', id: 'i' } }), at)
  assert.deepEqual(named('item/agentMessage/delta', { ...at, itemId: 'i', delta: 'x' }), at)
  assert.deepEqual(named('item/reasoning/summaryTextDelta', { ...at, itemId: 'i', delta: 'x' }), at)
  // These can come after the turn, or say no turn.
  assert.equal(named('item/commandExecution/outputDelta', { ...at, itemId: 'i', delta: 'x' }), null)
  assert.equal(named('item/completed', { ...at, item: { type: 'commandExecution', id: 'i' } }), null)
  assert.equal(named('thread/tokenUsage/updated', at), null)
  assert.equal(named('item/started', { threadId: 't' }), null)
  assert.equal(codexTurnNamed('{"method":"item/started","params":{"threadId":"t","turn'), null)
})

test('a permission the requirements do not allow is told apart from other warnings', () => {
  // As codex-cli 0.180.0 says them.
  const said = 'Configured value for `approval_policy` is disallowed by requirements; falling back to required value OnRequest. Details: …'
  const read = (method: string, params: object) => parseCodexServerLine(JSON.stringify({ method, params }))
  assert.deepEqual(read('configWarning', { summary: said, details: null }), [{ kind: 'permission-refused' }])
  assert.deepEqual(read('warning', { threadId: 't', message: said }), [{ kind: 'permission-refused' }])
  assert.deepEqual(read('warning', { threadId: 't', message: 'Something else' }), [{ kind: 'warning', threadId: 't', message: 'Something else' }])
  assert.deepEqual(read('warning', { message: 'Computer-wide' }), [])
  assert.deepEqual(read('configWarning', { summary: 'Check this', path: '/work/.codex/config.toml' }), [{ kind: 'warning', message: 'Check this', configPath: '/work/.codex/config.toml' }])
  assert.deepEqual(read('configWarning', { summary: 'Unrecognized setting' }), [{ kind: 'warning', message: 'Unrecognized setting' }])
})

test('a thread whose workspace requests Codex reviews itself is not the preset that asks the person', () => {
  assert.equal(codexThreadPreset('on-request', 'workspaceWrite', 'user'), 'workspace-write')
  assert.equal(codexThreadPreset('on-request', 'workspaceWrite', undefined), 'workspace-write')
  assert.equal(codexThreadPreset('on-request', 'workspaceWrite', 'auto_review'), undefined)
  assert.equal(codexThreadPreset('on-request', 'workspaceWrite', 'guardian_subagent'), undefined)
  assert.equal(codexThreadPreset('never', 'dangerFullAccess', 'auto_review'), 'full-access')
})

test("an administrator's requirements refuse what is not among what they allow", () => {
  const full = { approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } }
  const asks = { approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspaceWrite' } }
  // As codex-cli 0.180.0 answers: what is not constrained is null.
  const answer = (more: object) => ({ supportsIndependentSpeedModes: true, requirements: { allowedApprovalPolicies: null, allowedSandboxModes: null, allowedPermissionProfiles: null, ...more } })
  for (const none of [answer({}), { requirements: null }, undefined, 'x']) assert.equal(codexRequirementsRefuse(none, full), false)
  for (const more of [{ allowedApprovalPolicies: ['on-request'] }, { allowedSandboxModes: ['read-only', 'workspace-write'] }, { allowedPermissionProfiles: { ':read-only': true, ':workspace': true } }, { allowedPermissionProfiles: { ':workspace': true, ':danger-full-access': false } }]) {
    assert.equal(codexRequirementsRefuse(answer(more), full), true, JSON.stringify(more))
    assert.equal(codexRequirementsRefuse(answer(more), asks), false, JSON.stringify(more))
  }
  assert.equal(codexRequirementsRefuse(answer({ allowedSandboxModes: ['read-only'] }), asks), true)
  assert.equal(codexRequirementsRefuse(answer({ allowedApprovalPolicies: ['on-request', 'never'], allowedSandboxModes: ['danger-full-access'] }), full), false)
})

test('what waits for the next turn is read as it was saved, and holds only while the session says the same', () => {
  const change = codexTurnOverrides({ model: 'a', speed: 'priority', permission: 'full-access' }, { model: 'b', permission: 'read-only' })
  const kept = cleanCodexNextTurn(JSON.parse(JSON.stringify({ now: { model: 'a', effort: undefined, speed: 'priority', other: 1 }, turn: { ...change, cwd: '/x' } })))!
  assert.deepEqual(kept, { now: { model: 'a', speed: 'priority' }, turn: change })
  assert.deepEqual(codexNextTurnStill(kept, { model: 'b', permission: 'read-only' }).turn, change)
  // The options were changed meanwhile: only what they still say.
  assert.deepEqual(codexNextTurnStill(kept, { model: 'c', permission: 'read-only' }).turn, Object.fromEntries(Object.entries(change!).filter(([name]) => name !== 'model')))
  assert.deepEqual(codexNextTurnStill(kept, undefined).turn, { serviceTier: null })
  for (const raw of [undefined, null, 'x', {}, { now: { model: 'a' } }, { turn: { cwd: '/x' } }]) assert.equal(cleanCodexNextTurn(raw), undefined)
})

test('the skills of a folder are those Codex says are on, each named as a message names it', () => {
  assert.deepEqual(codexSkillItems({ data: [{ cwd: '/w', errors: [], skills: [
    { name: 'add-model', description: 'Adds a model', path: '/w/.agents/skills/add-model/SKILL.md', scope: 'repo', enabled: true },
    { name: 'imagegen', description: 'A long text for the agent', enabled: true, interface: { shortDescription: 'Draw pictures' } },
    { name: 'off', description: 'Turned off', enabled: false },
    { name: 'two words', enabled: true }, { description: 'no name' }, null,
  ] }] }), [
    { name: 'add-model', description: 'Adds a model', kind: 'skill', token: '$add-model' },
    { name: 'imagegen', description: 'Draw pictures', kind: 'skill', token: '$imagegen' },
  ])
  for (const answer of [undefined, {}, { data: 'x' }]) assert.equal(codexSkillItems(answer), null)
  assert.deepEqual(codexSkillItems({ data: [] }), [])
  assert.deepEqual(parseCodexServerLine('{"method":"skills/changed","params":{}}'), [{ kind: 'skills-changed' }])
})

test('MCP progress names one call in one turn and carries only a bounded line', () => {
  const read = (method: string, params: object) => parseCodexServerLine(JSON.stringify({ method, params }))
  const call = { threadId: 'thread', turnId: 'turn', itemId: 'one' }
  const item = { type: 'mcpToolCall', id: 'one' }
  for (const ended of [false, true]) {
    assert.deepEqual(read(ended ? 'item/completed' : 'item/started', { threadId: 'thread', turnId: 'turn', item }).at(-1), { kind: 'mcp-call', ...call, ended })
  }
  const update = (extra: object) => read('item/mcpToolCall/progress', { ...call, message: '  Page\n three ', ...extra })
  assert.deepEqual(update({}), [{ kind: 'mcp-progress', ...call, message: 'Page three' }])
  for (const missing of ['threadId', 'turnId', 'itemId', 'message']) assert.deepEqual(update({ [missing]: '' }), [])
  const event = update({ message: 'a'.repeat(510) + '🐾🐾' })[0]
  assert.ok(event?.kind === 'mcp-progress' && event.message === 'a'.repeat(510) + '…')
})

test('a chat is started again only in a preset it runs in, with the workspace it has now', () => {
  const turn = (approval_policy: string, sandbox_policy: object, more: object = {}) => codexRolloutInfo([JSON.stringify({ type: 'turn_context', payload: { model: 'm', approval_policy, sandbox_policy, ...more } })])
  const workspace = (sandbox: object = {}) => turn('on-request', { type: 'workspace-write', network_access: false, exclude_tmpdir_env_var: false, exclude_slash_tmp: false, ...sandbox })
  const settings = (sandbox_workspace_write?: object) => ({ config: { sandbox_workspace_write } })
  const starts = codexStartsAsItRuns
  assert.equal(starts(turn('on-request', { type: 'read-only' }), undefined, undefined), 'read-only')
  assert.equal(starts(turn('never', { type: 'danger-full-access' }), 'full-access', undefined), 'full-access')
  assert.equal(starts(workspace(), undefined, settings()), 'workspace-write')
  // Another was chosen than it runs in.
  assert.equal(starts(turn('on-request', { type: 'read-only' }), 'workspace-write', settings()), null)
  // None of the presets, or not known.
  for (const other of [turn('never', { type: 'workspace-write' }), turn('untrusted', { type: 'workspace-write' }), turn('on-request', { type: 'workspace-write' }, { approvals_reviewer: 'auto_review' }), { model: 'm' }, null]) {
    assert.equal(starts(other, undefined, settings()), null)
    assert.equal(starts(other, 'workspace-write', settings()), null)
  }
  // The network as now, either way.
  assert.equal(starts(workspace(), undefined, settings({ network_access: true })), null)
  assert.equal(starts(workspace({ network_access: true }), undefined, settings()), null)
  assert.equal(starts(workspace({ network_access: true }), undefined, settings({ network_access: true })), 'workspace-write')
  // Folders to write in, and the temporary ones left out.
  assert.equal(starts(workspace({ writable_roots: ['/a', '/b'] }), undefined, settings({ writable_roots: ['/a'] })), 'workspace-write')
  assert.equal(starts(workspace({ writable_roots: ['/a'] }), undefined, settings({ writable_roots: ['/a', '/b'] })), null)
  assert.equal(starts(workspace(), undefined, settings({ writable_roots: ['/b'] })), null)
  for (const left of ['exclude_tmpdir_env_var', 'exclude_slash_tmp']) {
    assert.equal(starts(workspace({ [left]: true }), undefined, settings()), null)
    assert.equal(starts(workspace({ [left]: true }), undefined, settings({ [left]: true })), 'workspace-write')
  }
  // Settings that were not told.
  assert.equal(starts(workspace(), undefined, undefined), null)
})

test('an approval of a shell call says the command in its heading and all of the call below', () => {
  const asked = (command: string) => {
    const params = { kind: 'command', threadId: 't-1', turnId: 'u-1', itemId: 'exec-1', command, reason: null }
    const [ask] = parseCodexServerLine(JSON.stringify({ method: 'item/commandExecution/requestApproval', id: 0, params }))
    assert.ok(ask?.kind === 'approval')
    return [ask.summary, ask.detail]
  }
  const one = `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command 'echo hi > c.txt'`
  assert.deepEqual(asked(one), ['echo hi > c.txt', one])
  const two = `pwsh.exe -Command 'echo hi; del c.txt'`
  assert.deepEqual(asked(two), [two, two])
})

test('a connection to allow is asked by its host and reason, not by the command that asked for it', () => {
  const command = JSON.parse(APPROVE_COMMAND) as { method: string; params: Record<string, unknown> }
  const ask = (context: unknown, availableDecisions: unknown[] = ['accept', 'acceptForSession',
    { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['curl'] } }, 'decline', 'cancel']) => {
    const params = { ...command.params, command: 'curl https://example.com', reason: 'Fetch the docs',
      networkApprovalContext: context, proposedExecpolicyAmendment: ['curl'], availableDecisions }
    return one(JSON.stringify({ method: command.method, id: 9, params }))
  }
  const first = ask({ host: ' example.com ', protocol: 'https' })
  if (first.kind !== 'approval') throw new Error('not an approval')
  const card = codexServerApproval('n', 's', first)
  assert.deepEqual(card.connection, { host: 'example.com', address: 'https://example.com', command: 'curl https://example.com' })
  // The folder the command runs in goes with it, for the app to keep where it is not the session's.
  assert.equal(card.runsIn, '/work/app')
  assert.equal(card.summary, 'example.com')
  assert.equal(card.detail, 'Fetch the docs')
  assert.deepEqual(card.suggestions.map((s) => s.label), ["Yes, and don't ask again this session for this host"])
  assert.equal(JSON.parse(codexServerAnswerLine(first, { behavior: 'allow', suggestion: 0 })).result.decision, 'acceptForSession')
  assert.equal(JSON.parse(codexServerAnswerLine(first, { behavior: 'allow' })).result.decision, 'accept')
  // No "this session" choice, no button; a kind it does not know, the host alone.
  const once = ask({ host: 'example.com', protocol: 'quic' }, ['accept', 'decline'])
  if (once.kind !== 'approval') throw new Error('not an approval')
  assert.deepEqual(codexServerApproval('n', 's', once).suggestions, [])
  assert.equal(once.connection?.address, 'example.com')
  assert.equal(ask({ host: 'example.com', protocol: 'http' }, ['decline', 'cancel']).kind, 'unsupported-request')
  // Without a host, it is the command's card.
  const plain = ask({ host: '  ', protocol: 'https' })
  assert.ok(plain.kind === 'approval' && !plain.connection && plain.summary.includes('curl'))
  // A host is never read as another: what shows nothing is written as its code, and a host not in ASCII has its ASCII form too.
  const hidden = ask({ host: 'exa\u200bmple.com', protocol: 'https' })
  assert.ok(hidden.kind === 'approval')
  assert.equal(hidden.connection?.host, 'exa\\u{200B}mple.com')
  const lookalike = ask({ host: 'ex\u0430mple.com', protocol: 'https' })
  assert.ok(lookalike.kind === 'approval')
  assert.equal(lookalike.connection?.host, 'ex\u0430mple.com (xn--exmple-4nf.com)')
  assert.equal(lookalike.connection?.address, 'https://ex\u0430mple.com (xn--exmple-4nf.com)')
})

test('a command to allow keeps the folder it runs in, so the app can say where that is not the conversation\'s', () => {
  const ask = one(APPROVE_COMMAND)
  assert.ok(ask.kind === 'approval')
  assert.equal(ask.cwd, '/work/app')
  const command = JSON.parse(APPROVE_COMMAND) as { method: string; params: Record<string, unknown> }
  const none = one(JSON.stringify({ method: command.method, id: 3, params: { ...command.params, cwd: null } }))
  assert.ok(none.kind === 'approval' && none.cwd === undefined)
  assert.equal(codexServerApproval('c', 's', ask).runsIn, '/work/app')
})
