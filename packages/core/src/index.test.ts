import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  createFirstRunState,
  shellBeside,
  spreadFirstWorkbench,
  addWorkbench,
  moveSession,
  createInitialState,
  applyCodexThreadNames,
  findSession,
  focusedPaneOf,
  noteFocusedPane,
  openDraft,
  pruneDrafts,
  recentFolders,
  recentFoldersHere,
  startDraft,
  titleFromMessage,
  updateDraft,
  panesOf,
  placeAskedFor,
  parseState,
  savedState,
  withoutDrafts,
  draftIds,
  removeSession,
  removeWorkbench,
  sessionsInLayout,
  setActiveWorkbench,
  sessionsToSleep,
  sleepWorkbench,
  wakeWorkbench,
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
  assert.equal(session.title, 'Claude · api')
})

test('a first run starts with one pane, given an empty one beside it once a session has started', () => {
  const first = createFirstRunState()
  assert.deepEqual(panes(first), [null])
  // Nothing started yet, or only a New session page (a draft): it stays one pane.
  const room = () => true
  assert.equal(spreadFirstWorkbench(first, room), first)
  const drafted = addSession(first, { vendor: 'claude', cwd: '/work/api' })
  const draft = { ...drafted.state, sessions: drafted.state.sessions.map((s) => ({ ...s, draft: true as const })) }
  assert.equal(spreadFirstWorkbench(draft, room), draft)
  // Nor a terminal opened beside the page to install the agent or sign in.
  const setup = shellBeside(draft, drafted.session.id, { id: 'install', cwd: '/home', asTab: true, setup: true })!.state
  assert.equal(panes(setup).length, 1)
  assert.equal(spreadFirstWorkbench(setup, room), setup)
  // Started: an empty pane on the right, once.
  const spread = spreadFirstWorkbench(drafted.state, room)
  assert.deepEqual(panes(spread), [drafted.session.id, null])
  assert.equal(spread.workbenches[0]!.spreadsOnFirstSession, undefined)
  assert.equal(spreadFirstWorkbench(spread, room), spread)
  // With no room in the window, it stays one pane, and is not split later either.
  const narrow = spreadFirstWorkbench(drafted.state, () => false)
  assert.deepEqual(panes(narrow), [drafted.session.id])
  assert.equal(narrow.workbenches[0]!.spreadsOnFirstSession, undefined)
  // Kept through a save until then; any other workbench is left as it is.
  assert.equal(parseState(savedState(first))!.workbenches[0]!.spreadsOnFirstSession, true)
  assert.equal(panes(createInitialState()).length, 2)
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

test('a workbench put to sleep stays asleep through a save, stops only what no awake one shows, and wakes', () => {
  let state = createInitialState()
  const main = state.workbenches[0]!.id
  const one = addSession(state, { vendor: 'codex', cwd: '/w/a' })
  const two = addSession(one.state, { vendor: 'codex', cwd: '/w/b' })
  state = addWorkbench(two.state, 'Review')
  const review = state.activeWorkbenchId
  const [p0] = panesOf(state.workbenches[1]!.layout)
  // The first session is shown in both workbenches.
  state = updateLayout(state, review, (l) => setPaneSession(l, p0!.id, one.session.id))
  state = sleepWorkbench(state, main)
  assert.equal(state.workbenches.find((w) => w.id === main)!.asleep, true)
  assert.equal(sleepWorkbench(state, main), state, 'asleep already: nothing changes')
  assert.deepEqual(sessionsToSleep(state, main), [two.session.id], 'the one Review shows runs on')
  // Through a save and a read.
  const read = parseState(JSON.parse(JSON.stringify(state)))!
  assert.equal(read.workbenches.find((w) => w.id === main)!.asleep, true)
  assert.equal(read.workbenches.find((w) => w.id === review)!.asleep, undefined)
  const woken = wakeWorkbench(read, main)
  assert.equal(woken.workbenches.find((w) => w.id === main)!.asleep, undefined)
  assert.equal(wakeWorkbench(woken, main), woken, 'awake already: nothing changes')
  // Review asleep too: then the shared session is stopped with Main.
  assert.deepEqual(sessionsToSleep(sleepWorkbench(state, review), main).sort(), [one.session.id, two.session.id].sort())
})

test('what was asked for in a pane goes there though another workbench is shown by now, or to the nearest there is', () => {
  let state = addWorkbench(createInitialState(), 'Review')
  const [main, review] = state.workbenches.map((w) => w.id) as [string, string]
  const [first, second] = panesOf(state.workbenches[0]!.layout)
  const [shown] = panesOf(state.workbenches[1]!.layout)
  assert.equal(state.activeWorkbenchId, review)
  assert.deepEqual(placeAskedFor(state, main, second!.id), { workbenchId: main, paneId: second!.id })
  // The pane closed meanwhile: the one in use there, else the first.
  assert.deepEqual(placeAskedFor(state, main, 'p_gone'), { workbenchId: main, paneId: first!.id })
  assert.deepEqual(placeAskedFor(noteFocusedPane(state, main, second!.id), main, 'p_gone'), { workbenchId: main, paneId: second!.id })
  // The workbench removed meanwhile: the one shown.
  state = removeWorkbench(state, main)
  assert.deepEqual(placeAskedFor(state, main, second!.id), { workbenchId: review, paneId: shown!.id })
})

test('the pane in use in each workbench is kept through a save, while it is there', () => {
  let state = addWorkbench(createInitialState(), 'Review')
  const [main, review] = state.workbenches.map((w) => w.id) as [string, string]
  const [, second] = panesOf(state.workbenches[0]!.layout)
  const [first] = panesOf(state.workbenches[1]!.layout)
  assert.equal(focusedPaneOf(state.workbenches[0]!), null, 'none noted: the first pane, as before')
  state = noteFocusedPane(state, main, second!.id)
  state = noteFocusedPane(state, review, first!.id)
  assert.equal(noteFocusedPane(state, main, second!.id), state, 'noted already: nothing changes')
  assert.equal(noteFocusedPane(state, main, first!.id), state, "another workbench's pane is not noted")
  const read = parseState(JSON.parse(JSON.stringify(savedState(state))))!
  assert.equal(focusedPaneOf(read.workbenches.find((w) => w.id === main)!), second!.id)
  assert.equal(focusedPaneOf(read.workbenches.find((w) => w.id === review)!), first!.id)
  // A pane gone since (or a value that is not one) is not kept, and saved state without it reads as before.
  const raw = JSON.parse(JSON.stringify(savedState(state)))
  raw.workbenches[0].focusedPaneId = 'p_gone'
  raw.workbenches[1].focusedPaneId = 7
  const odd = parseState(raw)!
  assert.equal(odd.workbenches[0]!.focusedPaneId, undefined)
  assert.equal(odd.workbenches[1]!.focusedPaneId, undefined)
  assert.equal(focusedPaneOf({ ...state.workbenches[0]!, focusedPaneId: 'p_gone' }), null)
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

test('parseState leaves out a hole in the lists of sessions or workbenches instead of throwing', () => {
  const { state } = openDraft(createInitialState(), { vendor: 'claude', cwd: '/w/api' }, 's_one')
  const raw = JSON.parse(JSON.stringify(state))
  const sessions = raw.sessions.length
  raw.sessions.push(null, 'x', { vendor: 'claude' })
  raw.workbenches.push(null)
  const read = parseState(raw, { drafts: true })!
  assert.equal(read.sessions.length, sessions)
  assert.equal(read.workbenches.length, state.workbenches.length)
  // Only holes: nothing usable, as for any state with no workbench.
  assert.equal(parseState({ version: 2, sessions: [], workbenches: [null] }), null)
})

test('the New session page opens as a draft in an empty pane, and again in the same place', () => {
  const s0 = createInitialState()
  const [left, right] = panesOf(s0.workbenches[0]!.layout)
  const { state, session } = openDraft(s0, { vendor: 'claude', cwd: '/w/api', focusedPaneId: right!.id }, 's_new')
  assert.equal(session.draft, true)
  assert.equal(session.title, 'New session')
  assert.deepEqual(panes(state), [null, 's_new'])
  // Opening it again shows the same draft, with the newly chosen folder.
  const again = openDraft(state, { vendor: 'codex', cwd: '/w/web', focusedPaneId: left!.id }, 's_other')
  assert.equal(again.session.id, 's_new')
  assert.equal(again.session.cwd, '/w/web')
  assert.equal(again.state.sessions.length, 1)
})

test('the ＋ of a pane that holds a session opens the draft as a new tab there', () => {
  const added = addSession(createInitialState(), { vendor: 'shell', cwd: '/w' })
  const holder = panesOf(added.state.workbenches[0]!.layout)[0]!
  const { state } = openDraft(added.state, { vendor: 'claude', paneId: holder.id }, 's_new')
  const after = panesOf(state.workbenches[0]!.layout)[0]!
  assert.deepEqual(after.tabs, [added.session.id, 's_new'])
  assert.equal(after.sessionId, 's_new')
})

test('with every pane full, the draft opens as a tab of the focused pane', () => {
  let state = createInitialState()
  for (let i = 0; i < 2; i++) state = addSession(state, { vendor: 'shell', cwd: `/w/${i}` }).state
  const second = panesOf(state.workbenches[0]!.layout)[1]!
  const next = openDraft(state, { vendor: 'claude', focusedPaneId: second.id }, 's_new').state
  assert.equal(panesOf(next.workbenches[0]!.layout).length, 2)
  assert.equal(panesOf(next.workbenches[0]!.layout)[1]!.sessionId, 's_new')
})

test('empty No project sessions have distinct destinations until their conversations are named', () => {
  const first = openDraft(createInitialState(), { vendor: 'codex', cwd: '/Oyakata/scratch/one' }, 'first')
  const second = openDraft(startDraft(first.state, 'first'), { vendor: 'codex', cwd: 'C:\\Oyakata\\scratch\\two' }, 'second')
  const state = startDraft(second.state, 'second', { message: '  ' })
  const [one, two] = state.sessions
  assert.deepEqual(state.sessions.map((s) => s.title), ['Codex', 'Codex 2'])
  assert.deepEqual(findSession(state, 'Codex'), { session: one })
  assert.deepEqual(findSession(state, 'codex 2'), { session: two })
  const named = applyCodexThreadNames(
    { ...state, sessions: [one!, { ...two!, vendorSessionId: 'thread' }] },
    [['thread', 'Review the parser']],
  )
  assert.equal(named.sessions[1]!.title, 'Review the parser')
  assert.equal(startDraft(second.state, 'second', { message: 'Fix the parser' }).sessions[1]!.title, 'Fix the parser')
})

test('No project names skip existing destinations regardless of agent, folder or case', () => {
  let state = addSession(createInitialState(), { vendor: 'claude', cwd: '/work', title: 'CODEX' }).state
  state = addSession(state, { vendor: 'codex', cwd: '/work', title: 'Codex 2' }).state
  const draft = openDraft(state, { vendor: 'codex', cwd: '/Oyakata/scratch/three' }, 'third')
  const started = startDraft(draft.state, 'third')
  assert.equal(started.sessions[2]!.title, 'Codex 3')
  assert.deepEqual(findSession(started, 'Codex'), { session: state.sessions[0] })
  assert.deepEqual(findSession(started, 'Codex 3'), { session: started.sessions[2] })
})

test('a draft switches agents with their own options, and starts with a title from its message', () => {
  let state = openDraft(createInitialState(), { vendor: 'claude', launch: { model: 'opus' } }, 's_new').state
  state = updateDraft(state, 's_new', { vendor: 'codex', launch: { permission: 'read-only' } })
  assert.deepEqual(state.sessions[0]!.launch, { permission: 'read-only' })
  state = updateDraft(state, 's_new', { vendor: 'shell', launch: { model: 'x' } })
  assert.equal(state.sessions[0]!.launch, undefined)
  state = updateDraft(state, 's_new', { vendor: 'claude' })
  // Without a folder it cannot start.
  assert.equal(startDraft(state, 's_new').sessions[0]!.draft, true)
  state = updateDraft(state, 's_new', { cwd: '/w/api' })
  const started = startDraft(state, 's_new', { message: '\n  Fix the   login bug\nthen run tests', view: 'chat' }).sessions[0]!
  assert.equal(started.draft, undefined)
  assert.equal(started.title, 'Fix the login bug')
  assert.equal(started.view, 'chat')
  assert.equal(startDraft(state, 's_new').sessions[0]!.title, 'Claude · api')
  const shell = startDraft(updateDraft(state, 's_new', { vendor: 'shell' }), 's_new', { view: 'chat' }).sessions[0]!
  assert.equal(shell.view, undefined)
  assert.equal(shell.chatOnly, undefined)
  // Started as a chat, Claude, Codex and an agent run over ACP run with no terminal; started in
  // the terminal, in one.
  for (const vendor of ['claude', 'codex', 'antigravity', 'grok'] as const) {
    assert.equal(startDraft(updateDraft(state, 's_new', { vendor }), 's_new', { view: 'chat' }).sessions[0]!.chatOnly, true, vendor)
    assert.equal(startDraft(updateDraft(state, 's_new', { vendor }), 's_new', { view: 'terminal' }).sessions[0]!.chatOnly, undefined, vendor)
  }
})

test('drafts no workbench shows are removed, and drafts are read only when asked for', () => {
  const { state } = openDraft(createInitialState(), { vendor: 'claude', cwd: '/w' }, 's_new')
  assert.equal(pruneDrafts(state), state)
  const closed = updateLayout(state, state.activeWorkbenchId, (l) => setPaneSession(l, panesOf(l)[0]!.id, null))
  assert.equal(pruneDrafts(closed).sessions.length, 0)
  const loaded = parseState(JSON.parse(JSON.stringify(state)))!
  assert.equal(loaded.sessions.length, 0)
  assert.deepEqual(panes(loaded), [null, null])
})

test('a draft stays, with what was chosen on it, in the state the windows share; one left with nothing typed is let go', () => {
  const opened = openDraft(createInitialState(), { vendor: 'codex', cwd: '/w' }, 's_new').state
  const state = updateDraft(opened, 's_new', { useWorktree: true })
  const shared = parseState(JSON.parse(JSON.stringify(savedState(state))), { drafts: true })!
  const draft = shared.sessions.find((s) => s.id === 's_new')!
  assert.equal(draft.draft, true)
  assert.equal(draft.useWorktree, true)
  assert.equal(draft.vendor, 'codex')
  assert.equal(draft.cwd, '/w')
  assert.deepEqual(panes(shared), panes(state))
  const saved = JSON.parse(JSON.stringify(savedState(state)))
  assert.deepEqual(draftIds(saved), ['s_new'])
  assert.equal(withoutDrafts(saved, () => false), saved)
  const without = parseState(withoutDrafts(saved, (id) => id === 's_new'), { drafts: true })!
  assert.equal(without.sessions.length, 0)
  assert.deepEqual(panes(without), [null, null])
  // A state with no draft is given back as it is.
  const plain = { version: 2, sessions: [], workbenches: [] }
  assert.equal(withoutDrafts(plain, () => true), plain)
  assert.deepEqual(draftIds(null), [])
})

test('a session whose folder moved can be moved after it; one in a worktree or still being set up stays', () => {
  let state = addSession(createInitialState(), { vendor: 'claude', cwd: 'C:\\work\\old-name' }).state
  const id = state.sessions[0]!.id
  state = moveSession(state, id, 'D:\\work\\new-name')
  assert.equal(state.sessions[0]!.cwd, 'D:\\work\\new-name')
  assert.equal(moveSession(state, id, '  '), state)
  const tree = { ...state.sessions[0]!, id: 't', cwd: '/w/.claude/worktrees/a', worktree: { root: '/w', path: '/w/.claude/worktrees/a', branch: 'worktree-a' } }
  const draft = { ...state.sessions[0]!, id: 'd', draft: true as const }
  const withOthers = { ...state, sessions: [...state.sessions, tree, draft] }
  const moved = moveSession(moveSession(withOthers, 't', '/elsewhere'), 'd', '/elsewhere')
  assert.equal(moved.sessions.find((s) => s.id === 't')!.cwd, '/w/.claude/worktrees/a')
  assert.equal(moved.sessions.find((s) => s.id === 'd')!.cwd, 'D:\\work\\new-name')
})

test('recent folders: most recently used first, each once, drafts left out', () => {
  const s = (id: string, cwd: string, at: number, extra: object = {}) => ({ id, vendor: 'shell' as const, cwd, title: id, createdAt: at, ...extra })
  const folders = recentFolders([
    s('a', '/w/api', 1),
    s('b', '/w/web', 2),
    s('c', '/w/api/', 3, { lastActiveAt: 10 }),
    s('d', '/w/new', 20, { draft: true as const }),
  ])
  assert.deepEqual(folders, ['/w/api/', '/w/web'])
  assert.deepEqual(recentFolders([
    s('a', '/work/App', 1), s('b', '/work/app', 2), s('c', '/work/App/', 3),
    s('d', 'C:\\work\\App', 4), s('e', 'c:/work/app/', 5),
  ], 6, 'linux'), ['c:/work/app/', '/work/App/', '/work/app'])
  assert.deepEqual(recentFolders([s('a', '/work/App', 1), s('b', '/work/app', 2)], 6, 'darwin'), ['/work/app'])
  assert.deepEqual(recentFolders([
    s('a', 'ssh://box/work/App', 1), s('b', 'ssh://box/work/app', 2),
  ], 6, 'darwin'), ['ssh://box/work/app', 'ssh://box/work/App'])
  // A worktree counts as its repository: made for a session, or a folder of one chosen by hand.
  const trees = recentFolders([
    s('e', '/w/api-wt/feature', 5, { worktree: { root: '/w/api', path: '/w/api-wt/feature', branch: 'feature' } }),
    s('f', '/w/app/.claude/worktrees/sub1/oyakata', 6),
    s('g', '/w/app/.claude/worktrees/sub2', 7),
    s('h', '/w/web', 1),
  ])
  assert.deepEqual(trees, ['/w/app', '/w/api', '/w/web'])
  assert.deepEqual(recentFolders([s('i', 'C:\\w\\app\\.claude\\worktrees\\sub2', 1)]), ['C:\\w\\app'])
  // One on another machine is there to pick again, but not for what only starts sessions here.
  const both = [s('j', 'ssh://dev-box/work/app', 2), s('k', '/work/app', 1)]
  assert.deepEqual(recentFolders(both), ['ssh://dev-box/work/app', '/work/app'])
  assert.deepEqual(recentFoldersHere(both), ['/work/app'])
  // A terminal that Install or Sign in opened was not started in a folder a person picked; one they start there is.
  const home = s('l', '/home/me', 9, { setup: true as const })
  assert.deepEqual(recentFolders([home, s('m', '/w/web', 1)]), ['/w/web'])
  assert.deepEqual(recentFolders([home, s('n', '/home/me', 2)]), ['/home/me'])
  assert.equal(titleFromMessage('x'.repeat(80)).length, 60)
})
