import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AppState, Session } from './index.ts'
import type { SessionStatus } from './status.ts'
import { mobileSnapshot } from './mobile.ts'
import { isPersonsTurn, phoneTurns, yourTurnItems } from './yourTurn.ts'

const session = (id: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', title: id, cwd: '/work/api', createdAt: 1, ...more }) as Session

const stateOf = (sessions: Session[]): AppState => ({ sessions, workbenches: [], activeWorkbenchId: '' }) as unknown as AppState

test('a question waits whether read or not; a finished turn only until it is looked at', () => {
  assert.equal(isPersonsTurn('needs-approval', false), true)
  assert.equal(isPersonsTurn('waiting', true), true)
  assert.equal(isPersonsTurn('quiet', true), true)
  assert.equal(isPersonsTurn('waiting', false), false)
  for (const status of ['working', 'background', 'running', 'exited', 'not-started'] as const) assert.equal(isPersonsTurn(status, true), false)
})

test('lists the longest waiting first, leaving out shells, drafts, archived sessions and those at work', () => {
  const statuses: Record<string, SessionStatus> = { late: 'waiting', early: 'needs-approval', busy: 'working', shell: 'waiting', draft: 'waiting', away: 'waiting', read: 'waiting' }
  const state = stateOf([
    session('late', { unread: true, lastActiveAt: 30 }),
    session('early', { lastActiveAt: 10 }),
    session('busy', { unread: true, lastActiveAt: 5 }),
    session('shell', { vendor: 'shell', unread: true, lastActiveAt: 1 }),
    session('draft', { draft: true, unread: true }),
    session('away', { archived: true, unread: true }),
    session('read', { lastActiveAt: 2 }),
  ])
  assert.deepEqual(yourTurnItems(state, (id) => statuses[id] ?? 'not-started').map((i) => [i.session.id, i.since]), [['early', 10], ['late', 30]])
})

test('a phone lists the same ones, in the same order', () => {
  const statuses: Record<string, SessionStatus> = { late: 'waiting', early: 'needs-approval', shell: 'waiting', read: 'waiting' }
  const state = stateOf([session('late', { unread: true, lastActiveAt: 30 }), session('early', { lastActiveAt: 10 }), session('shell', { vendor: 'shell', unread: true }), session('read')])
  const snapshot = mobileSnapshot(state, (id) => statuses[id] ?? 'not-started', 'en')
  assert.deepEqual(phoneTurns(snapshot.sessions).map((s) => [s.id, s.since]), [['early', 10], ['late', 30]])
})
