import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSession, addWorkbenchApart, archiveSession, canUndoTabMove, closeTab, createInitialState, dropSession, dropTabFrom, gridLayout, lookAtWorkbench, moveTab, moveTabToWorkbench, pane, paneHolding, panesOf, setPaneSession, setTabPinned, setWorkbenchFolded, setWorkbenchGroup, sleepWorkbench, splitPane, tabMoveTargets, tabsOf, tabStacked, canUnstackTab, activateTab, undoTabMove, unstackTab, updateLayout, type AppState, type LayoutNode } from './index.ts'

/** Main: One and Two as tabs of a pane, Three alone in the pane beside it. Bugs: Four in its only pane. */
function two(): { state: AppState; ids: string[]; main: string; first: string; second: string } {
  let state = createInitialState()
  const main = state.activeWorkbenchId
  const ids: string[] = []
  for (const title of ['One', 'Two', 'Three', 'Four']) {
    const added = addSession(state, { vendor: 'claude', cwd: '/work', title })
    state = added.state
    ids.push(added.session.id)
  }
  let layout: LayoutNode = gridLayout(2, 1)
  const [first, second] = panesOf(layout).map((p) => p.id) as [string, string]
  layout = setPaneSession(setPaneSession(setPaneSession(layout, first, ids[0]!), first, ids[1]!), second, ids[2]!)
  state = updateLayout(addWorkbenchApart(state, 'Bugs', 'bugs'), main, () => layout)
  return { state: updateLayout(state, 'bugs', () => pane(ids[3]!)), ids, main, first, second }
}
const layoutOf = (state: AppState, id: string) => state.workbenches.find((w) => w.id === id)!.layout
const held = (state: AppState, id: string) => panesOf(layoutOf(state, id)).map((p) => tabsOf(p))

test('a tab moves to a pane beside the largest one of the other workbench, and the one shown stays', () => {
  const { state, ids, main } = two()
  const { state: moved, move } = moveTabToWorkbench(state, ids[1]!, { id: 'bugs' })!
  assert.equal(moved.activeWorkbenchId, main)
  assert.deepEqual(held(moved, main), [[ids[0]], [ids[2]]])
  assert.deepEqual(held(moved, 'bugs'), [[ids[3]], [ids[1]]])
  assert.equal(move.to.name, 'Bugs')
  assert.equal(moved.sessions, state.sessions)
  const back = undoTabMove(moved, move)
  assert.deepEqual(back, state, 'undone, all is as it was')
  assert.equal(canUndoTabMove(back, move), false)
})

test('it takes an empty pane there, which is there again after Undo', () => {
  const { state, ids } = two()
  const empty = updateLayout(state, 'bugs', (l) => splitPane(l, panesOf(l)[0]!.id, 'right').layout)
  const { state: moved, move } = moveTabToWorkbench(empty, ids[1]!, { id: 'bugs' })!
  assert.deepEqual(held(moved, 'bugs'), [[ids[3]], [ids[1]]])
  assert.deepEqual(undoTabMove(moved, move), empty)
})

test('with no room for another pane it is a tab of the pane last used there', () => {
  const { state, ids } = two()
  let wide = updateLayout(state, 'bugs', (l) => splitPane(l, panesOf(l)[0]!.id, 'right', ids[0]!).layout)
  const last = panesOf(layoutOf(wide, 'bugs'))[1]!.id
  wide = { ...wide, workbenches: wide.workbenches.map((w) => (w.id === 'bugs' ? { ...w, focusedPaneId: last } : w)) }
  const small = moveTabToWorkbench(wide, ids[1]!, { id: 'bugs' }, { width: 500, height: 270 })!
  assert.deepEqual(held(small.state, 'bugs'), [[ids[3]], [ids[0], ids[1]]])
  assert.deepEqual(undoTabMove(small.state, small.move), wide)
  assert.equal(held(moveTabToWorkbench(wide, ids[1]!, { id: 'bugs' }, { width: 1400, height: 900 })!.state, 'bugs').length, 3)
})

test('one that is there already only leaves the workbench shown', () => {
  const { state, ids, main } = two()
  const both = updateLayout(state, 'bugs', (l) => splitPane(l, panesOf(l)[0]!.id, 'right', ids[1]!).layout)
  const { state: moved, move } = moveTabToWorkbench(both, ids[1]!, { id: 'bugs' })!
  assert.equal(move.already, true)
  assert.equal(layoutOf(moved, 'bugs'), layoutOf(both, 'bugs'))
  assert.deepEqual(held(moved, main), [[ids[0]], [ids[2]]])
  assert.deepEqual(undoTabMove(moved, move), both)
})

test('the last tab leaves an empty pane, and a new workbench holds only the tab', () => {
  const { state, ids, main } = two()
  const single = updateLayout(state, main, () => pane(ids[1]!))
  const { state: moved, move } = moveTabToWorkbench(single, ids[1]!, { name: 'Workbench 3', id: 'new' })!
  assert.deepEqual(held(moved, main), [[]])
  assert.deepEqual(held(moved, 'new'), [[ids[1]]])
  assert.equal(moved.activeWorkbenchId, main)
  assert.deepEqual(undoTabMove(moved, move), single, 'the new one goes away')
  const looked = undoTabMove({ ...moved, activeWorkbenchId: 'new' }, move)
  assert.equal(looked.activeWorkbenchId, main, 'also when it is the one shown by then')
  const used = updateLayout(moved, 'new', (l) => splitPane(l, panesOf(l)[0]!.id, 'right', ids[2]!).layout)
  assert.deepEqual(held(undoTabMove(used, move), 'new'), [[ids[2]]], 'unless something else is in it')
})

test('Undo takes only the tab back when the workbenches have changed since', () => {
  const { state, ids, main, first, second } = two()
  const alone = moveTabToWorkbench(updateLayout(state, main, (l) => setTabPinned(l, second, ids[2]!, true)), ids[2]!, { id: 'bugs' })!
  assert.ok(paneHolding(layoutOf(alone.state, 'bugs'), ids[2]!)!.pinnedTabs?.includes(ids[2]!), 'it stays pinned')
  let changed = updateLayout(alone.state, main, (l) => closeTab(l, first, ids[0]!))
  changed = updateLayout(changed, 'bugs', (l) => setPaneSession(l, panesOf(l)[0]!.id, ids[0]!))
  const back = undoTabMove(changed, alone.move)
  assert.deepEqual(held(back, main), [[ids[1]], [ids[2]]], 'in a pane of its own again, where that was')
  assert.ok(paneHolding(layoutOf(back, main), ids[2]!)!.pinnedTabs?.includes(ids[2]!))
  assert.deepEqual(held(back, 'bugs'), [[ids[3], ids[0]]])
})

test('nothing to undo once the session is archived, or its workbench is gone or asleep', () => {
  const { state, ids, main } = two()
  const { state: moved, move } = moveTabToWorkbench(state, ids[1]!, { id: 'bugs' })!
  assert.equal(canUndoTabMove(moved, move), true)
  assert.equal(canUndoTabMove(archiveSession(moved, ids[1]!, 1), move), false)
  assert.equal(canUndoTabMove({ ...moved, workbenches: moved.workbenches.filter((w) => w.id !== main) }, move), false)
  const asleep = sleepWorkbench(moved, main)
  assert.equal(canUndoTabMove(asleep, move), false)
  assert.equal(undoTabMove(asleep, move), asleep)
})

test('it does not move to where it is, to a sleeping workbench or to one that is gone', () => {
  const { state, ids, main } = two()
  assert.equal(moveTabToWorkbench(state, ids[1]!, { id: main }), null)
  assert.equal(moveTabToWorkbench(state, ids[1]!, { id: 'gone' }), null)
  assert.equal(moveTabToWorkbench(sleepWorkbench(state, 'bugs'), ids[1]!, { id: 'bugs' }), null)
  assert.equal(moveTabToWorkbench(state, ids[3]!, { id: 'bugs' }), null, 'nor one that is not shown here')
})

test('the list has the order of the sidebar, without those asleep and those left out', () => {
  let { state, ids, main } = two()
  for (const id of ['docs', 'nap', 'bot', 'quiet']) state = addWorkbenchApart(state, id, id)
  state = setWorkbenchFolded(sleepWorkbench(setWorkbenchGroup(state, 'bugs', 'Later'), 'nap'), 'quiet', 1)
  const list = tabMoveTargets(state, ids[3]!, new Set(['bot']))
  assert.deepEqual(list.map((w) => w.id), [main, 'docs', 'bugs', 'quiet'])
  assert.deepEqual(list.map((w) => w.here), [true, false, false, false])
  assert.deepEqual(list.map((w) => w.holds), [false, false, true, false])
})

test('a tab dragged to another workbench is where it is dropped, and that one is switched to', () => {
  const { state, ids, main, first } = two()
  const pinned = updateLayout(state, main, (l) => setTabPinned(l, first, ids[1]!, true))
  const looking = lookAtWorkbench(pinned, 'bugs')
  assert.equal(looking.activeWorkbenchId, 'bugs')
  assert.equal(looking.workbenches, pinned.workbenches, 'only looked at: its last use is not noted')
  assert.deepEqual(lookAtWorkbench(looking, main), pinned, 'and going back leaves no trace')
  const target = panesOf(layoutOf(state, 'bugs'))[0]!.id
  const { state: dropped, move } = dropTabFrom(looking, main, ids[1]!, (l) => moveTab(l, ids[1]!, target, 0))!
  assert.deepEqual(held(dropped, 'bugs'), [[ids[1], ids[3]]])
  assert.deepEqual(held(dropped, main), [[ids[0]], [ids[2]]])
  assert.ok(paneHolding(layoutOf(dropped, 'bugs'), ids[1]!)!.pinnedTabs?.includes(ids[1]!))
  assert.equal(dropped.activeWorkbenchId, 'bugs')
  const used = (id: string) => dropped.workbenches.find((w) => w.id === id)!.usedAt!
  assert.ok(used('bugs') > used(main))
  const back = undoTabMove(dropped, move)
  assert.deepEqual([layoutOf(back, main), layoutOf(back, 'bugs')], [layoutOf(pinned, main), layoutOf(pinned, 'bugs')])
})

test('one dragged to a workbench that has it already moves there, and Undo puts both back', () => {
  const { state, ids, main } = two()
  const both = updateLayout(state, 'bugs', (l) => splitPane(l, panesOf(l)[0]!.id, 'right', ids[1]!).layout)
  const target = panesOf(layoutOf(both, 'bugs'))[0]!.id
  const { state: dropped, move } = dropTabFrom(lookAtWorkbench(both, 'bugs'), main, ids[1]!, (l) => dropSession(l, ids[1]!, target, 'center'))!
  assert.deepEqual(held(dropped, 'bugs'), [[ids[3], ids[1]]])
  assert.deepEqual(held(dropped, main), [[ids[0]], [ids[2]]])
  const back = undoTabMove(dropped, move)
  assert.deepEqual([layoutOf(back, main), layoutOf(back, 'bugs')], [layoutOf(both, main), layoutOf(both, 'bugs')])
  const later = updateLayout(dropped, 'bugs', (l) => splitPane(l, target, 'right').layout)
  assert.ok(paneHolding(layoutOf(undoTabMove(later, move), 'bugs'), ids[1]!), 'it stays there too when that one has changed since')
})

test('a tab is not dropped from a workbench it has left, nor in the one it is from; a sleeping one is not looked at', () => {
  const { state, ids, main } = two()
  assert.equal(dropTabFrom(state, main, ids[1]!, (l) => l), null)
  assert.equal(dropTabFrom(lookAtWorkbench(state, 'bugs'), main, ids[3]!, (l) => l), null)
  assert.equal(dropTabFrom(lookAtWorkbench(state, 'bugs'), main, ids[1]!, (l) => l), null, 'nor when nothing puts it there')
  const asleep = sleepWorkbench(state, 'bugs')
  assert.equal(lookAtWorkbench(asleep, 'bugs'), asleep)
})

test('a tab added to another pane gets its own back, but only when that one has closed', () => {
  const { state, ids, main, first, second } = two()
  const before = layoutOf(state, main)
  const drop = (id: string, target: string, side: 'center' | 'left') => tabStacked(main, before, dropSession(before, id, target, side, paneHolding(before, id)!.id), id)
  assert.equal(drop(ids[1]!, second, 'center'), null, 'its pane is still there, with another tab')
  assert.equal(drop(ids[2]!, first, 'left'), null, 'it has a pane to itself')
  assert.equal(drop(ids[2]!, second, 'center'), null, 'it has not moved')
  const wide = splitPane(before, second, 'right').layout
  const empty = panesOf(wide)[2]!.id
  assert.equal(tabStacked(main, wide, moveTab(wide, ids[2]!, empty, 0), ids[2]!), null, 'nor among the tabs of an empty one')

  const stacked = drop(ids[2]!, first, 'center')!
  const now = updateLayout(state, main, () => stacked.after)
  assert.deepEqual(held(now, main), [[ids[0], ids[1], ids[2]]])
  assert.deepEqual(unstackTab(now, stacked), state, 'all is as it was, sizes too')
  assert.equal(canUnstackTab(state, stacked), false)
})

test('Undo gives three panes their widths back though what they hold has changed since', () => {
  const { state, ids, main, first, second } = two()
  const [one, two_, three] = [ids[1]!, ids[2]!, ids[0]!]
  const t = 1 / 3
  const row: LayoutNode = { kind: 'split', id: 'n_row', direction: 'row', sizes: [t, t, t], children: [{ kind: 'pane', id: first, sessionId: one }, { kind: 'pane', id: 'p_mid', sessionId: two_ }, { kind: 'pane', id: second, sessionId: null }] }
  const wide = updateLayout(state, main, () => row)
  const widths = (s: AppState) => (layoutOf(s, main) as LayoutNode & { kind: 'split' }).sizes.map((n) => Math.round(n * 100))
  // Moved to another workbench, and then another tab opened where it left.
  const moved = moveTabToWorkbench(wide, two_, { id: 'bugs' })!
  const back = undoTabMove(updateLayout(moved.state, main, (l) => setPaneSession(l, second, three)), moved.move)
  assert.deepEqual([held(back, main), widths(back)], [[[one], [two_], [three]], [33, 33, 33]])
  // Added to another pane, and then another tab of that one looked at.
  const stacked = tabStacked(main, row, moveTab(row, two_, first, 1), two_)!
  const again = unstackTab(updateLayout(wide, main, () => activateTab(stacked.after, first, one)), stacked)
  assert.deepEqual([panesOf(layoutOf(again, main)).map((p) => p.sessionId), widths(again)], [[one, two_, null], [33, 33, 33]])
})

test('in a workbench changed since, a tab still gets a pane of its own where that was', () => {
  const { state, ids, main, first, second } = two()
  const before = setTabPinned({ ...(layoutOf(state, main) as LayoutNode & { kind: 'split' }), sizes: [0.7, 0.3] }, second, ids[2]!, true)
  const stacked = tabStacked(main, before, moveTab(before, ids[2]!, first, 0), ids[2]!)!
  const looked = updateLayout(state, main, () => activateTab(stacked.after, first, ids[0]!))
  const back = unstackTab(looked, stacked)
  assert.deepEqual(held(back, main), [[ids[0], ids[1]], [ids[2]]])
  assert.deepEqual((layoutOf(back, main) as LayoutNode & { kind: 'split' }).sizes.map((s) => Math.round(s * 10)), [7, 3])
  assert.ok(paneHolding(layoutOf(back, main), ids[2]!)!.pinnedTabs?.includes(ids[2]!))
  const alone = updateLayout(looked, main, (l) => closeTab(closeTab(l, first, ids[0]!), first, ids[1]!))
  assert.equal(canUnstackTab(alone, stacked), false, 'nothing to undo once the others are closed')
  assert.equal(unstackTab(alone, stacked), alone)
  assert.equal(canUnstackTab({ ...looked, workbenches: looked.workbenches.filter((w) => w.id !== main) }, stacked), false)
})
