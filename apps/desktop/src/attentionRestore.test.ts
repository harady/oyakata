import assert from 'node:assert/strict'
import test from 'node:test'
import { createInitialState, mobileSnapshot, parseState, phoneTurns, savedState, yourTurnItems, type Session } from '@oyakata/core'
import { delegated, noteState, noteStatus, setUnread, startAttention, withAttention } from './main/attention.ts'

const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id, title: id, cwd: '/work', vendor: 'claude', createdAt: 1, lastActiveAt: 20, unread: true, ...extra,
})
const state = {
  ...createInitialState(),
  sessions: [
    session('helper', { askedByAgent: true }),
    session('worker', { vendor: 'codex', askedByAgent: true, startedById: 'helper' }),
    session('mine', { askedByAgent: true, yourTurnAt: 10 }),
    session('older'),
    session('marked', { unreadForAgent: true, askedByAgent: true }),
    session('fresh', { vendor: 'codex', unread: undefined }),
    session('new', { unread: undefined }),
  ],
}
const readBack = () => parseState(JSON.parse(JSON.stringify(savedState(withAttention(state)))))!
const stored = (id: string) => readBack().sessions.find((s) => s.id === id)!
const notices: string[] = []
startAttention({ looking: () => false, notify: (note) => notices.push(note.sessionId), sound: () => {}, changed: () => {}, language: () => 'en' })
noteState(state)

test('a restored agent request with an older unread mark stays bold but out of both turn lists', () => {
  const restored = readBack()
  const waiting = () => 'waiting' as const
  const ids = (list: Session[]) => list.map((s) => s.id)
  assert.deepEqual(ids(restored.sessions.filter((s) => s.unread)), ['helper', 'worker', 'mine', 'older', 'marked'])
  assert.deepEqual(ids(yourTurnItems(restored, waiting).map((item) => item.session)), ['mine', 'older'])
  assert.deepEqual(phoneTurns(mobileSnapshot(restored, waiting, 'en').sessions).map((s) => s.id), ['mine', 'older'])
  assert.ok(yourTurnItems(restored, (id) => id === 'helper' ? 'needs-approval' : 'waiting').some((item) => item.session.id === 'helper'))
})

test('reconnecting to a waiting session does not move it to the time of the restart', () => {
  noteStatus('older', 'not-started', 'waiting', true)
  assert.equal(stored('older').lastActiveAt, 20)
  noteStatus('older', 'running', 'waiting', true)
  assert.equal(stored('older').lastActiveAt, 20)
  noteStatus('older', 'waiting', 'working', true)
  assert.ok(stored('older').lastActiveAt! > 20)
})

test('a delegated finish corrects a pre-existing unread mark with no answer to the person', () => {
  delegated.asked('older')
  noteStatus('older', 'working', 'waiting', true)
  assert.equal(stored('older').unreadForAgent, true)
  assert.equal(stored('older').yourTurnAt, undefined)
  assert.ok(!notices.includes('older'))
})

test('starting a session for an agent marks it for the caller even before the first reply', () => {
  setUnread('new', true, true)
  assert.equal(stored('new').unreadForAgent, true)
  delegated.asked('new', 1)
  delegated.personPrompted('new')
  noteStatus('new', 'working', 'waiting', true)
  assert.equal(stored('new').unreadForAgent, true)
  delegated.personPrompted('new')
  noteStatus('new', 'working', 'waiting', true)
  assert.ok(stored('new').yourTurnAt)
  assert.equal(stored('new').unreadForAgent, undefined)
})

test('a real answer and a manual unread mark survive later delegated work', () => {
  setUnread('marked', true)
  noteStatus('fresh', 'working', 'waiting', true)
  const end = stored('fresh').yourTurnAt
  assert.ok(end)
  for (const id of ['mine', 'marked', 'fresh']) {
    delegated.asked(id)
    noteStatus(id, 'working', 'waiting', true)
    assert.equal(stored(id).unreadForAgent, undefined)
    assert.equal(stored(id).unread, true)
  }
  assert.equal(stored('mine').yourTurnAt, 10)
  assert.equal(stored('fresh').yourTurnAt, end)
  assert.equal(stored('marked').yourTurnAt, 20, 'marking unread keeps its place in the list')
})
