import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCliRequest, findSession, parseCliArgs, sessionNameTakenRefusal, sessionSendPermission, type AppState, type Session } from './index.ts'

const session = (id: string, title: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: `/work/${id}`, title, createdAt: 1, ...more })
const state = (sessions: Session[]): AppState => ({ version: 2, sessions, workbenches: [], activeWorkbenchId: '' })

test('session rename names another session with --session, by words or after an equals sign', () => {
  assert.deepEqual(parseCliArgs(['session', 'rename', '--session', 'Docs', 'New', 'name']), { kind: 'session-rename-other', to: 'Docs', name: 'New name' })
  assert.deepEqual(parseCliArgs(['session', 'rename', '--session=s_a', '--name', 'Fresh']), { kind: 'session-rename-other', to: 's_a', name: 'Fresh' })
  assert.deepEqual(parseCliArgs(['session', 'rename', 'Mine']), { kind: 'session-rename', name: 'Mine' })
  for (const args of [
    ['session', 'rename', '--session', 'Docs'],
    ['session', 'rename', '--session'],
    ['session', 'rename', '--session', 'A', '--session', 'B', 'x'],
  ]) {
    const answer = parseCliArgs(args) as { ok?: boolean; message?: string }
    assert.equal(answer.ok, false, args.join(' '))
    assert.match(answer.message!, /^oyakata: /)
  }
})

test('the value of --name is the name, even when it looks like --session', () => {
  assert.deepEqual(parseCliArgs(['session', 'rename', '--name', '--session=Draft']), { kind: 'session-rename', name: '--session=Draft' })
  assert.deepEqual(parseCliArgs(['session', 'rename', '--name', '--session']), { kind: 'session-rename', name: '--session' })
  assert.deepEqual(parseCliArgs(['session', 'rename', '--session', 'Docs', '--name', '--session=x']), { kind: 'session-rename-other', to: 'Docs', name: '--session=x' })
})

test('a rename onto the name of a session put away is refused, so a name still finds one session', () => {
  const s = state([session('s_a', 'Lead'), session('s_old', 'Docs', { archived: true })])
  assert.match(sessionNameTakenRefusal(s, 's_a', 'Docs')!, /already/)
  assert.equal(applyCliRequest(s, 's_a', { kind: 'session-rename', name: 'Docs' }, 5).reply.ok, false)
  const done = applyCliRequest(s, 's_a', { kind: 'session-rename', name: 'Docs 2' }, 5)
  assert.equal((findSession(done.state, 'Docs 2') as { session: Session }).session.id, 's_a')
})

test('a name another session has is refused, in any case, put away or not; the session itself and a draft do not count', () => {
  const s = state([session('s_a', 'Lead'), session('s_b', 'Docs'), session('s_old', 'Old', { archived: true }), session('s_draft', 'Draft', { draft: true })])
  assert.match(sessionNameTakenRefusal(s, 's_a', 'docs')!, /^oyakata: another session is named "Docs" already \(s_b\)/)
  assert.equal(sessionNameTakenRefusal(s, 's_b', 'Docs'), null)
  // One put away counts: a name is looked for among those too, so a second would not be told apart.
  assert.match(sessionNameTakenRefusal(s, 's_a', 'old')!, /another session is named "Old" already/)
  assert.equal(sessionNameTakenRefusal(s, 's_a', 'Draft'), null)
  assert.equal(sessionNameTakenRefusal(s, 's_a', 'Brand new'), null)
})

test('renaming a session by itself also refuses a name another has', () => {
  const s = state([session('s_a', 'Lead'), session('s_b', 'Docs')])
  const refused = applyCliRequest(s, 's_a', { kind: 'session-rename', name: 'Docs' }, 10)
  assert.equal(refused.reply.ok, false)
  assert.equal(refused.state, s)
  const done = applyCliRequest(s, 's_a', { kind: 'session-rename', name: 'Lead 2' }, 10)
  assert.equal(done.reply.message, 'Renamed the session to "Lead 2"')
  assert.equal(done.state.sessions[0]!.title, 'Lead 2')
})

test('the window renames the session the app found, and names the one changed', () => {
  const s = state([session('s_a', 'Lead'), session('s_b', 'Docs')])
  const done = applyCliRequest(s, 's_a', { kind: 'session-rename', name: 'Manual', session: 's_b' }, 10)
  assert.equal(done.reply.message, 'Renamed the session "Docs" to "Manual"')
  assert.deepEqual(done.state.sessions.map((x) => x.title), ['Lead', 'Manual'])
  assert.equal(done.state.sessions[1]!.titleSince, 10)
  const gone = applyCliRequest(s, 's_a', { kind: 'session-rename', name: 'Manual', session: 's_gone' }, 10)
  assert.equal(gone.reply.ok, false)
})

test('a session that runs commands unasked may not rename one that may do more', () => {
  const as = (id: string, permission: string): Session => session(id, id, { launch: { permission }, chosenPermission: permission })
  const unasked = as('s_a', 'bypassPermissions')
  const asking = as('s_b', 'default')
  const full = as('s_c', 'bypassPermissions')
  assert.equal(sessionSendPermission(asking, unasked, false, {}, 'rename'), null)
  assert.equal(sessionSendPermission(unasked, full, false, {}, 'rename'), null)
  const weak = as('s_d', 'auto')
  assert.match(sessionSendPermission(weak, full, false, {}, 'rename') ?? '', /so it cannot rename it$/)
})
