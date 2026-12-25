import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveWorkbench, restoreWorkbench } from './archivedWorkbenches.ts'
import { activeWorkbench, draftIds, openDraft, parseState, pruneDrafts, savedState, startDraft, updateLayout, withoutDrafts, type AppState, type Session } from './index.ts'
import { clearSession, panesOf, tabsOf, type LayoutNode } from './layout.ts'
import { addWorkbenchLike, shapedSessions } from './sameShape.ts'

const session = (id: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: `/work/${id}`, title: id, createdAt: 1, ...more })
const pane = (id: string, tabs: string[], shown = tabs[0] ?? null): LayoutNode => ({ kind: 'pane', id, sessionId: shown, ...(tabs.length > 1 ? { tabs } : {}) })
const start = (): AppState => {
  const state = parseState({
    version: 2, chosenPermissions: true,
    sessions: [
      session('app'), session('api', { vendor: 'codex' }), session('logs', { vendor: 'shell' }), session('bot'),
      session('tree', { cwd: '/trees/one/docs', worktree: { root: '/work/site', path: '/trees/one', branch: 'topic' } }),
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', color: 'orange', layout: pane('p0', []) },
      {
        id: 'wb_sale', name: 'Winter sale', color: 'violet', group: 'Shop', focusedPaneId: 'p2',
        layout: { kind: 'split', id: 'n1', direction: 'row', sizes: [0.3, 0.7], children: [
          pane('p1', ['app', 'file:/work/app/notes.md', 'api'], 'api'),
          { kind: 'split', id: 'n2', direction: 'column', sizes: [0.6, 0.4], children: [pane('p2', ['tree', 'bot'], 'bot'), pane('p3', ['logs'])] },
        ] },
      },
      { id: 'wb_later', name: 'Later', color: 'green', group: 'Shop', layout: pane('p4', []) },
    ],
    activeWorkbenchId: 'wb_main',
  })
  assert.ok(state)
  return state
}

test('the new one has the panes, folders and agents of the other, and none of its conversations', () => {
  const state = start()
  const made = addWorkbenchLike(state, 'wb_sale', 'Workbench 3', new Set(['bot']), 100)
  const w = activeWorkbench(made)
  const byId = new Map(made.sessions.map((s) => [s.id, s]))
  assert.deepEqual([w.name, w.group, made.workbenches.length], ['Workbench 3', 'Shop', 4])
  assert.deepEqual(made.workbenches.map((x) => x.name), ['Main', 'Winter sale', 'Workbench 3', 'Later'])
  assert.deepEqual(panesOf(w.layout).map((p) => tabsOf(p).map((id) => [byId.get(id)?.vendor, byId.get(id)?.cwd])), [
    [['claude', '/work/app'], ['codex', '/work/api']], [['claude', '/work/site/docs']], [['shell', '/work/logs']],
  ])
  const panes = panesOf(w.layout)
  assert.equal(byId.get(panes[0]!.sessionId!)?.vendor, 'codex')
  assert.equal(w.focusedPaneId, panes[1]!.id)
  const sizes = (node: LayoutNode): unknown => (node.kind === 'pane' ? 'pane' : [node.sizes, node.children.map(sizes)])
  assert.deepEqual(sizes(w.layout), [[0.3, 0.7], ['pane', [[0.6, 0.4], ['pane', 'pane']]]])
  const pages = made.sessions.slice(state.sessions.length)
  assert.ok(pages.every((s) => s.draft && !s.vendorSessionId && !s.worktree))
  // One that had a worktree of its own gets another; the rest work in the folder itself.
  assert.deepEqual(pages.map((s) => !!s.useWorktree), [false, false, true, false])
  // Nothing of the other changes, and no ID is used twice.
  assert.deepEqual(made.sessions.slice(0, state.sessions.length), state.sessions)
  assert.deepEqual(made.workbenches.find((x) => x.id === 'wb_sale'), state.workbenches[1])
  const ids = made.workbenches.flatMap((x) => panesOf(x.layout).map((p) => p.id))
  assert.equal(new Set(ids).size, ids.length)
})

test('each page keeps the account of its session, not the one chosen last', () => {
  const work = { name: 'Work', folder: '/accounts/work' }
  const home = { name: 'Home', folder: '/accounts/home' }
  const gone = { name: 'Gone', folder: '/accounts/gone' }
  const base = start()
  const state: AppState = {
    ...base,
    settings: { ...base.settings, accounts: { claude: [work, home] }, lastAccounts: { claude: home.folder } },
    sessions: base.sessions.map((s) => (s.id === 'app' ? { ...s, account: work } : s.id === 'bot' ? { ...s, account: gone } : s)),
  }
  const pages = addWorkbenchLike(state, 'wb_sale', 'Workbench 3').sessions.slice(state.sessions.length)
  const accounts = new Map(pages.map((s) => [s.cwd, s.account?.name]))
  assert.equal(accounts.get('/work/app'), 'Work')
  // One on the usual account stays on it; an account taken off the settings gives way to the last one chosen.
  assert.equal(accounts.get('/work/site/docs'), undefined)
  assert.equal(accounts.get('/work/bot'), 'Home')
})

test('its pages are there again after a restart with nothing typed on them, but for those closed; another New session page is not', () => {
  /** As the app opens: the pages an earlier run left with nothing typed go. */
  const restarted = (state: AppState): AppState => {
    const read = parseState(withoutDrafts(JSON.parse(JSON.stringify(savedState(state))), () => true), { drafts: true })
    assert.ok(read)
    return read
  }
  const shape = (state: AppState, name = 'Workbench 3') => {
    const byId = new Map(state.sessions.map((s) => [s.id, s]))
    return panesOf(state.workbenches.find((w) => w.name === name)!.layout).map((p) => tabsOf(p).map((id) => byId.get(id)!.cwd))
  }
  const made = addWorkbenchLike(start(), 'wb_sale', 'Workbench 3', new Set(['bot']), 100)
  const opened = openDraft({ ...made, activeWorkbenchId: 'wb_main' }, { vendor: 'claude', cwd: '/work/plain' }, 's_plain').state
  assert.equal(draftIds(opened).length, 5)
  const again = restarted(opened)
  assert.deepEqual(shape(again), [['/work/app', '/work/api'], ['/work/site/docs'], ['/work/logs']])
  assert.deepEqual(again.sessions.filter((s) => s.draft), made.sessions.filter((s) => s.draft), 'each as it was chosen')
  assert.deepEqual(shape(again, 'Main'), [[]])

  // One closed does not come back, and one started is a session as any.
  const pages = again.sessions.filter((s) => s.draft)
  const w = again.workbenches.find((x) => x.name === 'Workbench 3')!
  const used = startDraft(pruneDrafts(updateLayout(again, w.id, (l) => clearSession(l, pages[3]!.id))), pages[0]!.id, { message: 'Build it' })
  assert.equal(used.sessions.find((s) => s.id === pages[0]!.id)!.shaped, undefined)
  const third = restarted(used)
  assert.deepEqual(shape(third), [['/work/app', '/work/api'], ['/work/site/docs'], []])

  // Put away and brought back, what was started is in its place; a page with nothing started is not kept in the archive.
  const put = pruneDrafts(archiveWorkbench(third, w.id, undefined, 200))
  assert.deepEqual(draftIds(put), [])
  const back = restarted(restoreWorkbench(restarted(put), w.id, 300))
  assert.deepEqual(shape(back), [['/work/app'], [], []])
})

test('one with no session of its own has no shape to make anew', () => {
  const state = start()
  assert.equal(addWorkbenchLike(state, 'wb_main', 'New'), state)
  assert.equal(shapedSessions(state, 'none').length, 0)
  assert.equal(shapedSessions(state, 'wb_sale', new Set(['app', 'api', 'tree', 'bot', 'logs'])).length, 0)
})
