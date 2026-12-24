import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeWorkbench, addWorkbench, panesOf, paneHolding, shellBeside, tabsOf, updateLayout, setPaneSession, type AppState, type Session } from '@oyakata/core'
import { choiceOfNth, showTogether, togetherLayout } from './renderer/src/togetherLayout.ts'

const session = (id: string): Session => ({ id, vendor: 'claude', cwd: '/shop', title: id, createdAt: 1 })
/** One workbench with one pane, where the page of `first` is a tab beside a session. */
function before(): AppState {
  const start = addWorkbench({ sessions: [session('old'), session('first')], workbenches: [], activeWorkbenchId: '' } as unknown as AppState, 'Main')
  return updateLayout(start, start.workbenches[0]!.id, () => ({ kind: 'pane', id: 'p', sessionId: 'first', tabs: ['old', 'first'] }))
}

test('up to three go in one row, more in two', () => {
  for (const [n, rows] of [[2, [2]], [3, [3]], [4, [2, 2]], [5, [3, 2]], [6, [3, 3]]] as const) {
    const ids = Array.from({ length: n }, (_, i) => `s${i}`)
    const layout = togetherLayout(ids)
    assert.deepEqual(panesOf(layout).map((p) => p.sessionId), ids)
    assert.equal(layout.kind, 'split')
    if (layout.kind !== 'split') return
    assert.equal(layout.direction, rows.length > 1 ? 'column' : 'row')
    if (rows.length > 1) assert.deepEqual(layout.children.map((c) => panesOf(c).length), rows)
  }
})

test('a name typed for the worktree is numbered for the others, and none is made up', () => {
  assert.equal(choiceOfNth({ name: 'more', from: 'main' }, 0)?.name, 'more')
  assert.deepEqual(choiceOfNth({ name: 'more', from: 'main' }, 2), { name: 'more-3', from: 'main' })
  assert.deepEqual(choiceOfNth({ name: '', from: 'main' }, 1), { name: '', from: 'main' })
})

test('they are shown on a workbench of their own, and the pane the page was in keeps its other tabs', () => {
  const workbench = { id: 'wb_new', name: 'Show more', layout: togetherLayout(['first', 'second']) }
  const after = showTogether(before(), 'first', [session('second')], workbench)
  assert.equal(activeWorkbench(after).id, 'wb_new')
  assert.deepEqual(panesOf(activeWorkbench(after).layout).map((p) => p.sessionId), ['first', 'second'])
  assert.deepEqual(panesOf(after.workbenches[0]!.layout).flatMap(tabsOf), ['old'])
  assert.ok(after.sessions.some((s) => s.id === 'second'))
})

test('the shell of the setup command comes along behind the first, and the pane it had goes', () => {
  const setup = shellBeside(before(), 'first', { id: 'setup' })!.state
  assert.equal(panesOf(setup.workbenches[0]!.layout).length, 2)
  const after = showTogether(setup, 'first', [session('second')], { id: 'wb_new', name: 'Show more', layout: togetherLayout(['first', 'second']) }, 'setup')
  assert.equal(panesOf(after.workbenches[0]!.layout).length, 1)
  const pane = paneHolding(activeWorkbench(after).layout, 'first')!
  assert.equal(pane.sessionId, 'first')
  assert.deepEqual(tabsOf(pane), ['first', 'setup'])
  // Not there yet: nothing is shown for it.
  assert.equal(tabsOf(paneHolding(activeWorkbench(showTogether(before(), 'first', [], { id: 'wb_new', name: 'x', layout: togetherLayout(['first']) }, 'setup')).layout, 'first')!).length, 1)
})
