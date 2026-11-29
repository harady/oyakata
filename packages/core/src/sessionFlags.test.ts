import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  archiveSession,
  attentionFrom,
  findPane,
  groupSessions,
  listedSessions,
  pane,
  parseState,
  setPaneSession,
  setSessionPinned,
  setSessionUnread,
  unarchiveSession,
  unreadCount,
  withAttentionMarks,
  type AppState,
  type Session,
} from './index.ts'

const session = (id: string, at: number, extra: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: '/work/app', title: id, createdAt: at, lastActiveAt: at, ...extra })

function stateWith(...sessions: Session[]): AppState {
  const p = pane('a')
  return {
    version: 2,
    sessions,
    workbenches: [{ id: 'w1', name: 'Main', layout: setPaneSession(p, p.id, 'b') }],
    activeWorkbenchId: 'w1',
  }
}

test('a pinned session stays at the top of its group, whatever the order', () => {
  const state = setSessionPinned(stateWith(session('a', 1), session('b', 2), session('c', 3)), 'a', true)
  const groups = groupSessions(state.sessions, { groupBy: 'folder', sortBy: 'updated', ascending: false }, { platform: 'linux', statusOf: () => 'running', startOfToday: 0 })
  assert.deepEqual(groups[0]?.sessions.map((s) => s.id), ['a', 'c', 'b'])
  assert.equal(setSessionPinned(state, 'a', false).sessions[0]?.pinned, undefined)
})

test('unread is counted for the taskbar, and archiving puts a session away from every workbench', () => {
  let state = stateWith(session('a', 1), session('b', 2), session('c', 3))
  state = setSessionUnread(setSessionUnread(state, 'a', true), 'b', true)
  assert.equal(unreadCount(state), 2)
  state = archiveSession(setSessionPinned(state, 'b', true), 'b')
  const b = state.sessions.find((s) => s.id === 'b')!
  assert.deepEqual([b.archived, b.pinned, b.unread], [true, undefined, undefined])
  assert.equal(unreadCount(state), 1)
  // Out of the pane that held it; the other tab stays.
  const held = findPane(state.workbenches[0]!.layout, (state.workbenches[0]!.layout as { id: string }).id)!
  assert.equal(held.sessionId, 'a')
  assert.deepEqual(listedSessions(state.sessions).archived.map((s) => s.id), ['b'])
  // Put away, it is not marked unread again; brought back, it is listed.
  assert.equal(setSessionUnread(state, 'b', true).sessions.find((s) => s.id === 'b')!.unread, undefined)
  assert.deepEqual(listedSessions(unarchiveSession(state, 'b').sessions).listed.map((s) => s.id), ['a', 'b', 'c'])
})

test('an archived session is in no workbench, even one an older version put it back in', () => {
  const saved = JSON.parse(JSON.stringify(stateWith(session('a', 1), session('b', 2, { archived: true }))))
  const state = parseState(saved)!
  const layout = state.workbenches[0]!.layout as { sessionId: string | null; tabs?: string[] }
  assert.deepEqual([layout.sessionId, layout.tabs], ['a', undefined])
  assert.equal(state.sessions.find((s) => s.id === 'b')?.archived, true)
})

test('the flags are kept across a restart, and only as true', () => {
  const saved = JSON.parse(JSON.stringify(setSessionPinned(setSessionUnread(stateWith(session('a', 1), session('b', 2, { archived: true })), 'a', true), 'a', true)))
  saved.sessions[1].pinned = 'yes'
  const state = parseState(saved)!
  assert.deepEqual(
    state.sessions.map((s) => [s.pinned, s.unread, s.archived]),
    [
      [true, true, undefined],
      [undefined, undefined, true],
    ],
  )
})

test('both notifications are on until turned off, and only off is stored', async () => {
  const { notifies, parseSettings, updateSettings, createInitialState } = await import('./index.ts')
  assert.equal(notifies(undefined, 'finished'), true)
  const off = updateSettings(createInitialState(), { notifyFinished: false })
  assert.deepEqual([notifies(off.settings, 'finished'), notifies(off.settings, 'needs-you')], [false, true])
  assert.equal(parseSettings(JSON.parse(JSON.stringify(off.settings))).notifyFinished, false)
  assert.equal('notifyFinished' in updateSettings(off, { notifyFinished: true }).settings!, false)
})

test('finishing a turn and asking for the user call for the user; other changes do not', () => {
  assert.equal(attentionFrom('working', 'waiting'), 'finished')
  assert.equal(attentionFrom('working', 'quiet'), 'finished')
  assert.equal(attentionFrom('working', 'needs-approval'), 'needs-you')
  assert.equal(attentionFrom('running', 'needs-approval'), 'needs-you')
  assert.equal(attentionFrom('needs-approval', 'needs-approval'), null)
  assert.equal(attentionFrom('needs-approval', 'working'), null)
  assert.equal(attentionFrom('running', 'waiting'), null)
  assert.equal(attentionFrom('working', 'exited'), null)
  // A turn that leaves work going on in the background has not finished: the agent carries on.
  assert.equal(attentionFrom('working', 'background'), null)
  assert.equal(attentionFrom('background', 'working'), null)
})

test('the marks kept apart from the state decide which sessions are unread and when each was last active', () => {
  const base = stateWith(session('a', 1, { unread: true }), session('b', 2), session('c', 3, { archived: true }))
  const next = withAttentionMarks(base, { unread: ['b', 'c'], lastActive: { a: 10 } })
  assert.deepEqual(
    next.sessions.map((s) => [s.id, s.unread === true, s.lastActiveAt]),
    [
      ['a', false, 10],
      ['b', true, 2],
      ['c', false, 3],
    ],
  )
  assert.equal(withAttentionMarks(next, { unread: ['b'], lastActive: { a: 10 } }), next)
})
