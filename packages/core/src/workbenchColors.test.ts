import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addWorkbench, createInitialState, nextWorkbenchColor, parseState, savedState, setWorkbenchColor, WORKBENCH_COLORS, withWorkbenchColors, type WorkbenchColor } from './index.ts'

test('a workbench takes the first colour no other has, and goes round after all are taken', () => {
  let state = createInitialState()
  assert.equal(state.workbenches[0]?.color, 'orange')
  state = addWorkbench(addWorkbench(state, 'B'), 'C')
  assert.deepEqual(state.workbenches.map((w) => w.color), ['orange', 'violet', 'green'])
  // One closed leaves its colour free for the next, the others keep theirs.
  const without = { ...state, workbenches: [state.workbenches[0]!, state.workbenches[2]!] }
  assert.equal(addWorkbench(without, 'D').workbenches[2]?.color, 'violet')
  assert.equal(nextWorkbenchColor(WORKBENCH_COLORS.map((color) => ({ color }))), 'orange')
})

test('the menu changes it, and an older save without colours gets them in order', () => {
  const state = addWorkbench(createInitialState(), 'B')
  const changed = setWorkbenchColor(state, state.workbenches[1]!.id, 'teal')
  assert.equal(changed.workbenches[1]?.color, 'teal')
  assert.equal(setWorkbenchColor(state, 'nope', 'teal'), state)
  const plain = state.workbenches.map(({ color: _c, ...w }) => w)
  assert.deepEqual(withWorkbenchColors(plain as { color?: WorkbenchColor }[]).map((w) => w.color), ['orange', 'violet'])
  // Saved and read back; a colour that is not one of ours is replaced by a free one.
  const back = parseState(savedState(changed))!
  assert.deepEqual(back.workbenches.map((w) => w.color), ['orange', 'teal'])
  const odd = savedState(changed) as unknown as { workbenches: { color?: unknown }[] }
  odd.workbenches[1]!.color = '#ff0000'
  assert.equal(parseState(odd)!.workbenches[1]?.color, 'violet')
})
