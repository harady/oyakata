import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  archiveSession,
  createInitialState,
  mobileDeviceName,
  mobileSnapshot,
  parseSettings,
  setSessionUnread,
  tailscaleCallerAllowed,
  updateSettings,
  type AppState,
} from './index.ts'

test('the phone lists the sessions not put away, last active first, with what it can show', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Docs' }).state
  state = addSession(state, { vendor: 'shell', cwd: '/work/web', title: 'Build' }).state
  state = addSession(state, { vendor: 'codex', cwd: '/work/api', title: 'Old' }).state
  const [docs, build, old] = state.sessions
  state = { ...state, sessions: state.sessions.map((s) => ({ ...s, lastActiveAt: s.id === build!.id ? 300 : s.id === docs!.id ? 200 : 100 })) }
  state = setSessionUnread(state, docs!.id, true)
  state = archiveSession(state, old!.id)
  const snap = mobileSnapshot(state, (id) => (id === docs!.id ? 'needs-approval' : 'running'), 'ja')
  assert.equal(snap.language, 'ja')
  assert.deepEqual(
    snap.sessions.map((s) => [s.title, s.agent, s.folder, s.status, s.unread, s.hasChat]),
    [
      ['Build', 'Shell', 'web', 'running', false, false],
      ['Docs', 'Claude', 'app', 'needs-approval', true, true],
    ],
  )
})

test('the phone is opened only when asked, and so kept', () => {
  let state: AppState = createInitialState()
  assert.equal(state.settings?.mobile, undefined)
  state = updateSettings(state, { mobile: true })
  assert.equal(state.settings?.mobile, true)
  assert.equal(parseSettings(JSON.parse(JSON.stringify(state.settings))).mobile, true)
  state = updateSettings(state, { mobile: false })
  assert.equal(state.settings?.mobile, undefined)
  assert.equal(parseSettings({ mobile: 'yes' }).mobile, undefined)
})

test('through Tailscale, only the person this computer belongs to is let in', () => {
  // Not through Tailscale: from this computer itself.
  assert.equal(tailscaleCallerAllowed(undefined, null), true)
  assert.equal(tailscaleCallerAllowed('me@example.com', 'Me@Example.com'), true)
  assert.equal(tailscaleCallerAllowed('friend@example.com', 'me@example.com'), false)
  // The owner not known: no one through Tailscale.
  assert.equal(tailscaleCallerAllowed('me@example.com', null), false)
})

test('a paired phone is named in one short line', () => {
  assert.equal(mobileDeviceName('  iPhone\n Safari  '), 'iPhone Safari')
  assert.equal(mobileDeviceName(''), 'Phone')
  assert.equal(mobileDeviceName(42), 'Phone')
  assert.equal(mobileDeviceName('x'.repeat(100)).length, 60)
})
