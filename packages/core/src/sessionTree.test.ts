import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSession, createInitialState, nestStartedSessions, parseState, savedState } from './index.ts'

const s = (id: string, startedById?: string) => ({ id, ...(startedById ? { startedById } : {}) })
const order = (list: { session: { id: string }; depth: number }[]) => list.map((x) => `${'>'.repeat(x.depth)}${x.session.id}`).join(' ')

test('a session started by another is listed right under it, the rest in their order', () => {
  assert.equal(order(nestStartedSessions([s('a'), s('b'), s('c', 'a'), s('d', 'c'), s('e')])), 'a >c >>d b e')
  // Its parent is not in the list (another group, or gone): it stays where it is.
  assert.equal(order(nestStartedSessions([s('a'), s('c', 'x')])), 'a c')
  // Itself, or one another: none is lost.
  assert.equal(order(nestStartedSessions([s('a', 'a'), s('b', 'c'), s('c', 'b')])), 'a b >c')
})

test('who started a session is kept with it, and only a plain ID is', () => {
  const state = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' }).state
  const first = state.sessions[0]!
  const kept = savedState({ ...state, sessions: [{ ...first, startedBy: 'Lead', startedById: 's_lead' }] })
  assert.equal(parseState(kept)!.sessions[0]?.startedById, 's_lead')
  const bad = savedState({ ...state, sessions: [{ ...first, startedBy: 'Lead', startedById: '../x' }] })
  assert.equal(parseState(bad)!.sessions[0]?.startedById, undefined)
})
