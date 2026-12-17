import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerApproval, onApprovals, pendingApprovals } from './main/approvals.ts'
import { streamEnded, streamStarted } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

function chat(id: string) {
  const written: string[] = []
  const told: string[] = []
  const terminal = { pid: 1, write: (data: string) => void written.push(data), statusHook: (e: { name: string; agentId?: string }) => void told.push(`${e.name} ${e.agentId}`) } as unknown as Terminal
  onApprovals({ request: () => {}, cleared: () => {} })
  const feed = streamStarted(id, terminal, () => {}, () => {})
  const say = (o: Record<string, unknown>) => feed(JSON.stringify(o) + '\n')
  return {
    say,
    told,
    ask: (requestId: string, toolName = 'Write', input: Record<string, unknown> = { file_path: 'a.txt', content: 'a' }, agentId?: string) =>
      say({ type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: toolName, input, ...(agentId ? { agent_id: agentId } : {}) } }),
    answers: () =>
      written
        .map((line) => JSON.parse(line))
        .filter((o) => o.type === 'control_response')
        .map((o) => [o.response.request_id, o.response.response.behavior, o.response.response.message]),
    open: () => pendingApprovals().filter((r) => r.sessionId === id),
    end: () => streamEnded(id, terminal),
  }
}

const HOURS = 60 * 60_000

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
