import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerApproval, onApprovals, pendingApprovals } from './main/approvals.ts'
import { streamEnded, streamStarted, streamStillAsks } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

function chat(id: string) {
  const told: Record<string, unknown>[] = []
  const wrote: { type: string; response: { request_id: string; response: Record<string, unknown> } }[] = []
  const status: string[] = []
  const terminal = {
    pid: 1,
    write: (line: string) => void wrote.push(JSON.parse(line)),
    statusHook: (e: { name: string; agentId?: string }) => void status.push(`${e.name} ${e.agentId}`),
    approvalAnswered: () => void status.push('answered'),
  } as unknown as Terminal
  onApprovals({ request: () => {}, cleared: () => {} })
  const feed = streamStarted(id, terminal, (channel: string, _session: unknown, event: unknown) => void (channel === 'stream:event' && told.push(event as Record<string, unknown>)), () => {})
  const say = (o: object) => feed(JSON.stringify(o) + '\n')
  return {
    say,
    unanswered: () => told.filter((e) => e.kind === 'ask-unanswered').map(({ what, server }) => [what, server]),
    errors: () => (wrote as unknown as { response?: { subtype?: string; request_id: string } }[]).filter((o) => o.response?.subtype === 'error').map((o) => o.response!.request_id),
    status,
    ask: (requestId: string, more: object = {}) => say({ type: 'control_request', request_id: requestId, request: { subtype: 'elicitation', mcp_server_name: 'deploy', message: 'Go on?', mode: 'form', ...more } }),
    answers: () => wrote.filter((o) => o.type === 'control_response').map((o) => [o.response.request_id, o.response.response]),
    open: () => pendingApprovals().filter((r) => r.sessionId === id),
    end: () => streamEnded(id, terminal),
  }
}

test('what an MCP server asks waits for the person, and gets the answer', () => {
  const c = chat('mcp-answer')
  c.ask('q', { requested_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } })
  const [request] = c.open()
  assert.equal(request!.mcpAsk!.server, 'deploy')
  assert.deepEqual([c.status, c.answers()], [['PermissionRequest mcp-server'], []])
  assert.equal(answerApproval(request!.id, { behavior: 'mcp', answer: { action: 'accept', values: { name: 'web' } } }), true)
  assert.deepEqual(c.answers(), [['q', { action: 'accept', content: { name: 'web' } }]])
  c.ask('q2')
  answerApproval(c.open()[0]!.id, { behavior: 'mcp', answer: { action: 'decline' } })
  assert.deepEqual(c.answers().at(-1), ['q2', { action: 'decline' }])
  c.end()
})

test('what cannot be shown is set aside at once, so its tool does not wait for ever', () => {
  const c = chat('mcp-unknown')
  c.ask('q', { requested_schema: { type: 'object', properties: { a: { type: 'object' } } } })
  assert.deepEqual([c.open(), c.answers(), c.status], [[], [['q', { action: 'cancel' }]], []])
  assert.deepEqual(c.unanswered(), [['elicitation', 'deploy']])
  c.end()
})

test('a request of a kind the app does not know is let go of, and the chat says so', () => {
  const c = chat('mcp-new-kind')
  const request = (request_id: string, subtype: string) => c.say({ type: 'control_request', request_id, request: { subtype } })
  request('a', 'ask_in_a_new_way')
  // Work for the app itself is no question to the person.
  request('b', 'hook_callback')
  assert.deepEqual([c.errors(), c.unanswered()], [['a', 'b'], [['ask_in_a_new_way', undefined]]])
  // Claude Code ends a dialog by itself, and asks that nobody answers one they did not offer to show.
  request('c', 'request_user_dialog')
  assert.deepEqual([c.errors(), c.unanswered().length], [['a', 'b'], 2])
  c.end()
})

test('it outlives the end of a turn, not a stop, and is asked once', () => {
  const c = chat('mcp-turn')
  c.ask('q')
  c.ask('q')
  assert.equal(c.open().length, 1)
  c.say({ type: 'result', subtype: 'success', is_error: false })
  assert.equal(c.open().length, 1)
  assert.equal(c.status.at(-1), 'PermissionRequest mcp-server')
  c.say({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_tools' })
  assert.deepEqual([c.open(), c.answers()], [[], [['q', { action: 'cancel' }]]])
  c.end()
})

test('taken back by the server, its card goes and nothing is answered', () => {
  const c = chat('mcp-back')
  c.ask('q')
  c.say({ type: 'control_cancel_request', request_id: 'q' })
  assert.deepEqual([c.open(), c.answers(), c.status.at(-1)], [[], [], 'answered'])
  streamStillAsks('mcp-back')
  assert.equal(c.status.at(-1), 'answered')
  c.end()
})
