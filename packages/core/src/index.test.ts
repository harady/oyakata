import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  addWorkbench,
  assignPane,
  createInitialState,
  parseState,
  removeSession,
  removeWorkbench,
  resizeGrid,
  setActiveWorkbench,
  workbenchesShowing,
} from './index.ts'

test('a new session lands in the first empty pane of the active workbench', () => {
  const s0 = createInitialState()
  const { state, session } = addSession(s0, { vendor: 'claude', cwd: '/work/api' })
  assert.equal(state.workbenches[0]!.layout.panes[0], session.id)
  assert.equal(session.title, 'Claude Code · api')
})

test('the grid grows when every pane is full', () => {
  let state = createInitialState()
  for (let i = 0; i < 3; i++) state = addSession(state, { vendor: 'shell', cwd: `/w/${i}` }).state
  const layout = state.workbenches[0]!.layout
  assert.equal(layout.cols * layout.rows, 4)
  assert.equal(layout.panes.filter(Boolean).length, 3)
})

test('one session can appear in several workbenches, but once per workbench', () => {
  let state = createInitialState()
  const first = state.workbenches[0]!.id
  const added = addSession(state, { vendor: 'codex', cwd: '/w/a' })
  state = addWorkbench(added.state, 'Review')
  const second = state.activeWorkbenchId
  state = assignPane(state, second, 0, added.session.id)
  state = assignPane(state, second, 1, added.session.id)
  const panes = state.workbenches.find((w) => w.id === second)!.layout.panes
  assert.deepEqual(panes, [null, added.session.id])
  assert.deepEqual(workbenchesShowing(state, added.session.id), ['Main', 'Review'])
  assert.equal(setActiveWorkbench(state, first).activeWorkbenchId, first)
})

test('removing a session clears it from every workbench', () => {
  const { state, session } = addSession(createInitialState(), { vendor: 'grok', cwd: '/w' })
  const next = removeSession(state, session.id)
  assert.equal(next.sessions.length, 0)
  assert.ok(next.workbenches.every((w) => !w.layout.panes.includes(session.id)))
})

test('the last workbench cannot be removed', () => {
  const state = createInitialState()
  assert.equal(removeWorkbench(state, state.activeWorkbenchId), state)
})

test('shrinking the grid keeps the placed sessions in order', () => {
  const layout = { cols: 2, rows: 2, panes: [null, 'a', 'b', null] }
  assert.deepEqual(resizeGrid(layout, 2, 1).panes, ['a', 'b'])
})

test('parseState drops panes that point at unknown sessions', () => {
  const state = createInitialState()
  const raw = JSON.parse(JSON.stringify(state))
  raw.workbenches[0].layout.panes[0] = 'ghost'
  assert.equal(parseState(raw)!.workbenches[0]!.layout.panes[0], null)
  assert.equal(parseState({ version: 2 }), null)
})
