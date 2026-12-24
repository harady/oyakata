// A change of the state can run after what it names is gone: a tab closed, a session deleted or a
// workbench removed by another change that came first. It then leaves the state as it is, or changes
// what is left of it; it never throws, as an error there takes the whole window down.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as core from './index.ts'
import type { AppState } from './index.ts'

/** The same numbers for the same seed, so that a failure can be run again. */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at * 1103515245 + 12345) & 0x7fffffff
    return at / 0x7fffffff
  }
}

/** What is wrong with a state, or an empty string. */
function wrongWith(s: AppState): string {
  if (!s.workbenches.some((w) => w.id === s.activeWorkbenchId)) return 'the shown workbench is not in the list'
  if (new Set(s.sessions.map((x) => x.id)).size !== s.sessions.length) return 'a session is listed twice'
  for (const w of s.workbenches) {
    const panes = core.panesOf(w.layout)
    if (!panes.length) return 'a workbench has no pane'
    const tabs = panes.flatMap((p) => core.tabsOf(p))
    if (new Set(tabs).size !== tabs.length) return 'a tab is twice in a workbench'
    if (panes.some((p) => p.sessionId && !core.tabsOf(p).includes(p.sessionId))) return 'a pane shows a tab it does not have'
  }
  return ''
}

function trial(seed: number, steps: number): number {
  const random = numbers(seed)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  let made = 0
  const newId = () => `new-${++made}`
  let s = core.createInitialState()
  // Everything there ever was, so that most of what a change names is gone after a while.
  const known = { workbenches: new Set(['never']), sessions: new Set(['never']), panes: new Set(['never']), tabs: new Set(['never']) }
  const note = () => {
    for (const x of s.sessions) known.sessions.add(x.id)
    for (const w of s.workbenches) {
      known.workbenches.add(w.id)
      for (const p of core.panesOf(w.layout)) {
        known.panes.add(p.id)
        for (const tab of core.tabsOf(p)) known.tabs.add(tab)
      }
    }
  }
  const add = () => core.addSession(s, { vendor: pick(['claude', 'codex', 'shell'] as const), cwd: `/p${Math.floor(random() * 4)}` })
  for (let i = 0; i < 6; i++) s = core.addWorkbench(s, `W${i}`)
  for (let i = 0; i < 14; i++) {
    s = core.setActiveWorkbench(s, pick(s.workbenches).id)
    s = add().state
  }
  note()
  const workbench = () => pick([...known.workbenches])
  const session = () => pick([...known.sessions])
  const pane = () => pick([...known.panes])
  const tab = () => pick([...known.tabs])
  const side = () => pick(['left', 'right', 'top', 'bottom'] as const)
  const layout = (change: Parameters<typeof core.updateLayout>[2]) => core.updateLayout(s, workbench(), change)
  const changes: Record<string, () => AppState> = {
    addWorkbench: () => core.addWorkbench(s, 'x'),
    removeWorkbench: () => core.removeWorkbench(s, workbench()),
    renameWorkbench: () => core.renameWorkbench(s, workbench(), 'y'),
    setActiveWorkbench: () => core.setActiveWorkbench(s, workbench()),
    moveWorkbench: () => core.moveWorkbench(s, workbench(), workbench(), random() < 0.5),
    setWorkbenchGroup: () => core.setWorkbenchGroup(s, workbench(), pick([null, 'g', 'h'])),
    renameWorkbenchGroup: () => core.renameWorkbenchGroup(s, pick(['g', 'h', 'never']), 'h'),
    removeWorkbenchGroup: () => core.removeWorkbenchGroup(s, 'g'),
    sleepWorkbench: () => core.sleepWorkbench(s, workbench()),
    wakeWorkbench: () => core.wakeWorkbench(s, workbench()),
    noteFocusedPane: () => core.noteFocusedPane(s, workbench(), pane()),
    addSession: () => add().state,
    removeSession: () => core.removeSession(s, session()),
    archiveSession: () => core.archiveSession(s, session()),
    unarchiveSession: () => core.unarchiveSession(s, session()),
    renameSession: () => core.renameSession(s, session(), 'n', 1),
    moveSession: () => core.moveSession(s, session(), '/m'),
    setLaunchParent: () => core.setLaunchParent(s, session(), session()),
    setSessionsParent: () => core.setSessionsParent(s, [session(), session()], session()),
    setSessionPinned: () => core.setSessionPinned(s, session(), true),
    setSessionUnread: () => core.setSessionUnread(s, session(), true),
    setSessionView: () => core.setSessionView(s, session(), 'chat'),
    pruneDrafts: () => core.pruneDrafts(s),
    moveTabToWindow: () => core.moveTabToWindow(s, tab(), newId()),
    moveTabBack: () => core.moveTabBack(s, workbench(), random() < 0.5 ? tab() : undefined),
    setPaneSession: () => layout((l) => core.setPaneSession(l, pane(), tab(), pick([undefined, 0, 9]))),
    activateTab: () => layout((l) => core.activateTab(l, pane(), tab())),
    closeOtherTabs: () => layout((l) => core.closeOtherTabs(l, pane(), tab())),
    closeTab: () => layout((l) => core.closeTab(l, pane(), tab())),
    moveTab: () => layout((l) => core.moveTab(l, tab(), pane(), 3)),
    splitPane: () => layout((l) => core.splitPane(l, pane(), side(), pick([null, tab()])).layout),
    closePane: () => layout((l) => core.closePane(l, pane())),
    dropSession: () => layout((l) => core.dropSession(l, tab(), pane(), pick([side(), 'center'] as const), pick([null, pane()]))),
    dropSessionAtEdge: () => layout((l) => core.dropSessionAtEdge(l, tab(), side(), pane()).layout),
    placeSession: () => layout((l) => core.placeSession(l, tab())),
    clearSession: () => layout((l) => core.clearSession(l, tab())),
  }
  const names = Object.keys(changes)
  let changed = 0
  for (let step = 0; step < steps; step++) {
    const name = pick(names)
    const at = `seed ${seed}, step ${step}, ${name}`
    let next: AppState
    try {
      next = changes[name]!()
    } catch (error) {
      throw new Error(`${at} threw`, { cause: error })
    }
    if (next !== s) changed++
    s = next
    assert.equal(wrongWith(s), '', at)
    note()
  }
  return changed
}

test('a change that names something gone never throws or leaves the state broken', () => {
  let changed = 0
  for (let seed = 1; seed <= 40; seed++) changed += trial(seed, 300)
  // Most of the names are of things that are gone, yet enough changes do something.
  assert.ok(changed > 2000, `only ${changed} changes did something`)
})
