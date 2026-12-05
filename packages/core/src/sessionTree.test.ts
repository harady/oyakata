import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSession, createInitialState, nestStartedSessions, parseState, savedState, setLaunchParent, setSessionsParent, setVendorSessionId, parentsInList } from './index.ts'

const s = (id: string, startedById?: string) => ({ id, ...(startedById ? { startedById } : {}) })
const order = (list: { session: { id: string }; depth: number }[]) => list.map((x) => `${'>'.repeat(x.depth)}${x.session.id}`).join(' ')

test('a session started by another is listed right under it, the rest in their order', () => {
  assert.equal(order(nestStartedSessions([s('a'), s('b'), s('c', 'a'), s('d', 'c'), s('e')])), 'a >c >>d b e')
  // Its parent is not in the list (another group, or gone): it stays where it is.
  assert.equal(order(nestStartedSessions([s('a'), s('c', 'x')])), 'a c')
  // Itself, or one another: none is lost.
  assert.equal(order(nestStartedSessions([s('a', 'a'), s('b', 'c'), s('c', 'b')])), 'a b >c')
})

test('a session launched from another conversation is listed under it when that one is in the list', () => {
  const v = (id: string, vendorSessionId?: string, launchedFrom?: string) => ({ id, ...(vendorSessionId ? { vendorSessionId } : {}), ...(launchedFrom ? { launchedFrom } : {}) })
  assert.equal(order(nestStartedSessions([v('a', 'va'), v('b'), v('c', 'vc', 'va'), v('d', undefined, 'vc')])), 'a >c >>d b')
  // Its parent conversation is not open here: it stays where it is.
  assert.equal(order(nestStartedSessions([v('a', 'va'), v('c', 'vc', 'vx')])), 'a c')
  // Started by one and launched from another: the one that started it wins.
  assert.equal(order(nestStartedSessions([v('a', 'va'), v('b', 'vb'), { ...v('c', 'vc', 'va'), startedById: 'b' }])), 'a b >c')
  const state = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' }).state
  const first = { ...state.sessions[0]!, vendorSessionId: '11111111-1111-4111-8111-111111111111' }
  const kept = parseState(savedState({ ...state, sessions: [{ ...first, launchedFrom: '22222222-2222-4222-8222-222222222222' }] }))!
  assert.equal(kept.sessions[0]?.launchedFrom, '22222222-2222-4222-8222-222222222222')
  assert.equal(parseState(savedState({ ...state, sessions: [{ ...first, launchedFrom: '../x' }] }))!.sessions[0]?.launchedFrom, undefined)
})

test('who started a session is kept with it, and only a plain ID is', () => {
  const state = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' }).state
  const first = state.sessions[0]!
  const kept = savedState({ ...state, sessions: [{ ...first, startedBy: 'Lead', startedById: 's_lead' }] })
  assert.equal(parseState(kept)!.sessions[0]?.startedById, 's_lead')
  const bad = savedState({ ...state, sessions: [{ ...first, startedBy: 'Lead', startedById: '../x' }] })
  assert.equal(parseState(bad)!.sessions[0]?.startedById, undefined)
})

test('an open conversation is told once where it was launched from, found or not', () => {
  const PARENT = '33333333-3333-4333-8333-333333333333'
  const made = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' }).state
  const id = made.sessions[0]!.id
  const state = { ...made, sessions: [{ ...made.sessions[0]!, vendorSessionId: '11111111-1111-4111-8111-111111111111' }] }
  const found = setLaunchParent(state, id, PARENT)
  assert.deepEqual([found.sessions[0]?.launchedFrom, found.sessions[0]?.launchChecked], [PARENT, true])
  // Never changed once searched; not found is kept as searched too, and a bad ID is not kept.
  assert.equal(setLaunchParent(found, id, '44444444-4444-4444-8444-444444444444'), found)
  const none = setLaunchParent(state, id, '')
  assert.deepEqual([none.sessions[0]?.launchedFrom, none.sessions[0]?.launchChecked], [undefined, true])
  assert.equal(setLaunchParent(state, id, '../x').sessions[0]?.launchedFrom, undefined)
  assert.equal(parseState(savedState(none))!.sessions[0]?.launchChecked, true)
  assert.equal(parseState(savedState(found))!.sessions[0]?.launchedFrom, PARENT)
})

test('a session put under another by hand beats who started it, and taking it out beats both', () => {
  const x = (id: string, more: object = {}) => ({ id, ...more })
  // By hand: under b although a started it.
  assert.equal(order(nestStartedSessions([x('a'), x('b'), x('c', { startedById: 'a', nestedUnder: 'b' })])), 'a b >c')
  // Taken out: flat although a started it, and although its conversation was launched from another.
  assert.equal(order(nestStartedSessions([x('a', { vendorSessionId: 'va' }), x('c', { startedById: 'a', launchedFrom: 'va', nestedUnder: '' })])), 'a c')
  // The one chosen is not in the list: back to where it would be.
  assert.equal(order(nestStartedSessions([x('a'), x('c', { startedById: 'a', nestedUnder: 'gone' })])), 'a >c')
  // A ring by hand loses none.
  assert.equal(order(nestStartedSessions([x('a', { nestedUnder: 'b' }), x('b', { nestedUnder: 'a' })])), 'a >b')
})

test('putting sessions under one is kept, never under themselves or their own, and is saved', () => {
  let state = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' }).state
  state = addSession(state, { vendor: 'claude', cwd: '/w' }).state
  state = addSession(state, { vendor: 'claude', cwd: '/w' }).state
  const [a, b, c] = state.sessions.map((s) => s.id) as [string, string, string]
  const under = setSessionsParent(state, [b, c], a)
  assert.deepEqual(under.sessions.map((s) => s.nestedUnder), [undefined, a, a])
  // Under its own child, or itself: unchanged for that one.
  const ring = setSessionsParent(under, [a, b], b)
  assert.deepEqual(ring.sessions.map((s) => s.nestedUnder), [undefined, a, a])
  assert.equal(setSessionsParent(under, [a], 'nowhere'), under)
  const out = setSessionsParent(under, [b], '')
  assert.equal(out.sessions[1]?.nestedUnder, '')
  assert.equal([...parentsInList(out.sessions)].map(([k, v]) => k + v).join(), c + a)
  assert.deepEqual(parseState(savedState(out))!.sessions.map((s) => s.nestedUnder), [undefined, '', a])
  assert.equal(parseState(savedState({ ...out, sessions: out.sessions.map((s) => ({ ...s, nestedUnder: '../x' })) }))!.sessions[0]?.nestedUnder, undefined)
})

test('a conversation launched from one its parent left (/clear, compact) is still listed under that parent', () => {
  const A = '11111111-1111-4111-8111-111111111111'
  const B = '22222222-2222-4222-8222-222222222222'
  const made = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' }).state
  const id = made.sessions[0]!.id
  const first = setVendorSessionId(made, id, A)
  const moved = setVendorSessionId(first, id, B)
  assert.equal(first.sessions[0]?.earlierVendorSessionIds, undefined)
  assert.deepEqual(moved.sessions[0]?.earlierVendorSessionIds, [A])
  // Setting the same one again changes nothing; going back to an earlier one does not list it twice.
  assert.equal(setVendorSessionId(moved, id, B), moved)
  assert.deepEqual(setVendorSessionId(moved, id, A).sessions[0]?.earlierVendorSessionIds, [B])
  const child = { id: 'child', launchedFrom: A }
  assert.equal(order(nestStartedSessions([child, moved.sessions[0]!])), `${id} >child`)
  // The conversation a session has now beats one another session once had.
  const other = { id: 'other', vendorSessionId: A }
  assert.equal(parentsInList([child, moved.sessions[0]!, other]).get('child'), 'other')
  assert.deepEqual(parseState(savedState(moved))!.sessions[0]?.earlierVendorSessionIds, [A])
  assert.equal(parseState(savedState({ ...moved, sessions: [{ ...moved.sessions[0]!, earlierVendorSessionIds: ['../x'] }] }))!.sessions[0]?.earlierVendorSessionIds, undefined)
})
