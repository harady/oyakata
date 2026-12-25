import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AppState, Session } from './index.ts'
import type { SessionStatus } from './status.ts'
import { mobileSnapshot, type MobileSession } from './mobile.ts'
import { isPersonsTurn, phoneMayMarkRead, phoneStatus, phoneTurns, statusWithReply, yourTurnItems } from './yourTurn.ts'

const session = (id: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', title: id, cwd: '/work/api', createdAt: 1, ...more }) as Session

const stateOf = (sessions: Session[]): AppState => ({ sessions, workbenches: [], activeWorkbenchId: '' }) as unknown as AppState

test('a question waits whether read or not; a finished turn only until it is looked at', () => {
  assert.equal(isPersonsTurn('needs-approval', false), true)
  assert.equal(isPersonsTurn('waiting', true), true)
  assert.equal(isPersonsTurn('quiet', true), true)
  assert.equal(isPersonsTurn('waiting', false), false)
  // A turn another agent asked for is not the person's; a question is, whoever asked.
  assert.equal(isPersonsTurn('waiting', true, true), false)
  assert.equal(isPersonsTurn('needs-approval', true, true), true)
  for (const status of ['working', 'background', 'running', 'not-started'] as const) assert.equal(isPersonsTurn(status, true), false)
  // Its agent ended before it gave its answer.
  assert.deepEqual([isPersonsTurn('exited', true), isPersonsTurn('exited', false), isPersonsTurn('exited', true, true)], [true, false, false])
})

test('one whose agent ended in the middle of its turn says so until it is started again', () => {
  const ended = session('ended', { unread: true, personReply: true, endedMidway: true, lastActiveAt: 5 })
  assert.equal(statusWithReply(ended, 'not-started'), 'exited')
  assert.equal(statusWithReply(ended, 'running'), 'waiting')
  assert.equal(statusWithReply(ended, 'working'), 'working')
  const [row] = mobileSnapshot(stateOf([ended]), () => 'not-started', 'en').sessions
  assert.deepEqual([row!.status, row!.replyWaits, row!.endedMidway], ['exited', undefined, true])
  assert.deepEqual(phoneTurns([row!]).length, 1)
})

test('lists the longest waiting first, leaving out shells, drafts, archived sessions and those at work', () => {
  const statuses: Record<string, SessionStatus> = { late: 'waiting', early: 'needs-approval', busy: 'working', shell: 'waiting', draft: 'waiting', away: 'waiting', read: 'waiting' }
  const state = stateOf([
    session('late', { unread: true, personReply: true, lastActiveAt: 30 }),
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
  const state = stateOf([session('late', { unread: true, personReply: true, lastActiveAt: 30 }), session('early', { lastActiveAt: 10 }), session('shell', { vendor: 'shell', unread: true }), session('read')])
  const snapshot = mobileSnapshot(state, (id) => statuses[id] ?? 'not-started', 'en')
  assert.deepEqual(phoneTurns(snapshot.sessions).map((s) => [s.id, s.since]), [['early', 10], ['late', 30]])
})

test('a turn another agent asked for is left out, here and on a phone', () => {
  const statuses: Record<string, SessionStatus> = { mine: 'waiting', theirs: 'waiting', asking: 'needs-approval' }
  const state = stateOf([
    session('mine', { unread: true, personReply: true, lastActiveAt: 10 }),
    session('theirs', { unread: true, unreadForAgent: true, lastActiveAt: 5 }),
    session('asking', { unread: true, unreadForAgent: true, lastActiveAt: 20 }),
  ])
  const statusOf = (id: string) => statuses[id] ?? 'not-started'
  assert.deepEqual(yourTurnItems(state, statusOf).map((i) => i.session.id), ['mine', 'asking'])
  assert.deepEqual(phoneTurns(mobileSnapshot(state, statusOf, 'en').sessions).map((s) => s.id), ['mine', 'asking'])
})

test('an unread answer still waits once its agent was started again, here and on a phone', () => {
  const sessions = [
    session('answered', { unread: true, personReply: true, yourTurnAt: 10 }),
    // It was asking when the computer went off: nobody is there to be answered any more.
    session('asked', { unread: true }),
    session('theirs', { unread: true, unreadForAgent: true }),
    session('read'),
    session('shell', { vendor: 'shell', unread: true, personReply: true }),
  ]
  const shown = (id: string, status: SessionStatus) => statusWithReply(sessions.find((s) => s.id === id)!, status)
  for (const status of ['running', 'not-started'] as const) assert.deepEqual(sessions.map((s) => shown(s.id, status)), ['waiting', status, status, status, status])
  // Answered since, with that turn cut off: it has not finished.
  assert.equal(statusWithReply({ ...sessions[0]!, personPending: true }, 'running'), 'running')
  // At work again, it is not the person's turn; one that stopped is left as it is.
  for (const status of ['working', 'background', 'needs-approval', 'exited'] as const) assert.equal(shown('answered', status), status)
  const state = stateOf(sessions)
  assert.deepEqual(yourTurnItems(state, (id) => shown(id, 'running')).map((i) => [i.session.id, i.since]), [['answered', 10]])
  assert.deepEqual(phoneTurns(mobileSnapshot(state, () => 'running', 'en').sessions).map((s) => [s.id, s.since]), [['answered', 10]])
  // A phone is told what the agent does all the same: it starts one that is not started before it sends to it.
  assert.deepEqual(mobileSnapshot(state, () => 'not-started', 'en').sessions.map((s) => [s.id, s.status, phoneStatus(s)]).find(([id]) => id === 'answered'), ['answered', 'not-started', 'waiting'])
  // Put to sleep, it stays out of the way until its workbench wakes, unless another that is awake shows it.
  const bench = (asleep: boolean) => ({ layout: { kind: 'pane' as const, id: 'p', sessionId: 'answered', tabs: ['answered'] }, asleep })
  assert.equal(statusWithReply(sessions[0]!, 'not-started', [bench(true)]), 'not-started')
  assert.equal(statusWithReply(sessions[0]!, 'not-started', [bench(true), bench(false)]), 'waiting')
  assert.equal(statusWithReply(sessions[0]!, 'running', [bench(true)]), 'waiting')
})

test('a phone marks only the finished turn it was shown as read', () => {
  const row = (id: string, status: SessionStatus, more: Partial<MobileSession> = {}): MobileSession => ({ id, title: id, vendor: 'claude', agent: 'Claude', folder: 'app', status, unread: true, since: 10, hasChat: true, ...more })
  const sessions = [row('done', 'waiting'), row('asks', 'needs-approval'), row('works', 'working'), row('read', 'waiting', { unread: false }), row('agents', 'waiting', { forAgent: true })]
  assert.equal(phoneMayMarkRead(sessions, 'done', 10), true)
  assert.equal(phoneMayMarkRead(sessions, 'done', 9), false, 'it has answered anew since')
  for (const id of ['asks', 'works', 'read', 'agents', 'nothing']) assert.equal(phoneMayMarkRead(sessions, id, 10), false, id)
})

test('"Your turn" goes by when the person\'s own turn ended, not by what came after; a question by when it was asked', () => {
  const state = stateOf([session('desk', { unread: true, personReply: true, lastActiveAt: 30, yourTurnAt: 10 }), session('other', { unread: true, personReply: true, lastActiveAt: 20 }), session('asks', { unread: true, lastActiveAt: 40, yourTurnAt: 5 })])
  const statusOf = (id: string) => (id === 'asks' ? 'needs-approval' as const : 'waiting' as const)
  const expected = [['desk', 10], ['other', 20], ['asks', 40]]
  assert.deepEqual(yourTurnItems(state, statusOf).map((i) => [i.session.id, i.since]), expected)
  assert.deepEqual(phoneTurns(mobileSnapshot(state, statusOf, 'en').sessions).map((s) => [s.id, s.since]), expected)
})

