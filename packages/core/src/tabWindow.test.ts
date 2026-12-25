import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSession, createInitialState, goesBackWhenClosed, leaveTabWindow, moveTabBack, moveTabToWindow, panesOf, parseState, removeWorkbench, savedState, sessionsInLayout, setPaneSession, setTabPinned, splitPane, tabsOf, updateLayout, type AppState } from './index.ts'

/** Main, its first pane holding three sessions as tabs. */
function three(): { state: AppState; ids: string[]; pane: string } {
  let state = createInitialState()
  const ids: string[] = []
  for (const title of ['One', 'Two', 'Three']) {
    const added = addSession(state, { vendor: 'claude', cwd: '/work', title })
    state = added.state
    ids.push(added.session.id)
  }
  const pane = panesOf(state.workbenches[0]!.layout)[0]!.id
  for (const id of ids) state = updateLayout(state, state.activeWorkbenchId, (l) => setPaneSession(l, pane, id))
  return { state, ids, pane }
}
const held = (state: AppState, id: string) => sessionsInLayout(state.workbenches.find((w) => w.id === id)!.layout)

test('a tab moved to a window has a workbench of its own, and goes back to its pane', () => {
  const { state, ids, pane } = three()
  const main = state.activeWorkbenchId
  const out = moveTabToWindow(state, ids[1]!, 'wb_tab')
  assert.deepEqual(held(out, main), [ids[0], ids[2]])
  assert.deepEqual(held(out, 'wb_tab'), [ids[1]])
  assert.equal(out.workbenches[1]!.name, 'Two')
  assert.equal(out.activeWorkbenchId, main, 'this window goes on showing its own')
  // Kept over a restart.
  const again = parseState(JSON.parse(JSON.stringify(savedState(out))))!
  assert.deepEqual(again.workbenches[1]!.from, { workbenchId: main, paneId: pane, sessionId: ids[1], index: 1 })
  const back = moveTabBack({ ...again, activeWorkbenchId: 'wb_tab' }, 'wb_tab')
  assert.deepEqual(back.workbenches.map((w) => w.id), [main])
  assert.equal(back.activeWorkbenchId, main)
  assert.equal(panesOf(back.workbenches[0]!.layout).find((p) => p.id === pane)!.sessionId, ids[1], 'and is shown')
  assert.deepEqual(held(back, main), ids)
})

test('a pinned tab keeps its pin and position across windows, unless unpinned there', () => {
  const { state, ids, pane } = three()
  const main = state.activeWorkbenchId
  const first = ids[0]!
  const pinned = updateLayout(state, main, (l) => setTabPinned(setTabPinned(l, pane, first, true), pane, ids[1]!, true))
  const out = moveTabToWindow(pinned, first, 'wb_tab')
  const away = panesOf(out.workbenches[1]!.layout)[0]!
  assert.deepEqual(away.pinnedTabs, [first])
  const back = moveTabBack(out, 'wb_tab', first)
  assert.deepEqual(held(back, main), ids)
  assert.deepEqual(panesOf(back.workbenches[0]!.layout)[0]!.pinnedTabs, ids.slice(0, 2))
  const changed = updateLayout(out, 'wb_tab', (l) => setTabPinned(l, away.id, first, false))
  assert.deepEqual(panesOf(moveTabBack(changed, 'wb_tab').workbenches[0]!.layout)[0]!.pinnedTabs, [ids[1]])
})

test('tabs in separate windows go back in their original order whichever window closes first', () => {
  const { state, ids, pane } = three()
  const main = state.activeWorkbenchId
  for (const pinned of [false, true]) {
    const start = pinned ? updateLayout(state, main, (l) => setTabPinned(setTabPinned(l, pane, ids[0]!, true), pane, ids[1]!, true)) : state
    for (const [first, second] of [[0, 1], [1, 2], [1, 0], [2, 0]] as const) {
      const both = moveTabToWindow(moveTabToWindow(start, ids[first]!, 'one'), ids[second]!, 'two')
      for (const [a, b] of [['one', 'two'], ['two', 'one']] as const) {
        const back = moveTabBack(moveTabBack(both, a), b)
        assert.deepEqual(held(back, main), ids)
        assert.deepEqual(panesOf(back.workbenches[0]!.layout)[0]!.pinnedTabs, pinned ? ids.slice(0, 2) : undefined)
      }
    }
  }
})

test('a pinned tab dragged out of its window stays pinned where dropped', () => {
  const { state, ids, pane } = three()
  const id = ids[0]!
  const main = state.activeWorkbenchId
  const pinned = updateLayout(state, main, (l) => setTabPinned(l, pane, id, true))
  const out = moveTabToWindow(pinned, id, 'wb_tab')
  const dropped = updateLayout(out, main, (l) => setPaneSession(l, pane, id))
  const back = leaveTabWindow(dropped, 'wb_tab', id)
  assert.deepEqual(panesOf(back.workbenches[0]!.layout)[0]!.pinnedTabs, [id])
})

test('an older window without a saved position can still return to its pane', () => {
  const { state, ids, pane } = three()
  const out = moveTabToWindow(state, ids[1]!, 'wb_tab')
  out.workbenches[1]!.from = { workbenchId: state.activeWorkbenchId, paneId: pane }
  const again = parseState(JSON.parse(JSON.stringify(savedState(out))))!
  const back = moveTabBack(again, 'wb_tab')
  assert.equal(panesOf(back.workbenches[0]!.layout)[0]!.sessionId, ids[1])
})

test('the pane it left or the workbench may be gone meanwhile', () => {
  const { state, ids } = three()
  const main = state.activeWorkbenchId
  let only = moveTabToWindow(moveTabToWindow(state, ids[0]!, 'wb_a'), ids[1]!, 'wb_b')
  only = moveTabToWindow(only, ids[2]!, 'wb_c')
  assert.deepEqual(held(only, main), [])
  const back = moveTabBack(only, 'wb_c')
  assert.deepEqual(held(back, main), [ids[2]])
  const gone = removeWorkbench(only, main)
  assert.deepEqual(held(moveTabBack(gone, 'wb_b'), 'wb_a').sort(), [ids[0], ids[1]].sort())
  // The last workbench there is stays as it is.
  const last = removeWorkbench(removeWorkbench(gone, 'wb_b'), 'wb_c')
  assert.equal(moveTabBack(last, 'wb_a'), last)
})

test('a window made more of stays a workbench when closed, and one tab of it can still go back', () => {
  const { state, ids } = three()
  const main = state.activeWorkbenchId
  const out = moveTabToWindow(state, ids[0]!, 'wb_tab')
  const tab = (s: AppState) => s.workbenches.find((w) => w.id === 'wb_tab')
  const goesBack = (s: AppState, id = 'wb_tab') => goesBackWhenClosed(id, s.workbenches)
  assert.equal(goesBack(out), true)
  assert.equal(goesBack(out, main), false)
  assert.equal(goesBackWhenClosed(null, out.workbenches), false)
  // Where it came from sleeps: the tab going back would wake it.
  assert.equal(goesBack({ ...out, workbenches: out.workbenches.map((w) => (w.id === main ? { ...w, asleep: true } : w)) }), false)
  const withFile = updateLayout(out, 'wb_tab', (l) => setPaneSession(l, panesOf(l)[0]!.id, 'file:/work/a.md'))
  assert.equal(goesBack(withFile), false)
  const split = updateLayout(out, 'wb_tab', (l) => splitPane(l, panesOf(l)[0]!.id, 'right', ids[1]).layout)
  assert.equal(goesBack(split), false)
  const back = moveTabBack(split, 'wb_tab', ids[0])
  assert.ok(held(back, main).includes(ids[0]!))
  assert.deepEqual(held(back, 'wb_tab'), [ids[1]])
  assert.equal(panesOf(tab(back)!.layout).flatMap(tabsOf).length, 1)
})

test('a tab another window took leaves its own, which goes away once empty', () => {
  const { state, ids } = three()
  const main = state.activeWorkbenchId
  const out = moveTabToWindow(state, ids[0]!, 'wb_tab')
  const left = leaveTabWindow(out, 'wb_tab', ids[0]!)
  assert.deepEqual(left.workbenches.map((w) => w.id), [main])
  assert.equal(left.activeWorkbenchId, main)
  const split = updateLayout(out, 'wb_tab', (l) => splitPane(l, panesOf(l)[0]!.id, 'right', ids[1]).layout)
  assert.deepEqual(held(leaveTabWindow(split, 'wb_tab', ids[0]!), 'wb_tab'), [ids[1]])
  // Not one made by hand, nor the one this window shows, nor a tab it does not hold.
  assert.equal(leaveTabWindow({ ...out, activeWorkbenchId: 'wb_tab' }, main, ids[1]!).workbenches.length, 2)
  assert.deepEqual(held(leaveTabWindow({ ...out, activeWorkbenchId: 'wb_tab' }, main, ids[1]!), main), [ids[1], ids[2]])
  const shown = { ...out, activeWorkbenchId: 'wb_tab' }
  assert.equal(leaveTabWindow(shown, 'wb_tab', ids[0]!), shown)
  assert.equal(leaveTabWindow(out, 'wb_tab', ids[2]!), out)
})
