import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatItem, SentMessage, Session, SessionStatus } from '@oyakata/core'
import { chatOnPage, lookAtKept, settleKept, type KeptParts } from './renderer/src/sentBefore.ts'

const user = (id: string, text: string): ChatItem => ({ kind: 'user', id, text, images: [] })
const card = (text: string, more: Partial<SentMessage> = {}): SentMessage => ({ id: 1, text, before: [], kept: true, ...more })

test('kept from before, a message is not delivered or gone, and one sent since still waits', () => {
  const items = [user('u1', 'read it')]
  assert.deepEqual(settleKept([card('read it'), card('not read', { id: 2 }), { id: 3, text: 'just sent', before: [] }], items), [
    card('not read', { id: 2, lost: true }),
    { id: 3, text: 'just sent', before: [] },
  ])
})

test('an earlier message of the same words is not taken for it, and a command is told of never', () => {
  assert.deepEqual(settleKept([card('continue', { before: ['u1'] }), card('/compact', { id: 2 })], [user('u1', 'continue')]), [card('continue', { before: ['u1'], lost: true })])
})

const session = (id: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: '/work', title: id, createdAt: 1, ...more }) as Session

function world(sessions: Session[], cards: Record<string, SentMessage[]>, items: Record<string, ChatItem[] | null>, runs: string[] = []) {
  const read: string[] = []
  const unread: string[] = []
  let heard = (_id: string, _status: SessionStatus): void => {}
  const parts: KeptParts = {
    sessions: () => sessions,
    running: async (id) => runs.includes(id),
    read: async (s) => (read.push(s.id), items[s.id] ?? null),
    waits: () => false,
    statusOf: () => 'working',
    onStatus: (listener) => { heard = listener },
    markUnread: (id) => unread.push(id),
    kept: {
      ids: () => Object.keys(cards).filter((id) => cards[id]?.some((c) => !c.lost)),
      cards: (id) => cards[id] ?? [],
      keep: (id, list) => { cards[id] = [...list] },
    },
  }
  return { parts, read, unread, cards, say: (id: string, status: SessionStatus) => heard(id, status) }
}

test('only sessions something was kept for are read, and only one with something not delivered is marked', async () => {
  const w = world([session('a_lost'), session('a_read'), session('a_none'), session('a_told')],
    { a_lost: [card('not read')], a_read: [card('read it')], a_told: [card('old', { lost: true })] },
    { a_lost: [], a_read: [user('u1', 'read it')] })
  await lookAtKept(w.parts, Promise.resolve(true))
  assert.deepEqual(w.read, ['a_lost', 'a_read'])
  assert.deepEqual(w.unread, ['a_lost'])
  assert.equal(w.cards.a_lost?.[0]?.lost, true)
  assert.equal(w.cards.a_read?.length, 0)
})

test('left alone: a chat on the page, an archived session, one that cannot be read, and those of another window', async () => {
  const off = chatOnPage('b_shown')
  const cards = () => ({ b_shown: [card('x')], b_archived: [card('x')], b_away: [card('x')] })
  const all = [session('b_shown'), session('b_archived', { archived: true }), session('b_away')]
  const w = world(all, cards(), { b_shown: [], b_archived: [], b_away: null })
  await lookAtKept(w.parts, Promise.resolve(true))
  assert.deepEqual(w.read, ['b_away'])
  assert.equal(w.unread.length, 0)
  assert.equal(w.cards.b_away?.[0]?.lost, undefined)
  const other = world(all, cards(), {})
  await lookAtKept(other.parts, Promise.resolve(false))
  assert.equal(other.read.length, 0)
  off()
})

test('an agent that ran on is looked at once it has been at rest for a while', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const w = world([session('c_on')], { c_on: [card('not read')] }, { c_on: [] }, ['c_on'])
  await lookAtKept(w.parts, Promise.resolve(true))
  t.mock.timers.tick(60_000)
  assert.equal(w.read.length, 0)
  w.say('c_on', 'waiting')
  t.mock.timers.tick(4000)
  w.say('c_on', 'working')
  t.mock.timers.tick(60_000)
  assert.equal(w.read.length, 0)
  w.say('c_on', 'waiting')
  t.mock.timers.tick(8000)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(w.unread, ['c_on'])
})

test('an agent on another machine, not reached as the page opens, is not taken for one that ended', async () => {
  for (const cwd of ['wsl://Ubuntu/home/me/work', 'ssh://dev-box/home/me/work']) {
    const w = world([session('d_far', { cwd })], { d_far: [card('has it')] }, { d_far: [] })
    await lookAtKept(w.parts, Promise.resolve(true))
    assert.equal(w.read.length, 0, cwd)
    assert.equal(w.cards.d_far?.[0]?.lost, undefined, cwd)
  }
})
