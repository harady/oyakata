import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  addWorkbench,
  arrangeGrid,
  createInitialState,
  panesOf,
  parseState,
  removeSession,
  removeWorkbench,
  sessionsInLayout,
  setActiveWorkbench,
  setPaneSession,
  updateLayout,
  workbenchesShowing,
} from './index.ts'

const panes = (state: ReturnType<typeof createInitialState>, i = 0) =>
  panesOf(state.workbenches[i]!.layout).map((p) => p.sessionId)

test('a new session lands in the first empty pane of the active workbench', () => {
  const s0 = createInitialState()
  const { state, session } = addSession(s0, { vendor: 'claude', cwd: '/work/api' })
  assert.deepEqual(panes(state), [session.id, null])
  assert.equal(session.title, 'Claude Code · api')
})

test('when every pane is full, a new pane opens beside the largest one', () => {
  let state = createInitialState()
  for (let i = 0; i < 3; i++) state = addSession(state, { vendor: 'shell', cwd: `/w/${i}` }).state
  assert.equal(panesOf(state.workbenches[0]!.layout).length, 3)
  assert.equal(sessionsInLayout(state.workbenches[0]!.layout).length, 3)
})

test('one session can appear in several workbenches, but once per workbench', () => {
  let state = createInitialState()
  const first = state.workbenches[0]!.id
  const added = addSession(state, { vendor: 'codex', cwd: '/w/a' })
  state = addWorkbench(added.state, 'Review')
  const second = state.activeWorkbenchId
  const [p0, p1] = panesOf(state.workbenches[1]!.layout)
  state = updateLayout(state, second, (l) => setPaneSession(l, p0!.id, added.session.id))
  state = updateLayout(state, second, (l) => setPaneSession(l, p1!.id, added.session.id))
  assert.deepEqual(panes(state, 1), [null, added.session.id])
  assert.deepEqual(workbenchesShowing(state, added.session.id), ['Main', 'Review'])
  assert.equal(setActiveWorkbench(state, first).activeWorkbenchId, first)
})

test('removing a session clears it from every workbench but keeps the panes', () => {
  const { state, session } = addSession(createInitialState(), { vendor: 'grok', cwd: '/w' })
  const next = removeSession(state, session.id)
  assert.equal(next.sessions.length, 0)
  assert.deepEqual(panes(next), [null, null])
})

test('the last workbench cannot be removed', () => {
  const state = createInitialState()
  assert.equal(removeWorkbench(state, state.activeWorkbenchId), state)
})

test('arranging as a grid keeps the shown sessions in order', () => {
  let state = createInitialState()
  for (let i = 0; i < 3; i++) state = addSession(state, { vendor: 'shell', cwd: `/w/${i}` }).state
  const shown = sessionsInLayout(state.workbenches[0]!.layout)
  const grid = arrangeGrid(state, state.activeWorkbenchId, 2, 2)
  assert.deepEqual(panes(grid), [...shown, null])
  assert.deepEqual(panes(arrangeGrid(state, state.activeWorkbenchId, 2, 1)), shown.slice(0, 2))
})

test('parseState drops panes that point at unknown sessions', () => {
  const state = createInitialState()
  const raw = JSON.parse(JSON.stringify(state))
  raw.workbenches[0].layout.children[0].sessionId = 'ghost'
  assert.deepEqual(panes(parseState(raw)!), [null, null])
  assert.equal(parseState({ version: 3 }), null)
})

test('parseState converts the fixed grids saved by earlier versions', () => {
  const raw = {
    version: 1,
    sessions: [
      { id: 's_a', vendor: 'shell', cwd: '/a', title: 'a', createdAt: 1 },
      { id: 's_b', vendor: 'shell', cwd: '/b', title: 'b', createdAt: 2 },
    ],
    workbenches: [{ id: 'wb_1', name: 'Main', layout: { cols: 2, rows: 2, panes: ['s_a', null, 'ghost', 's_b'] } }],
    activeWorkbenchId: 'wb_1',
  }
  const state = parseState(raw)!
  assert.equal(state.version, 2)
  assert.deepEqual(panes(state), ['s_a', null, null, 's_b'])
  const root = state.workbenches[0]!.layout
  assert.equal(root.kind === 'split' && root.direction, 'column')
})

test('parseState replaces a broken layout with an empty one', () => {
  const state = JSON.parse(JSON.stringify(createInitialState()))
  state.workbenches[0].layout = { kind: 'split', id: 'x', direction: 'row', children: [] }
  assert.deepEqual(panes(parseState(state)!), [null, null])
  const dup = JSON.parse(JSON.stringify(createInitialState()))
  dup.workbenches[0].layout.children[1].id = dup.workbenches[0].layout.children[0].id
  assert.deepEqual(panes(parseState(dup)!), [null, null])
})
