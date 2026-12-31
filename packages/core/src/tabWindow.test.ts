import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSession, closeTab as closeTabOf, createInitialState, findPane, goesBackWhenClosed, leaveTabWindow, moveTabBack, moveTabToWindow, panesOf, parseState, removeWorkbench, resizeSplit, savedState, sessionsInLayout, setPaneCollapsed, setPaneSession, setTabPinned, splitPane, tabsOf, updateLayout, type AppState, type LayoutNode } from './index.ts'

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
  assert.deepEqual(again.workbenches[1]!.from, { workbenchId: main, paneId: pane, sessionId: ids[1], index: 1, before: state.workbenches[0]!.layout })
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

/** Main with A, B and C each alone in a pane: A on the left, B above C on the right. */
function apart(): { state: AppState; ids: string[] } {
  let state = createInitialState()
  const ids: string[] = []
  for (const title of ['A', 'B', 'C']) {
    const added = addSession(state, { vendor: 'claude', cwd: '/work', title })
    state = added.state
    ids.push(added.session.id)
  }
  const [a, b, c] = ids.map((id, i) => ({ kind: 'pane' as const, id: `p_${i}`, sessionId: id }))
  state = updateLayout(state, state.activeWorkbenchId, () => ({
    kind: 'split', id: 'n_row', direction: 'row', sizes: [0.5, 0.5],
    children: [a!, { kind: 'split', id: 'n_col', direction: 'column', sizes: [0.5, 0.5], children: [b!, c!] }],
  }))
  return { state, ids }
}
/** The shape of a layout by the titles of what its panes hold, with the sizes. */
const shapeOf = (state: AppState, node = state.workbenches[0]!.layout): string => {
  const title = (id: string | null) => state.sessions.find((s) => s.id === id)?.title ?? '_'
  return node.kind === 'pane' ? tabsOf(node).map(title).join('+') || '_'
    : `${node.direction}(${node.children.map((c, i) => `${shapeOf(state, c)}:${node.sizes[i]!.toFixed(2)}`).join(' ')})`
}

test('a tab alone in its pane goes back to where that pane was, by the window\'s button, closing it, or after a restart', () => {
  const { state, ids } = apart()
  const before = shapeOf(state)
  assert.equal(before, 'row(A:0.50 column(B:0.50 C:0.50):0.50)')
  const out = moveTabToWindow(state, ids[1]!, 'wb_tab')
  assert.equal(shapeOf(out), 'row(A:0.50 C:0.50)', 'its pane closed')
  // The window's button (one tab), its closing (all of its tabs), and both after a restart.
  const restarted = parseState(JSON.parse(JSON.stringify(savedState(out))))!
  for (const from of [out, restarted]) {
    assert.equal(shapeOf(moveTabBack(from, 'wb_tab', ids[1]!)), before)
    assert.equal(shapeOf(moveTabBack({ ...from, activeWorkbenchId: 'wb_tab' }, 'wb_tab')), before)
  }
})

test('a pane given back takes the share it had beside the one next to it', () => {
  const { state, ids } = apart()
  const main = state.activeWorkbenchId
  const sized = updateLayout(state, main, (l) => l.kind === 'split' ? { ...l, sizes: [0.7, 0.3] } : l)
  const out = moveTabToWindow(sized, ids[0]!, 'wb_tab')
  assert.equal(shapeOf(out), 'column(B:0.50 C:0.50)')
  assert.equal(shapeOf(moveTabBack(out, 'wb_tab', ids[0]!)), 'row(A:0.70 column(B:0.50 C:0.50):0.30)')
})

/** Main with the panes of `layout`, where each letter is a pane with a session of that title, or several joined with +. */
type Shape = string | { row: [number, Shape][] } | { column: [number, Shape][] }
function shaped(shape: Shape): { state: AppState; id: Record<string, string> } {
  let state = createInitialState()
  const id: Record<string, string> = {}
  let n = 0
  const build = (s: Shape): LayoutNode => {
    if (typeof s === 'string') {
      const tabs = s.split('+').map((title) => {
        const added = addSession(state, { vendor: 'claude', cwd: '/work', title })
        state = added.state
        return (id[title] = added.session.id)
      })
      return { kind: 'pane', id: `p_${s}`, sessionId: tabs[0]!, ...(tabs.length > 1 ? { tabs } : {}) }
    }
    const [direction, parts] = 'row' in s ? ['row' as const, s.row] : ['column' as const, s.column]
    return { kind: 'split', id: `n_${n++}`, direction, sizes: parts.map(([size]) => size), children: parts.map(([, part]) => build(part)) }
  }
  const layout = build(shape)
  return { state: updateLayout(state, state.activeWorkbenchId, () => layout), id }
}
const restarted = (state: AppState) => parseState(JSON.parse(JSON.stringify(savedState(state))))!
/** Every order of a few. */
const orders = (all: string[]): string[][] => (all.length < 2 ? [all] : all.flatMap((one, i) => orders(all.toSpliced(i, 1)).map((rest) => [one, ...rest])))

test('tabs come back with every pane where it was and as large, whatever the splits and the orders', () => {
  const t = 1 / 3
  const shapes: Shape[] = [
    { row: [[t, 'A'], [t, 'B'], [t, 'C']] },
    { row: [[0.5, 'A'], [0.5, { column: [[0.5, 'B'], [0.5, { row: [[0.5, 'C'], [0.5, 'D']] }]] }]] },
    { row: [[0.6, 'A+B'], [0.4, 'C']] },
    { column: [[0.2, { row: [[0.3, 'A'], [0.7, 'B+C']] }], [0.3, 'D'], [0.5, { row: [[0.5, { column: [[0.4, 'E'], [0.6, 'F']] }], [0.5, 'G']] }]] },
  ]
  for (const shape of shapes) {
    const { state, id } = shaped(shape)
    const before = shapeOf(state)
    const titles = Object.keys(id)
    const leaving = titles.flatMap((a) => [[a], ...titles.filter((b) => b !== a).flatMap((b) => [[a, b], ...(titles.length < 5 ? titles.filter((c) => c !== a && c !== b).map((c) => [a, b, c]) : [])])])
    for (const out of leaving) {
      const away = out.reduce((s, title) => restarted(moveTabToWindow(s, id[title]!, `wb_${title}`)), state)
      for (const back of orders(out)) {
        const home = back.reduce((s, title) => restarted(moveTabBack(s, `wb_${title}`)), away)
        assert.equal(shapeOf(home), before, `out ${out.join()}, back ${back.join()}`)
        assert.equal(home.workbenches.length, 1)
      }
    }
  }
})

test('panes changed while a tab is away stay so, and it opens beside its neighbor as before', () => {
  const t = 1 / 3
  const { state, id } = shaped({ row: [[t, 'A'], [t, 'B'], [t, 'C']] })
  const main = state.activeWorkbenchId
  const out = moveTabToWindow(state, id.B!, 'wb_tab')
  const resized = updateLayout(out, main, (l) => resizeSplit(l, l.id, 0, 0.2))
  assert.equal(shapeOf(moveTabBack(resized, 'wb_tab')), 'row(A:0.35 B:0.35 C:0.30)')
  const split = updateLayout(out, main, (l) => splitPane(l, 'p_C', 'bottom').layout)
  assert.equal(shapeOf(moveTabBack(split, 'wb_tab')), 'row(A:0.25 B:0.25 column(C:0.50 _:0.50):0.50)')
  // What the panes hold is no change of them: a tab opened there since is still there.
  const more = addSession(out, { vendor: 'claude', cwd: '/work', title: 'X' })
  const filled = updateLayout({ ...out, sessions: more.state.sessions }, main, (l) => setPaneSession(l, 'p_C', more.session.id))
  assert.equal(shapeOf(moveTabBack(filled, 'wb_tab')), 'row(A:0.33 B:0.33 C+X:0.33)')
})

test('a pane opened only because the one below it left is collapsed again as that comes back', () => {
  const { state, id } = shaped({ row: [[0.5, { column: [[0.5, 'A'], [0.5, 'B']] }], [0.5, 'C']] })
  const main = state.activeWorkbenchId
  const collapsed = updateLayout(state, main, (l) => setPaneCollapsed(l, 'p_A', true))
  const out = moveTabToWindow(collapsed, id.B!, 'wb_tab')
  const isCollapsed = (s: AppState) => !!findPane(s.workbenches[0]!.layout, 'p_A')!.collapsed
  assert.deepEqual([isCollapsed(collapsed), isCollapsed(out), isCollapsed(moveTabBack(out, 'wb_tab'))], [true, false, true])
})

test('with what its pane was beside gone, a tab goes back as before: into the pane in use', () => {
  const { state, ids } = apart()
  const main = state.activeWorkbenchId
  const out = moveTabToWindow(state, ids[1]!, 'wb_tab')
  const c = panesOf(out.workbenches[0]!.layout).find((p) => p.sessionId === ids[2])!
  const without = updateLayout(out, main, (l) => closeTabOf(l, c.id, ids[2]!))
  const back = moveTabBack(without, 'wb_tab', ids[1]!)
  assert.equal(panesOf(back.workbenches[0]!.layout).length, 1, 'no pane opened for it')
  assert.deepEqual(held(back, main), [ids[0], ids[1]])
})

test('a place that cannot be read is left out, and the rest of where the tab came from is kept', () => {
  const { state, ids } = apart()
  const out = moveTabToWindow(state, ids[1]!, 'wb_tab')
  const saved = JSON.parse(JSON.stringify(savedState(out)))
  saved.workbenches[1].from.place = { nodeId: 'x', side: 'middle', share: 2 }
  const from = parseState(saved)!.workbenches[1]!.from!
  assert.equal(from.place, undefined)
  assert.equal(from.sessionId, ids[1])
})
