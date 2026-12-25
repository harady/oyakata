import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerApproval, describeApprovalAgent, forgetApprovalAgent, leaveAll, noteApprovalAgent, onApprovals, pendingApprovals, releaseAll } from './main/approvals.ts'
import { setBrowserAsk, setMayBypass, streamEnded, streamStarted, streamStillAsks } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

function chat(id: string) {
  const written: string[] = []
  const told: string[] = []
  const terminal = { pid: 1, write: (data: string) => void written.push(data), statusHook: (e: { name: string; agentId?: string }) => void told.push(`${e.name} ${e.agentId}`), approvalAnswered: () => void told.push('answered') } as unknown as Terminal
  onApprovals({ request: () => {}, cleared: () => {} })
  const feed = streamStarted(id, terminal, () => {}, () => {})
  const say = (o: Record<string, unknown>) => feed(JSON.stringify(o) + '\n')
  const request = (requestId: string, toolName = 'Write', input: Record<string, unknown> = { file_path: 'a.txt', content: 'a' }, agentId?: string) => ({
    type: 'control_request',
    request_id: requestId,
    request: { subtype: 'can_use_tool', tool_name: toolName, input, ...(agentId ? { agent_id: agentId } : {}) },
  })
  return {
    say,
    told,
    request,
    ask: (requestId: string, toolName?: string, input?: Record<string, unknown>, agentId?: string) => say(request(requestId, toolName, input, agentId)),
    answers: () =>
      written
        .map((line) => JSON.parse(line))
        .filter((o) => o.type === 'control_response')
        .map((o) => [o.response.request_id, o.response.response.behavior, o.response.response.message]),
    /** The mode each plan was approved in. */
    modes: () => written.map((line) => JSON.parse(line)).filter((o) => o.type === 'control_response').map((o) => o.response.response.updatedPermissions?.[0]?.mode),
    open: () => pendingApprovals().filter((r) => r.sessionId === id),
    end: () => streamEnded(id, terminal),
  }
}

const HOURS = 60 * 60_000

test('late names update only the matching pending card, without changing its ID or order', () => {
  const c = chat('labels')
  const other = chat('other')
  const shown: string[] = []
  onApprovals({ request: (r) => shown.push(r.followingApprovals?.[0]?.subagent ?? ''), cleared: () => {} })
  c.ask('parent')
  c.ask('child', 'Write', {}, 'same-id')
  other.ask('other-child', 'Write', {}, 'same-id')
  const parent = c.open()[0]!
  const child = parent.followingApprovals![0]!
  assert.equal(child.subagent, undefined)
  noteApprovalAgent('labels', 'same-id', 'Explore')
  describeApprovalAgent('labels', 'same-id', 'Check settings')
  assert.equal(shown.at(-1), 'Explore · Check settings')
  assert.equal(c.open()[0]!.subagent, undefined)
  assert.equal(other.open()[0]!.subagent, undefined)
  assert.equal(answerApproval(parent.id, { behavior: 'allow' }), true)
  assert.equal(c.open()[0]!.id, child.id)
  assert.equal(c.open()[0]!.subagent, 'Explore · Check settings')
  assert.equal(answerApproval(child.id, { behavior: 'deny' }), true)
  forgetApprovalAgent('labels', 'same-id')
  c.ask('unknown', 'Write', {}, 'same-id')
  assert.equal(c.open()[0]!.subagent, undefined)
  c.end()
  other.end()
})

test('a plan offers to go on in the mode the chat ran in before it', () => {
  const offered = (modes: string[]) => {
    const c = chat('mode-' + modes.join('-'))
    for (const permissionMode of modes) c.say({ type: 'system', subtype: 'init', session_id: 'x', permissionMode })
    c.ask('plan', 'ExitPlanMode', { plan: '1. Write a.txt' })
    const { planMode } = c.open()[0]!
    c.end()
    return planMode
  }
  assert.equal(offered(['bypassPermissions', 'plan']), 'bypassPermissions')
  assert.equal(offered(['bypassPermissions', 'plan', 'plan']), 'bypassPermissions')
  assert.equal(offered(['auto', 'plan']), 'auto')
  // Not after a stricter one was chosen, nor in a chat that began by planning.
  assert.equal(offered(['bypassPermissions', 'default', 'plan']), undefined)
  assert.equal(offered(['acceptEdits', 'plan']), undefined)
  assert.equal(offered(['plan']), undefined)
  // The settings allow no mode that never asks.
  setMayBypass(() => false)
  assert.equal(offered(['bypassPermissions', 'plan']), undefined)
  setMayBypass(() => true)
  // Turned off while the card is open: approved all the same, asking each time.
  const c = chat('mode-turned-off')
  for (const permissionMode of ['bypassPermissions', 'plan']) c.say({ type: 'system', subtype: 'init', session_id: 'x', permissionMode })
  c.ask('plan', 'ExitPlanMode', { plan: '1. Write a.txt' })
  setMayBypass(() => false)
  answerApproval(c.open()[0]!.id, { behavior: 'plan', approve: true, mode: 'bypassPermissions' })
  assert.deepEqual(c.modes(), ['default'])
  setMayBypass(() => true)
  c.end()
})

test('a tool, a question and a plan asked in the stream wait for the person, however long', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const asks: [string, string, Record<string, unknown>][] = [
    ['tool', 'Write', { file_path: 'a.txt', content: 'a' }],
    ['question', 'AskUserQuestion', { questions: [{ question: 'Which color?', header: 'Color', options: [{ label: 'Red' }, { label: 'Blue' }], multiSelect: false }] }],
    ['plan', 'ExitPlanMode', { plan: '1. Write a.txt' }],
  ]
  for (const [name, tool, input] of asks) {
    const c = chat(`wait-${name}`)
    c.ask(name, tool, input)
    mock.timers.tick(10 * HOURS)
    assert.deepEqual(c.answers(), [], name)
    assert.equal(c.open().length, 1, name)
    assert.equal(answerApproval(c.open()[0]!.id, { behavior: 'deny' }), true)
    assert.deepEqual(c.answers(), [[name, 'deny', 'The user declined this in Oyakata.']])
    c.end()
  }
})

test('a second request does not answer the first for the person', () => {
  const c = chat('two')
  c.ask('first')
  c.ask('second')
  assert.deepEqual(c.answers(), [])
  answerApproval(c.open()[0]!.id, { behavior: 'allow' })
  answerApproval(c.open()[0]!.id, { behavior: 'allow' })
  assert.deepEqual(c.answers().map(([id, behavior]) => [id, behavior]), [['first', 'allow'], ['second', 'allow']])
  c.end()
})

test('a request taken back leaves the chat with no answer sent, and the next one shows', () => {
  const c = chat('withdrawn')
  c.ask('first')
  c.ask('second')
  const [first] = c.open()
  c.say({ type: 'control_cancel_request', request_id: 'first' })
  assert.deepEqual(c.answers(), [])
  assert.notEqual(c.open()[0]!.id, first!.id)
  c.say({ type: 'control_cancel_request', request_id: 'second' })
  assert.deepEqual(c.open(), [])
  c.end()
})

test('what a subagent in the background asks outlives the turn, and still needs the person', () => {
  const c = chat('background')
  c.ask('own')
  c.ask('theirs', 'Write', { file_path: 'b.txt', content: 'b' }, 'agent-1')
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.deepEqual(c.answers().map(([id, behavior]) => [id, behavior]), [['own', 'deny']])
  assert.equal(c.open().length, 1)
  assert.deepEqual(c.told, ['PermissionRequest agent-1'])
  assert.equal(answerApproval(c.open()[0]!.id, { behavior: 'allow' }), true)
  assert.deepEqual(c.answers().at(-1)!.slice(0, 2), ['theirs', 'allow'])
  // Answered: the next turn's end leaves the session done.
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.equal(c.told.length, 1)
  // Stopped with the subagent: taken back. Gone with its process: let go of.
  c.ask('stopped', 'Write', undefined, 'agent-2')
  c.say({ type: 'control_cancel_request', request_id: 'stopped' })
  assert.deepEqual(c.open(), [])
  c.ask('left', 'Write', undefined, 'agent-3')
  c.end()
  assert.deepEqual(c.open(), [])
})

test('a turn that ends with a request open allows nothing, and does not say the user declined', () => {
  const c = chat('ended')
  c.ask('left')
  c.say({ type: 'result', subtype: 'success', is_error: false })
  const [answer] = c.answers()
  assert.deepEqual(answer!.slice(0, 2), ['left', 'deny'])
  assert.match(answer![2], /^Nobody answered this in Oyakata.*The user did not decline it/)
  assert.deepEqual(c.open(), [])
  c.end()
})

test('as the app goes and leaves the sessions running, what they asked is left unanswered', () => {
  const c = chat('left')
  c.ask('kept')
  leaveAll()
  assert.deepEqual(c.answers(), [])
  assert.deepEqual(c.open(), [])
  c.end()
})

test('as the app quits, what a session that stays asked is left unanswered, and the others are answered', () => {
  const stays = chat('stays')
  const ends = chat('ends')
  stays.ask('far')
  ends.ask('here')
  releaseAll(new Set(['stays']))
  assert.deepEqual(stays.answers(), [])
  assert.deepEqual(ends.answers().length, 1)
  assert.deepEqual([stays.open(), ends.open()], [[], []])
  stays.end()
  ends.end()
})

test('a chat taken up asks again what Claude Code says it still waits for, each once', () => {
  const c = chat('taken-up')
  // Asked as the hello's answer comes: named there too.
  c.ask('live')
  c.say({ type: 'control_response', response: { subtype: 'success', request_id: 'hello-2', response: {}, pending_permission_requests: [c.request('live'), c.request('kept')] } })
  const [shown] = c.open()
  assert.deepEqual([shown?.followingApprovals?.length, c.open().length], [1, 1])
  answerApproval(shown!.id, { behavior: 'allow' })
  answerApproval(c.open()[0]!.id, { behavior: 'deny' })
  assert.deepEqual(c.answers().map(([id, behavior]) => [id, behavior]), [['live', 'allow'], ['kept', 'deny']])
  assert.deepEqual(c.open(), [])
  c.end()
})

test('a background subagent’s question named in the hello’s answer is asked again, and outlives the turn', () => {
  const c = chat('taken-up-subagent')
  c.say({ type: 'control_response', response: { subtype: 'success', request_id: 'hello-2', response: {}, pending_permission_requests: [c.request('agent-ask', undefined, undefined, 'a1b2')] } })
  assert.equal(c.open().length, 1)
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.equal(c.open().length, 1)
  assert.deepEqual(c.answers(), [])
  answerApproval(c.open()[0]!.id, { behavior: 'allow' })
  assert.deepEqual(c.answers().map(([id, behavior]) => [id, behavior]), [['agent-ask', 'allow']])
  c.end()
})

test("a browser tool is answered by the site's card, and no second question shows", async () => {
  let given = true
  const asked: { command: unknown; done: (no: string | null) => void; dropped: boolean; shown: boolean }[] = []
  setBrowserAsk((_id, command) => {
    const one = { command, done: (_no: string | null) => {}, dropped: false, shown: false }
    asked.push(one)
    return { answer: new Promise((r) => (one.done = r)), drop: () => void (one.dropped = true), shown: () => one.shown }
  }, () => given)
  const c = chat('browser')
  const ask = (id: string, more: Record<string, unknown> = {}) =>
    c.say({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'mcp__oyakata__browser_click', mcp_server: { name: 'oyakata', source: 'dynamic' }, input: { ref: 2 }, server_policy_ask_only: false, ...more } })
  const settle = () => new Promise((r) => setImmediate(r))

  ask('yes')
  ask('yes')
  assert.equal(asked.length, 1, 'asked again, it is still one')
  assert.deepEqual(asked[0]!.command, { kind: 'browser', verb: 'click', ref: 2 })
  assert.deepEqual([c.open(), c.answers(), c.told], [[], [], []])
  asked[0]!.done(null)
  await settle()
  ask('no')
  asked[1]!.done('The person did not allow it.')
  await settle()
  assert.deepEqual(c.answers(), [['yes', 'allow', undefined], ['no', 'deny', 'The person did not allow it.']])

  // Taken back, nothing is said; ended with no answer, that is.
  ask('back')
  c.say({ type: 'control_cancel_request', request_id: 'back' })
  asked[2]!.done(null)
  await settle()
  assert.deepEqual([asked[2]!.dropped, c.answers().length], [true, 2])
  ask('late')
  c.say({ type: 'result', subtype: 'success', is_error: false })
  asked[3]!.done(null)
  await settle()
  assert.equal(asked[3]!.dropped, true)
  assert.deepEqual(c.answers().slice(2).map(([id, behavior]) => [id, behavior]), [['late', 'deny']])

  // A subagent in the background waits past the turn's end: the person is needed while its card is open.
  ask('theirs', { agent_id: 'agent-1' })
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.deepEqual(c.told, [], 'no card yet')
  asked[4]!.shown = true
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.deepEqual(c.told, ['PermissionRequest agent-1'])
  asked[4]!.done(null)
  await settle()
  assert.deepEqual(c.told.splice(0), ['PermissionRequest agent-1', 'answered'])
  assert.deepEqual(c.answers().at(-1)!.slice(0, 2), ['theirs', 'allow'])

  // Taken back (the subagent was stopped), the person is not needed any more.
  ask('stopped', { agent_id: 'agent-2' })
  asked[5]!.shown = true
  c.say({ type: 'result', subtype: 'success', is_error: false })
  c.say({ type: 'control_cancel_request', request_id: 'stopped' })
  asked[5]!.done(null)
  await settle()
  assert.deepEqual(c.told.splice(0), ['PermissionRequest agent-2', 'answered'])

  // Beside another thing a subagent asks: that one answered, the card still needs the person.
  c.ask('file', 'Write', undefined, 'agent-3')
  ask('site', { agent_id: 'agent-3' })
  asked[6]!.shown = true
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.equal(answerApproval(c.open()[0]!.id, { behavior: 'allow' }), true)
  streamStillAsks('browser')
  asked[6]!.done(null)
  await settle()
  assert.deepEqual(c.told.splice(0), ['PermissionRequest agent-3', 'PermissionRequest agent-3', 'answered'])

  // One a rule of the person's settings asks for stays theirs to answer, and says that it waits.
  ask('rule', { decision_reason_type: 'rule' })
  assert.deepEqual([asked.length, c.open().length], [7, 1])
  assert.deepEqual(c.told, ['PermissionRequest undefined'])
  assert.equal(answerApproval(c.open()[0]!.id, { behavior: 'allow' }), true)

  // And so does one of a session the app gave no tools: the server is another of that name.
  given = false
  ask('other')
  assert.deepEqual([asked.length, c.open().length], [7, 1])
  c.end()
})
