import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseState, type AppState, type Session } from './index.ts'
import { QUIET_SESSION_MS, sessionsBehindMore, setSessionFolded } from './sessionFold.ts'

const NOW = 1_800_000_000_000
const session = (id: string, extra: Partial<Session> = {}): Session =>
  ({ id, vendor: 'claude', cwd: '/work', title: id, createdAt: 1, ...extra }) as Session
const old = NOW - QUIET_SESSION_MS - 1
const waiting = () => 'not-started' as const
const behind = (sessions: Session[], statusOf: Parameters<typeof sessionsBehindMore>[1] = waiting) =>
  [...sessionsBehindMore(sessions, statusOf, NOW)].sort()

test('a week with no exchange puts a session behind "Show more"', () => {
  assert.deepEqual(behind([
    session('quiet', { lastActiveAt: old }),
    session('recent', { lastActiveAt: NOW - QUIET_SESSION_MS + 60_000 }),
    session('never'),
  ]), ['quiet'])
})

test('pinned, unread and busy sessions stay in the list', () => {
  const sessions = ['pinned', 'unread', 'working', 'background', 'approval', 'idle', 'resumed'].map((id) =>
    session(id, { lastActiveAt: old, ...(id === 'pinned' ? { pinned: true } : {}), ...(id === 'unread' ? { unread: true } : {}) }))
  const statusOf = (id: string) =>
    id === 'working' || id === 'background' ? id : id === 'approval' ? 'needs-approval' : id === 'resumed' ? 'running' : 'waiting'
  // 'running' has reported nothing since it was started: a week-old one is as quiet as any other.
  assert.deepEqual(behind(sessions, statusOf), ['idle', 'resumed'])
})

test('one put there by hand stays until something happens in it', () => {
  assert.deepEqual(behind([
    session('put', { lastActiveAt: NOW - 1000, foldedAt: NOW - 500 }),
    session('answered', { lastActiveAt: NOW - 100, foldedAt: NOW - 500 }),
    session('unused', { foldedAt: NOW - 500 }),
  ]), ['put', 'unused'])
})

test('a session with one under it that stays, stays too', () => {
  assert.deepEqual(behind([
    session('lead', { lastActiveAt: old }),
    session('helper', { lastActiveAt: NOW - 1000, startedById: 'lead', startedBy: 'lead' }),
    session('alone', { lastActiveAt: old }),
  ]), ['alone'])
})

test('the hand-made mark is saved, and taken off again', () => {
  const state = parseState({ version: 2, sessions: [session('a')], workbenches: [{ id: 'w', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'w' })!
  const put = setSessionFolded(state, 'a', NOW)
  assert.equal(put.sessions[0]!.foldedAt, NOW)
  assert.equal(parseState(JSON.parse(JSON.stringify(put)))!.sessions[0]!.foldedAt, NOW)
  const back: AppState = setSessionFolded(put, 'a', null)
  assert.equal('foldedAt' in back.sessions[0]!, false)
  assert.equal(setSessionFolded(back, 'a', null), back)
})
