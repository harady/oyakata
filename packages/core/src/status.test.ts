import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  attentionLabel,
  claudeHookSettings,
  createInitialState,
  nextStatus,
  parseClaudeHookPayload,
  quoteShellArg,
  workbenchAttention,
  type SessionStatus,
  type StatusEvent,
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

test('a background subagent’s tool calls leave the finished turn done; what it asks still counts', () => {
  // As Claude Code 2.1 sends them: the turn ends, then the subagent goes on with its tools.
  const done = run([{ kind: 'spawned' }, hook('UserPromptSubmit'), hook('SubagentStart', { agentId: 'a1' }), hook('Stop')])
  assert.equal(done, 'waiting')
  assert.equal(run([hook('PreToolUse', { agentId: 'a1' }), hook('PostToolUse', { agentId: 'a1' }), hook('SubagentStop', { agentId: 'a1' })], done), 'waiting')
  assert.equal(run([hook('PermissionRequest', { agentId: 'a1' })], done), 'needs-approval')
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
  assert.equal(attentionLabel(summary), '1 needs approval, 1 waiting')
  assert.equal(attentionLabel({ needsApproval: 2, waiting: 0 }), '2 need approval')
  assert.equal(attentionLabel({ needsApproval: 0, waiting: 0 }), null)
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
