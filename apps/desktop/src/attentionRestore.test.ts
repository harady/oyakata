import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveSession, createInitialState, mobileSnapshot, parseState, phoneTurns, savedState, withAttentionMarks, yourTurnItems, type Session } from '@oyakata/core'
import { delegated, endAsKept, notePrompt, noteState, noteStatus, seen, sendPhoneLine, setUnread, startAttention, withAttention } from './main/attention.ts'

const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id, title: id, cwd: '/work', vendor: 'claude', createdAt: 1, lastActiveAt: 20, unread: true, ...extra,
})
const state = {
  ...createInitialState(),
  sessions: [
    session('helper', { askedByAgent: true }),
    session('worker', { vendor: 'codex', askedByAgent: true, startedById: 'helper' }),
    session('mine', { askedByAgent: true, personReply: true, yourTurnAt: 10 }),
    session('older', { yourTurnAt: 19 }),
    session('marked', { unreadForAgent: true, askedByAgent: true }),
    session('fresh', { vendor: 'codex', unread: undefined }),
    session('new', { unread: undefined }),
    session('steer', { unread: undefined, vendor: 'codex' }),
    session('away', { unread: undefined, personPending: true }),
    session('live', { unread: undefined, vendor: 'antigravity' }),
    session('host', { unread: undefined, vendor: 'antigravity' }),
    session('asking', { unread: undefined }),
    session('limited', { unread: undefined, limitEnded: true }),
  ],
}
const readBack = () => parseState(JSON.parse(JSON.stringify(savedState(withAttention(state)))))!
const stored = (id: string) => readBack().sessions.find((s) => s.id === id)!
const notices: string[] = []
startAttention({ looking: () => false, notify: (note) => notices.push(note.sessionId), sound: () => {}, changed: () => {}, language: () => 'en' })
noteState(state)

test('restoring an unread mark without a recipient does not turn it into an agent reply', () => {
  assert.equal(stored('worker').unreadForAgent, undefined)
  assert.equal(stored('marked').unreadForAgent, true)
  const both = session('both', { unreadForAgent: true, personReply: true })
  const conflict = { ...state, sessions: [...state.sessions, both] }
  const marks = { unread: [both.id], forAgent: [both.id], personReplies: [both.id], lastActive: {} }
  for (const read of [parseState(conflict)!, withAttentionMarks(conflict, marks)]) {
    const kept = read.sessions.find((s) => s.id === both.id)!
    assert.equal(kept.personReply, true)
    assert.equal(kept.unreadForAgent, undefined)
  }
  noteState(conflict)
  const restored = parseState(savedState(withAttention(conflict)))!.sessions.find((s) => s.id === both.id)!
  assert.equal(restored.personReply, true)
  assert.equal(restored.unreadForAgent, undefined)
  noteState(state)
})

test('a restored agent request with an older unread mark stays bold but out of both turn lists', () => {
  const restored = readBack()
  const waiting = () => 'waiting' as const
  const ids = (list: Session[]) => list.map((s) => s.id)
  assert.deepEqual(ids(restored.sessions.filter((s) => s.unread)), ['helper', 'worker', 'mine', 'older', 'marked'])
  assert.deepEqual(ids(yourTurnItems(restored, waiting).map((item) => item.session)), ['mine'])
  assert.deepEqual(phoneTurns(mobileSnapshot(restored, waiting, 'en').sessions).map((s) => s.id), ['mine'])
  assert.ok(yourTurnItems(restored, (id) => id === 'helper' ? 'needs-approval' : 'waiting').some((item) => item.session.id === 'helper'))
})

function checkLists(id: string, expected: boolean) {
  const state = readBack()
  const waiting = () => 'waiting' as const
  assert.equal(yourTurnItems(state, waiting).some((item) => item.session.id === id), expected)
  assert.equal(phoneTurns(mobileSnapshot(state, waiting, 'en').sessions).some((item) => item.id === id), expected)
}

test('two steering requests during automatic work can be refused in either order', () => {
  const id = 'steer'
  for (const order of [[0, 1], [1, 0]]) {
    for (const first of [false, true]) {
      for (const second of [false, true]) {
        delegated.asked(id)
        noteStatus(id, 'waiting', 'working')
        const reject = [notePrompt(id, 'composer')!, notePrompt(id, 'phone')!]
        const accepted = [first, second]
        for (const i of order) {
          if (!accepted[i]) reject[i]!()
        }
        assert.equal(stored(id).personPending === true, first || second)
        assert.equal(stored(id).askedByAgent === true, !first && !second)
        noteStatus(id, 'working', 'waiting')
        checkLists(id, first || second)
        seen([id])
      }
    }
  }
})

test('the host finished while the app was closed, then receives mail after reconnecting', () => {
  noteStatus('away', 'not-started', 'waiting')
  assert.equal(stored('away').personPending, undefined)
  checkLists('away', true)
  seen(['away'])
  notePrompt('away', 'mail')
  noteStatus('away', 'waiting', 'working')
  noteStatus('away', 'working', 'waiting')
  checkLists('away', false)
})

test('only successful phone lines to live and retained terminals claim the reply', () => {
  const writes: string[] = []
  const live = { write: (data: string) => writes.push('live:' + data) }
  const found = (id: string, data: string) => !!writes.push(id + ':' + data)
  assert.equal(sendPhoneLine('host', 'lost', undefined, () => false), false)
  assert.equal(stored('host').personPending, undefined)
  assert.equal(sendPhoneLine('live', 'one', live, found), true)
  assert.equal(sendPhoneLine('host', 'two', undefined, found), true)
  assert.deepEqual(writes, ['live:one\r', 'host:two\r'])
  for (const id of ['live', 'host']) {
    noteStatus(id, 'not-started', 'waiting')
    assert.equal(stored(id).personPending, true)
    noteStatus(id, 'working', 'waiting')
    checkLists(id, true)
    seen([id])
  }
})

test('reconnecting to a waiting session does not move it to the time of the restart', () => {
  noteStatus('older', 'not-started', 'waiting')
  assert.equal(stored('older').lastActiveAt, 20)
  noteStatus('older', 'running', 'waiting')
  assert.equal(stored('older').lastActiveAt, 20)
  noteStatus('older', 'waiting', 'working')
  assert.ok(stored('older').lastActiveAt! > 20)
})

test('taking up a session that still asks does not move it to the time of the restart', () => {
  noteStatus('asking', 'not-started', 'needs-approval')
  assert.equal(stored('asking').lastActiveAt, 20)
  // Asked while the app is here, it is news.
  noteStatus('asking', 'needs-approval', 'working')
  const lastActive = stored('asking').lastActiveAt!
  assert.ok(lastActive > 20)
  noteStatus('asking', 'working', 'needs-approval')
  assert.ok(stored('asking').lastActiveAt! >= lastActive)
})

test('a turn the usage limit stopped is still said to be so after a restart, till the next one', () => {
  assert.equal(stored('limited').limitEnded, true)
  assert.equal(endAsKept('limited', 'waiting', 'failed'), 'limit')
  // Told more than once, as a host does while it is taken up.
  assert.equal(endAsKept('limited', 'waiting', undefined), undefined)
  assert.equal(endAsKept('limited', 'waiting', 'failed'), 'limit')
  assert.equal(stored('limited').limitEnded, true)
  endAsKept('limited', 'working', undefined)
  assert.equal(stored('limited').limitEnded, undefined)
  assert.equal(endAsKept('limited', 'waiting', 'failed'), 'failed')
  assert.equal(endAsKept('limited', 'waiting', 'limit'), 'limit')
  assert.equal(stored('limited').limitEnded, true)
  assert.equal(archiveSession(readBack(), 'limited').sessions.find((s) => s.id === 'limited')!.limitEnded, undefined)
})

test('a turn the person stopped is kept idle, marks nothing unread and tells nobody', () => {
  const told = notices.length
  notePrompt('new', 'composer')
  noteStatus('new', 'running', 'working')
  const end = endAsKept('new', 'waiting', undefined, true)
  assert.equal(end, 'stopped')
  noteStatus('new', 'working', 'waiting', undefined, end)
  assert.equal(stored('new').unread, undefined)
  assert.equal(stored('new').yourTurnAt, undefined)
  assert.equal(notices.length, told)
  // Still so after a restart, and on a phone, until the session does something else.
  assert.equal(stored('new').turnStopped, true)
  assert.equal(endAsKept('new', 'waiting', undefined), 'stopped')
  const phone = mobileSnapshot(readBack(), () => 'waiting', 'en', undefined, undefined, () => end).sessions.find((s) => s.id === 'new')!
  assert.equal(phone.status, 'running')
  assert.equal(phone.turnEnd, undefined)
  assert.equal(endAsKept('new', 'working', undefined), undefined)
  assert.equal(stored('new').turnStopped, undefined)
  // A turn that failed says why, and is not one they stopped.
  assert.equal(endAsKept('new', 'waiting', 'failed', true), 'failed')
  assert.equal(stored('new').turnStopped, undefined)
})

test('a delegated finish corrects a pre-existing unread mark with no answer to the person', () => {
  delegated.asked('older')
  noteStatus('older', 'working', 'waiting')
  assert.equal(stored('older').unreadForAgent, true)
  assert.equal(stored('older').yourTurnAt, undefined)
  assert.ok(!notices.includes('older'))
})

test('starting a session for an agent marks it for the caller even before the first reply', () => {
  setUnread('new', true, true)
  assert.equal(stored('new').unreadForAgent, true)
  notePrompt('new', 'session-new')
  noteStatus('new', 'working', 'waiting')
  assert.equal(stored('new').unreadForAgent, true)
  notePrompt('new', 'composer')
  noteStatus('new', 'working', 'waiting')
  assert.ok(stored('new').yourTurnAt)
  assert.equal(stored('new').unreadForAgent, undefined)
})

test('a real answer and a manual unread mark survive later delegated work', () => {
  setUnread('marked', true)
  notePrompt('fresh', 'composer')
  noteStatus('fresh', 'working', 'waiting')
  const end = stored('fresh').yourTurnAt
  assert.ok(end)
  for (const id of ['mine', 'marked', 'fresh']) {
    delegated.asked(id)
    noteStatus(id, 'working', 'waiting')
    assert.equal(stored(id).unreadForAgent, undefined)
    assert.equal(stored(id).unread, true)
  }
  assert.equal(stored('mine').yourTurnAt, 10)
  assert.equal(stored('fresh').yourTurnAt, end)
  assert.equal(stored('marked').yourTurnAt, 20, 'marking unread keeps its place in the list')
})
