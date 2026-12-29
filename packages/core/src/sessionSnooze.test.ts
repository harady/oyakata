import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archiveSession, cleanSnooze, createInitialState, parseState, putBehindMore, returnDueSessions, savedState, sessionsBehindMore, setSessionFolded, snoozeDue, snoozeTimes, type AppState, type Session } from './index.ts'

const HOUR = 60 * 60 * 1000
const NOW = new Date(2026, 5, 10, 12, 0).getTime()

function withSession(more: Partial<Session> = {}): AppState {
  const session = { id: 's1', vendor: 'claude', cwd: '/work/web', title: 'Web', createdAt: NOW - HOUR, lastActiveAt: NOW - HOUR, ...more } as Session
  return { ...createInitialState(), sessions: [session] }
}
const only = (state: AppState) => state.sessions[0]!
const behind = (state: AppState, now: number) => sessionsBehindMore(state.sessions, () => 'quiet', now).has('s1')

test('put away until a time, it is behind "Show more" until that time is dealt with', () => {
  const state = setSessionFolded(withSession(), 's1', NOW, NOW + HOUR)
  assert.deepEqual(only(state).snooze, { at: NOW, until: NOW + HOUR })
  assert.equal(only(state).foldedAt, undefined)
  assert.equal(behind(state, NOW), true)
  assert.equal(returnDueSessions(state, NOW + HOUR - 1).state, state)
})

test('it comes back once, unread, and not again when the clock is put back', () => {
  const state = setSessionFolded(withSession(), 's1', NOW, NOW + HOUR)
  const due = returnDueSessions(state, NOW + HOUR)
  assert.deepEqual(due.unread, ['s1'])
  assert.equal(only(due.state).snooze, undefined)
  assert.equal(behind(due.state, NOW + HOUR), false)
  for (const later of [NOW, NOW + 2 * HOUR]) {
    const again = returnDueSessions(due.state, later)
    assert.equal(again.state, due.state)
    assert.deepEqual(again.unread, [])
  }
})

test('a time long past, as after the app was closed or the computer asleep, is dealt with at once', () => {
  const state = setSessionFolded(withSession(), 's1', NOW, NOW + HOUR)
  assert.deepEqual(returnDueSessions(state, NOW + 30 * 24 * HOUR).unread, ['s1'])
})

test('one something happened in came back then: its time is only taken off', () => {
  const state = setSessionFolded(withSession(), 's1', NOW, NOW + HOUR)
  const active = { ...state, sessions: [{ ...only(state), lastActiveAt: NOW + 1 }] }
  assert.equal(putBehindMore(only(active)), false)
  const due = returnDueSessions(active, NOW + HOUR)
  assert.deepEqual(due.unread, [])
  assert.equal(only(due.state).snooze, undefined)
})

test('bringing it back, folding it without a time, and archiving it each forget the time', () => {
  const state = setSessionFolded(withSession(), 's1', NOW, NOW + HOUR)
  assert.equal(only(setSessionFolded(state, 's1', null)).snooze, undefined)
  assert.equal(only(setSessionFolded(state, 's1', NOW)).snooze, undefined)
  assert.equal(only(setSessionFolded(state, 's1', NOW)).foldedAt, NOW)
  assert.equal(only(archiveSession(state, 's1', NOW)).snooze, undefined)
})

test('the time is kept through a save, and a broken one is dropped', () => {
  const state = setSessionFolded(withSession(), 's1', NOW, NOW + HOUR)
  assert.deepEqual(only(parseState(JSON.parse(JSON.stringify(savedState(state))))!).snooze, { at: NOW, until: NOW + HOUR })
  for (const broken of [{}, { at: 'x', until: 1 }, { at: 1 }, { at: 1, until: Infinity }, null]) assert.equal(cleanSnooze(broken), undefined)
})

test('"tomorrow" and "next Monday" are 9:00 by the local clock, across a change of summer time', () => {
  const zone = process.env['TZ']
  process.env['TZ'] = 'America/New_York'
  try {
    // Clocks go forward on 8 March 2026 and back on 1 November 2026.
    for (const [month, day, next] of [[2, 7, 8], [9, 31, 1]] as const) {
      const { tomorrow } = snoozeTimes(new Date(2026, month, day, 12, 0).getTime())
      assert.equal(new Date(tomorrow).getDate(), next)
      assert.equal(new Date(tomorrow).getHours(), 9)
    }
    // From a Sunday, a Monday and a Saturday: always the Monday to come.
    for (const [day, monday] of [[1, 2], [2, 9], [7, 9]] as const) {
      const at = new Date(snoozeTimes(new Date(2026, 2, day, 23, 30).getTime()).monday)
      assert.deepEqual([at.getDate(), at.getDay(), at.getHours()], [monday, 1, 9])
    }
  } finally {
    if (zone === undefined) delete process.env['TZ']
    else process.env['TZ'] = zone
  }
})

test('a look at the saved state tells whether any time has come', () => {
  const saved = (until: unknown) => ({ sessions: [{ id: 'a' }, { id: 'b', snooze: { at: 1, until } }] })
  assert.equal(snoozeDue(saved(100), 100), true)
  assert.equal(snoozeDue(saved(101), 100), false)
  assert.equal(snoozeDue(saved('100'), 100), false)
  assert.equal(snoozeDue(undefined, 100), false)
})
