import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  claudeHookSettings,
  createInitialState,
  nextStatus,
  nextStatusState,
  parseClaudeHookPayload,
  quoteShellArg,
  workbenchAttention,
  addAttention,
  attentionOf,
  shownStatus,
  type TurnEnd,
  type SessionStatus,
  type StatusEvent,
  type StatusState,
} from './index.ts'

const hook = (name: string, extra: Record<string, string> = {}): StatusEvent => ({ kind: 'hook', hook: { name, ...extra } })

function run(events: StatusEvent[], from: SessionStatus = 'not-started'): SessionStatus {
  return events.reduce(nextStatus, from)
}

test('a normal Claude Code turn goes running → working → waiting', () => {
  assert.equal(run([{ kind: 'spawned' }]), 'running')
  assert.equal(run([{ kind: 'spawned' }, hook('UserPromptSubmit')]), 'working')
  assert.equal(run([{ kind: 'spawned' }, hook('UserPromptSubmit'), hook('PreToolUse'), hook('Stop')]), 'waiting')
})

test('a turn that ends with work going on in the background is working in the background, until the agent carries on', () => {
  const ended = run([{ kind: 'spawned' }, hook('UserPromptSubmit'), hook('Stop')])
  const pending: StatusEvent = { kind: 'background', pending: true }
  const done: StatusEvent = { kind: 'background', pending: false }
  assert.equal(nextStatus(ended, pending), 'background')
  // Waiting at its input box all the while, it is still working in the background.
  assert.equal(run([pending, hook('Notification', { notificationType: 'idle_prompt' })], ended), 'background')
  assert.equal(run([pending, { kind: 'user-interrupt' }], ended), 'background')
  // The work ended: the agent is told, and carries on by itself until its turn ends.
  assert.equal(run([pending, done], ended), 'working')
  assert.equal(run([pending, done, hook('Stop')], ended), 'waiting')
  // A prompt meanwhile starts a turn as ever.
  assert.equal(run([pending, hook('UserPromptSubmit')], ended), 'working')
  // Only a turn that ended goes to the background; nothing else is moved.
  for (const s of ['running', 'working', 'needs-approval', 'quiet'] as const) assert.equal(nextStatus(s, pending), s)
  assert.equal(nextStatus('waiting', done), 'waiting')
})

test('a background subagent’s tool calls leave the finished turn done; what it asks still counts', () => {
  // As Claude Code 2.1 sends them: the turn ends, then the subagent goes on with its tools.
  const done = run([{ kind: 'spawned' }, hook('UserPromptSubmit'), hook('SubagentStart', { agentId: 'a1' }), hook('Stop')])
  assert.equal(done, 'waiting')
  assert.equal(run([hook('PreToolUse', { agentId: 'a1' }), hook('PostToolUse', { agentId: 'a1' }), hook('SubagentStop', { agentId: 'a1' })], done), 'waiting')
  assert.equal(run([hook('PermissionRequest', { agentId: 'a1' })], done), 'needs-approval')
})

test('a subagent’s permission, once answered, puts the session back where it was', () => {
  const steps = (events: StatusEvent[], from: StatusState) => events.reduce(nextStatusState, from)
  const asked = (status: SessionStatus) => steps([hook('PermissionRequest', { agentId: 'a1' })], { status })
  // After the turn ended: back to done, answered in the terminal (the tool runs) or on the card.
  assert.deepEqual(asked('waiting'), { status: 'needs-approval', beforeSubagentAsked: 'waiting' })
  assert.deepEqual(steps([hook('PostToolUse', { agentId: 'a1' })], asked('waiting')), { status: 'waiting' })
  assert.deepEqual(steps([hook('PostToolUseFailure', { agentId: 'a1' })], asked('waiting')), { status: 'waiting' })
  assert.deepEqual(steps([{ kind: 'approval-answered' }], asked('waiting')), { status: 'waiting' })
  // During the turn: back to working.
  assert.deepEqual(steps([{ kind: 'approval-answered' }], asked('working')), { status: 'working' })
  assert.deepEqual(steps([hook('PostToolUse', { agentId: 'a1' })], asked('working')), { status: 'working' })
  // The session's own events go on as before.
  assert.deepEqual(steps([hook('Stop')], asked('working')), { status: 'waiting' })
  assert.deepEqual(steps([hook('UserPromptSubmit'), hook('PermissionRequest')], { status: 'waiting' }), { status: 'needs-approval' })
})

test('a permission prompt needs approval until the tool runs', () => {
  const asked = run([{ kind: 'spawned' }, hook('UserPromptSubmit'), hook('PreToolUse'), hook('Notification', { notificationType: 'permission_prompt' })])
  assert.equal(asked, 'needs-approval')
  assert.equal(nextStatus(asked, hook('PostToolUse')), 'working')
  assert.equal(nextStatus('working', hook('PermissionRequest')), 'needs-approval')
})

test('declining a prompt or interrupting a turn goes back to waiting', () => {
  assert.equal(nextStatus('needs-approval', { kind: 'user-interrupt' }), 'waiting')
  assert.equal(nextStatus('working', { kind: 'user-interrupt' }), 'waiting')
  assert.equal(nextStatus('running', { kind: 'user-interrupt' }), 'running')
  assert.equal(nextStatus('exited', { kind: 'user-interrupt' }), 'exited')
})

test('an idle reminder does not hide a pending approval', () => {
  const idle = hook('Notification', { notificationType: 'idle_prompt' })
  assert.equal(nextStatus('needs-approval', idle), 'needs-approval')
  assert.equal(nextStatus('working', idle), 'waiting')
  assert.equal(nextStatus('working', hook('Notification', { notificationType: 'auth_success' })), 'working')
})

test('session end means exited, except for /clear', () => {
  assert.equal(nextStatus('waiting', hook('SessionEnd', { reason: 'exit' })), 'exited')
  assert.equal(nextStatus('waiting', hook('SessionEnd', { reason: 'clear' })), 'waiting')
})

test('hooks never revive an exited or unstarted session, and unknown events are ignored', () => {
  assert.equal(nextStatus('exited', hook('UserPromptSubmit')), 'exited')
  assert.equal(nextStatus('not-started', hook('Stop')), 'not-started')
  assert.equal(nextStatus('working', hook('SomethingNew')), 'working')
  assert.equal(nextStatus('exited', { kind: 'spawned' }), 'running')
})

test('workbench attention counts each shown session once', () => {
  let state = createInitialState()
  const a = addSession(state, { vendor: 'claude', cwd: '/w/a' })
  const b = addSession(a.state, { vendor: 'claude', cwd: '/w/b' })
  const c = addSession(b.state, { vendor: 'codex', cwd: '/w/c' })
  state = c.state
  const statuses: Record<string, SessionStatus> = {
    [a.session.id]: 'needs-approval',
    [b.session.id]: 'waiting',
    [c.session.id]: 'running',
  }
  const summary = workbenchAttention(state.workbenches[0]!, (id) => statuses[id] ?? 'not-started')
  assert.deepEqual(summary, { needsApproval: 1, waiting: 1 })
})

test('of the sessions that wait, the worst end of a turn is said: failed, then the limit, then done', () => {
  const ends: Record<string, TurnEnd> = { l: 'limit', f: 'failed', w: 'watching', busy: 'failed' }
  const of = (...ids: string[]) => attentionOf(ids, (id) => (id === 'busy' ? 'working' : 'waiting'), (id) => ends[id])
  assert.deepEqual(of('d', 'w'), { needsApproval: 0, waiting: 2 })
  assert.deepEqual(of('d', 'l', 'busy'), { needsApproval: 0, waiting: 2, worst: 'limit' })
  assert.deepEqual(of('f', 'l', 'd'), { needsApproval: 0, waiting: 3, worst: 'failed' })
  assert.deepEqual(addAttention(of('l'), of('f')), { needsApproval: 0, waiting: 2, worst: 'failed' })
})

test('a turn the person stopped is idle, and waits for nobody', () => {
  assert.equal(shownStatus('waiting', 'stopped'), 'running')
  assert.equal(shownStatus('working', 'stopped'), 'working')
  assert.deepEqual(attentionOf(['s'], () => 'waiting', () => 'stopped'), { needsApproval: 0, waiting: 0 })
})

test('hook settings post every event to the endpoint', () => {
  const settings = claudeHookSettings('http://127.0.0.1:5000/hook/secret?session=s_1')
  const stop = settings.hooks.Stop as { hooks: { type: string; url: string }[] }[]
  assert.equal(stop[0]!.hooks[0]!.type, 'http')
  assert.equal(stop[0]!.hooks[0]!.url, 'http://127.0.0.1:5000/hook/secret?session=s_1&event=Stop')
  assert.equal((settings.hooks.PreToolUse as { matcher?: string }[])[0]!.matcher, '*')
  assert.equal((settings.hooks.Stop as { matcher?: string }[])[0]!.matcher, undefined)
})

test('hook payloads are read defensively', () => {
  assert.deepEqual(
    parseClaudeHookPayload('Stop', { hook_event_name: 'Notification', notification_type: 'permission_prompt', session_id: 'abc' }),
    { name: 'Notification', notificationType: 'permission_prompt', vendorSessionId: 'abc' },
  )
  assert.deepEqual(parseClaudeHookPayload('Stop', 'not json'), { name: 'Stop' })
  assert.equal(parseClaudeHookPayload(null, {}), null)
})

test('paths are quoted for the shell that starts the CLI', () => {
  assert.equal(quoteShellArg("C:\\Data\\it's here\\x.json", 'win32'), "'C:\\Data\\it''s here\\x.json'")
  assert.equal(quoteShellArg("/tmp/it's/x.json", 'linux'), `'/tmp/it'\\''s/x.json'`)
})
