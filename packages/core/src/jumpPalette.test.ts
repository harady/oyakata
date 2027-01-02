import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jumpItems, jumpWorkbenches, pane, type AppState, type Session, type SessionStatus } from './index.ts'

const session = (id: string, title: string, lastActiveAt: number, extra: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: `/work/${id}-folder`, title, createdAt: 0, lastActiveAt, ...extra })

const state: AppState = {
  version: 2,
  sessions: [
    session('a', 'Fix the login', 10),
    session('b', 'Write the docs', 30),
    session('c', 'Refactor api', 20, { vendor: 'codex' }),
    session('d', 'Idle one', 40),
    session('e', 'Draft', 50, { draft: true }),
  ],
  workbenches: [
    { id: 'w1', name: 'Main', layout: pane('a') },
    { id: 'w2', name: 'Docs', layout: pane('b') },
  ],
  activeWorkbenchId: 'w1',
}
const statuses: Record<string, SessionStatus> = { a: 'running', b: 'waiting', c: 'needs-approval', d: 'running' }
const statusOf = (id: string) => statuses[id] ?? 'not-started'

test('with nothing typed, what needs the user comes first, then what is done; the idle session in view is left out', () => {
  const items = jumpItems(state, statusOf, '', 'a')
  assert.deepEqual(items.map((i) => i.session.id), ['c', 'b', 'd'])
  assert.deepEqual([items[1]?.workbenchId, items[1]?.workbenchName], ['w2', 'Docs'])
  assert.equal(items[0]?.workbenchId, null)
})

test('typing finds sessions by title, agent or folder; title matches first', () => {
  assert.deepEqual(jumpItems(state, statusOf, 'docs', null).map((i) => i.session.id), ['b'])
  assert.deepEqual(jumpItems(state, statusOf, 'codex', null).map((i) => i.session.id), ['c'])
  assert.deepEqual(jumpItems(state, statusOf, 'a-folder', null).map((i) => i.session.id), ['a'])
  // Claude is shown as "Claude"; its program's name finds it too.
  assert.deepEqual(jumpItems(state, statusOf, 'claude code', null).map((i) => i.session.id).sort(), ['a', 'b', 'd'])
  // Drafts are never listed.
  assert.deepEqual(jumpItems(state, statusOf, 'draft', null), [])
})

test('equivalent spellings find session titles, folders, branches and pull request titles', () => {
  const path = '/work/cafe\u0301'
  const sessions = [
    session('a', 'Caf\u00e9', 1),
    session('b', 'Docs', 2, { cwd: path }),
    session('c', 'Code', 3, { worktree: { root: '/work', path: '/work/c-folder', branch: 'fix/cafe\u0301' } }),
    session('d', 'Review', 4),
  ]
  const pr = (s: Session) => s.id === 'd' ? { number: 12, title: 'Update cafe\u0301' } : undefined
  for (const query of ['caf\u00e9', 'Cafe\u0301']) {
    assert.deepEqual(jumpItems({ ...state, sessions }, statusOf, query, null, pr).map((i) => i.session.id), ['a', 'd', 'c', 'b'])
  }
})

test('an exact pull request number finds its session without matching longer numbers', () => {
  const pullNumbers: Record<string, number> = { a: 42, b: 420, e: 42 }
  const items = jumpItems(state, statusOf, ' #42 ', null, (item) => pullNumbers[item.id] ? { number: pullNumbers[item.id]! } : undefined)
  assert.deepEqual(items.map((i) => [i.session.id, i.pullRequestNumber]), [['a', 42]])
})

test('a pull request is also found by its number without # and by words of its title, after title matches', () => {
  const pulls: Record<string, { number: number; title?: string }> = {
    a: { number: 42, title: 'Retry the token refresh' },
    b: { number: 7 },
    c: { number: 420, title: 'Docs for the API' },
  }
  const pullRequestOf = (item: Session) => pulls[item.id]
  assert.deepEqual(jumpItems(state, statusOf, '42', null, pullRequestOf).map((i) => i.session.id), ['a'])
  assert.deepEqual(jumpItems(state, statusOf, 'token refresh', null, pullRequestOf).map((i) => [i.session.id, i.pullRequestTitle]),
    [['a', 'Retry the token refresh']])
  // A session titled with the words comes before one whose pull request has them.
  assert.deepEqual(jumpItems(state, statusOf, 'docs', null, pullRequestOf).map((i) => i.session.id), ['b', 'c'])
  // Drafts stay out, whatever their pull request.
  assert.ok(!jumpItems(state, statusOf, 'draft', null, () => ({ number: 1, title: 'Draft' })).some((i) => i.session.id === 'e'))
  // A session with no pull request is not found by the word for a missing number.
  assert.deepEqual(jumpItems(state, statusOf, 'undefined', null, pullRequestOf), [])
})

test('a workbench is found by its name, also asleep or behind "Show more"; the one in view comes last', () => {
  const many: AppState = {
    ...state,
    workbenches: [
      { id: 'w1', name: 'Shop front', layout: pane('a') },
      { id: 'w2', name: 'Shop orders', layout: pane('b'), asleep: true },
      { id: 'w3', name: 'Shop pages', layout: pane('c'), foldedAt: 5 },
      { id: 'w4', name: 'Shop helper', layout: pane('d') },
      { id: 'w5', name: 'Docs', layout: pane(null) },
    ],
  }
  const found = (query: string) => jumpWorkbenches(many, query, new Set(['w4'])).map((w) => w.id)
  assert.deepEqual(found(' shop '), ['w2', 'w3', 'w1'])
  assert.deepEqual(found('docs'), ['w5'])
  assert.deepEqual(found(''), [])
  assert.deepEqual(found('elsewhere'), [])
})

test('one whose agent ended in the middle of a turn ranks with the done ones until it is looked at', () => {
  const ended = { unread: true, personReply: true, endedMidway: true } as const
  const sessions = [
    session('done', 'Done', 10),
    session('busy', 'Working', 40),
    session('cut', 'Cut off', 20, ended),
    session('seen', 'Seen', 30),
  ]
  const now: Record<string, SessionStatus> = { done: 'waiting', busy: 'working', cut: 'exited', seen: 'exited' }
  const order = (list: Session[]) => jumpItems({ ...state, sessions: list }, (id) => now[id]!, '', null).map((i) => i.session.id)
  assert.deepEqual(order(sessions), ['cut', 'done', 'busy', 'seen'])
  // Looked at: both marks are gone, and it is among the rest again.
  assert.deepEqual(order(sessions.map((s) => s.id === 'cut' ? session('cut', 'Cut off', 20) : s)), ['done', 'busy', 'seen', 'cut'])
})
