import assert from 'node:assert/strict'
import test from 'node:test'
import { addStartedSession, codexChatBegan, createInitialState, openDraft, parseState, sessionPermissionLevel, startDraft, startLaunchOptions, updateDraft, type AppState, type LaunchOptions, type VendorId } from './index.ts'

/** A session started from the New session page. */
function started(vendor: VendorId, launch?: LaunchOptions, view?: 'terminal'): AppState {
  const opened = openDraft(createInitialState(), { vendor, cwd: '/work/app' })
  const id = opened.session.id
  return startDraft(launch ? updateDraft(opened.state, id, { launch }) : opened.state, id, view ? { view } : {})
}

test('a Codex chat started with no permission chosen may begin as a workspace', () => {
  assert.equal(started('codex').sessions[0]!.workspaceIfTrusted, true)
  assert.equal(started('codex', { model: 'some-model' }).sessions[0]!.workspaceIfTrusted, true)
  for (const permission of ['read-only', 'workspace-write', 'full-access']) assert.equal(started('codex', { permission }).sessions[0]!.workspaceIfTrusted, undefined, permission)
  assert.equal(started('codex', undefined, 'terminal').sessions[0]!.workspaceIfTrusted, undefined)
  assert.equal(started('claude').sessions[0]!.workspaceIfTrusted, undefined)
})

test('so does one a person starts on their phone, not the run of a scheduled task', () => {
  const input = { id: 's_new', vendor: 'codex' as const, cwd: '/work/app', now: 1, view: 'chat' as const }
  assert.equal(addStartedSession(createInitialState(), '', { ...input, byPerson: true }).session.workspaceIfTrusted, true)
  assert.equal(addStartedSession(createInitialState(), '', { ...input, byPerson: true, launch: { permission: 'read-only' } }).session.workspaceIfTrusted, undefined)
  assert.equal(addStartedSession(createInitialState(), '', { ...input, scheduledTask: 'task_1' }).session.workspaceIfTrusted, undefined)
})

test('once begun, it keeps the permission it began with, as one nobody chose', () => {
  const before = started('codex', { model: 'some-model' })
  const { id } = before.sessions[0]!
  const [session] = codexChatBegan(before, id, 'workspace-write').sessions
  assert.deepEqual(session!.launch, { model: 'some-model', permission: 'workspace-write' })
  assert.deepEqual(startLaunchOptions(session!), session!.launch)
  assert.ok(!('workspaceIfTrusted' in session!) && !('chosenPermission' in session!))
  // What it may start or steer goes by what a person chose.
  assert.equal(sessionPermissionLevel(session!), 1)
})

test('begun as Codex’s settings say, it names none', () => {
  const before = started('codex', { model: 'some-model' })
  const { id } = before.sessions[0]!
  const [session] = codexChatBegan(before, id, null).sessions
  assert.deepEqual(session!.launch, { model: 'some-model' })
  assert.ok(!('workspaceIfTrusted' in session!))
})

test('a permission chosen meanwhile stays, and a chat begun before is left as it is', () => {
  const before = started('codex')
  const { id } = before.sessions[0]!
  const chosen = { ...before, sessions: before.sessions.map((s) => ({ ...s, launch: { permission: 'read-only' } })) }
  assert.deepEqual(codexChatBegan(chosen, id, 'workspace-write').sessions[0]!.launch, { permission: 'read-only' })
  const begun = codexChatBegan(before, id, null)
  assert.equal(codexChatBegan(begun, id, 'workspace-write').sessions[0], begun.sessions[0])
})

test('it is kept until the conversation begins', () => {
  const state = started('codex')
  assert.equal(parseState(JSON.parse(JSON.stringify(state)))!.sessions[0]!.workspaceIfTrusted, true)
  const other = { ...state, sessions: state.sessions.map((s) => ({ ...s, vendor: 'claude' })) }
  assert.equal(parseState(JSON.parse(JSON.stringify(other)))!.sessions[0]!.workspaceIfTrusted, undefined)
  const wrong = { ...state, sessions: state.sessions.map((s) => ({ ...s, workspaceIfTrusted: 'yes' })) }
  assert.equal(parseState(JSON.parse(JSON.stringify(wrong)))!.sessions[0]!.workspaceIfTrusted, undefined)
})
