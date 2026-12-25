import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveConcerns, archivedJobs, archiveWorkbench, canArchiveWorkbench, everyWorkbench, forgetArchivedWorkbench, keepArchivedWorkbench, restoreWorkbench, sessionsToArchive, takeOutOfArchive, undoArchivedWorkbench, workbenchBefore } from './archivedWorkbenches.ts'
import { parseState, savedState, type AppState, type Session, type Workbench } from './index.ts'
import { panesOf, tabsOf, type LayoutNode } from './layout.ts'
import { removeSession } from './index.ts'
import { resumePastConversation } from './history.ts'
import { putSessionBack, sessionBefore, unarchiveSession } from './sessionFlags.ts'
import type { SessionStatus } from './status.ts'
import { applyStatePatch, diffState } from './statePatch.ts'

const session = (id: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: '/work', title: id, createdAt: 1, ...more })
const pane = (id: string, tabs: string[], shown = tabs[0] ?? null): LayoutNode => ({ kind: 'pane', id, sessionId: shown, ...(tabs.length > 1 ? { tabs } : {}) })
const split = (id: string, children: LayoutNode[], sizes: number[]): LayoutNode => ({ kind: 'split', id, direction: 'row', children, sizes })
const page = (id: string) => ({ id, url: `https://example.com/${id}`, title: id })

const sale: Workbench = {
  id: 'wb_sale', name: 'Autumn sale', color: 'pink', group: 'Shop', usedAt: 5, focusedPaneId: 'p2',
  layout: split('n1', [pane('p1', ['a', 'b'], 'b'), pane('p2', ['c', 'web:w1', 'file:/work/notes.md'], 'web:w1')], [0.3, 0.7]),
}
const start = (): AppState => {
  const state = parseState({
    version: 2, chosenPermissions: true,
    sessions: [session('a', { pinned: true }), session('b', { unread: true, personReply: true }), session('c'), session('other'), session('gone', { archived: true, archivedAt: 3 })],
    workbenches: [{ id: 'wb_main', name: 'Main', color: 'orange', layout: pane('p0', ['other', 'web:w2']) }, sale, { id: 'wb_shop', name: 'Winter sale', color: 'blue', group: 'Shop', layout: pane('p9', []) }],
    activeWorkbenchId: 'wb_sale',
    browserPages: [page('w1'), page('w2')],
  })
  assert.ok(state)
  return state
}
const reread = (state: AppState): AppState => {
  const read = parseState(JSON.parse(JSON.stringify(savedState(state))))
  assert.ok(read)
  return read
}
const tabs = (w: Workbench | undefined) => (w ? panesOf(w.layout).map(tabsOf) : null)

test('put away and taken out again, a workbench is as it was, also over a restart', () => {
  const put = reread(archiveWorkbench(start(), 'wb_sale', undefined, 100))
  assert.deepEqual(put.workbenches.map((w) => w.id), ['wb_main', 'wb_shop'])
  // Put away or not, there are as many: neither makes one.
  assert.deepEqual(everyWorkbench(put).map((w) => w.name), ['Main', 'Winter sale', 'Autumn sale'])
  assert.equal(everyWorkbench(restoreWorkbench(put, 'wb_sale')).length, 3)
  assert.equal(put.activeWorkbenchId, 'wb_main')
  assert.deepEqual(put.sessions.filter((s) => s.archived).map((s) => [s.id, s.archivedAt]), [['a', 100], ['b', 100], ['c', 100], ['gone', 3]])
  assert.deepEqual(put.browserPages?.map((p) => p.id), ['w2'])
  const { jobs, alone } = archivedJobs(put)
  assert.deepEqual(jobs.map((j) => [j.workbench.name, j.workbench.archivedAt, j.sessions.map((s) => s.id)]), [['Autumn sale', 100, ['a', 'b', 'c']]])
  assert.deepEqual(alone.map((s) => s.id), ['gone'])

  const back = reread(restoreWorkbench(put, 'wb_sale', 200))
  // Next to the other of its group, and shown.
  assert.deepEqual(back.workbenches.map((w) => w.id), ['wb_main', 'wb_shop', 'wb_sale'])
  assert.equal(back.activeWorkbenchId, 'wb_sale')
  assert.deepEqual(back.workbenches.at(-1), { ...sale, usedAt: 200 })
  assert.deepEqual(back.sessions.filter((s) => s.archived).map((s) => s.id), ['gone'])
  assert.deepEqual(back.browserPages?.map((p) => p.id).sort(), ['w1', 'w2'])
  assert.equal(back.archivedWorkbenches, undefined)
})

test('a session another workbench shows, or a bot keeps, is not archived, and is shown again in its place', () => {
  const state = start()
  state.workbenches[2] = { ...state.workbenches[2]!, asleep: true, layout: pane('p9', ['a']) }
  assert.deepEqual(sessionsToArchive(state, 'wb_sale', new Set(['c'])).map((s) => s.id), ['b'])
  const put = archiveWorkbench(state, 'wb_sale', new Set(['c']), 100)
  assert.deepEqual(archivedJobs(put).jobs[0]!.sessions.map((s) => s.id), ['b'])
  assert.deepEqual(tabs(restoreWorkbench(put, 'wb_sale').workbenches.find((w) => w.id === 'wb_sale')), [['a', 'b'], ['c', 'web:w1', 'file:/work/notes.md']])
  // Both that show it put away: it is archived with the last, and either brings it back.
  const both = reread(archiveWorkbench(put, 'wb_shop', undefined, 101))
  assert.deepEqual(archivedJobs(both).jobs.map((j) => [j.workbench.id, j.sessions.map((s) => s.id)]), [['wb_shop', ['a']], ['wb_sale', ['b']]])
  const first = restoreWorkbench(both, 'wb_sale')
  assert.equal(first.sessions.find((s) => s.id === 'a')?.archived, undefined)
  assert.deepEqual(archivedJobs(first).jobs.map((j) => [j.workbench.id, j.sessions.length]), [['wb_shop', 0]])
})

test('the last workbench stays, and so does one with nothing in it; a New session page is not kept', () => {
  const state = start()
  assert.equal(archiveWorkbench(state, 'wb_shop'), state)
  const only: AppState = { ...state, workbenches: [state.workbenches[1]!] }
  assert.equal(archiveWorkbench(only, 'wb_sale'), only)
  const drafted: AppState = { ...state, sessions: [...state.sessions, session('new', { draft: true })], workbenches: [...state.workbenches, { id: 'wb_new', name: 'New', layout: pane('p7', ['new']) }] }
  assert.equal(archiveWorkbench(drafted, 'wb_new'), drafted)
})

test('what would stop or be hidden is asked about once, and nothing is asked when there is none', () => {
  const statuses: Record<string, SessionStatus> = { a: 'working', b: 'waiting', c: 'running', other: 'background' }
  const of = (id: string) => statuses[id] ?? 'not-started'
  const chat = (sessionId: string) => ({ sessionId, until: 9 })
  const tasks = [{ id: 't1', name: 'Morning look', enabled: true, chat: chat('c') }, { id: 't2', name: 'Paused', enabled: false, chat: chat('c') }, { id: 't3', name: 'Elsewhere', enabled: true, chat: chat('other') }, { id: 't4', name: 'In no chat', enabled: true }]
  const put = sessionsToArchive(start(), 'wb_sale')
  const said = archiveConcerns(put, of, tasks)
  assert.ok(said)
  assert.deepEqual([said.working, said.asking, said.unread].map((l) => l.map((s) => s.id)), [['a'], [], ['b']])
  assert.deepEqual(said.schedules, [{ id: 't1', name: 'Morning look' }])
  // One that asks is named for that alone, though it has an answer not read too.
  assert.deepEqual(archiveConcerns(put.filter((s) => s.id === 'b'), () => 'needs-approval', [])?.unread.length, 0)
  assert.equal(archiveConcerns(put.filter((s) => s.id !== 'b'), () => 'running', tasks.slice(1)), null)
})

test('what was removed or brought back on its own since is not listed, nor missed', () => {
  let put = archiveWorkbench(start(), 'wb_sale', undefined, 100)
  put = unarchiveSession(removeSession(put, 'a'), 'b')
  assert.deepEqual(archivedJobs(reread(put)).jobs[0]!.sessions.map((s) => s.id), ['c'])
  assert.deepEqual(tabs(restoreWorkbench(put, 'wb_sale').workbenches.at(-1)), [['b'], ['c', 'web:w1', 'file:/work/notes.md']])
  // Nothing left of it: let go as the state is read.
  const bare = archiveWorkbench({ ...start(), workbenches: [start().workbenches[0]!, { id: 'wb_bare', name: 'Bare', layout: pane('p1', ['a']) }] }, 'wb_bare', undefined, 100)
  assert.equal(archivedJobs(reread(bare)).jobs.length, 1)
  assert.equal(reread(removeSession(bare, 'a')).archivedWorkbenches, undefined)
  // Not listed before that either; Undo of the removal brings the session back, and the row with it.
  const emptied = removeSession(bare, 'a')
  assert.deepEqual(archivedJobs(emptied).jobs, [])
  assert.deepEqual(archivedJobs(putSessionBack(emptied, sessionBefore(bare, 'a')!)), archivedJobs(bare))
})

test('the only session of one opened from History takes the row with it', () => {
  const talk = '0a1b2c3d-0000-4000-8000-000000000001'
  const state = start()
  const put = archiveWorkbench({ ...state, sessions: state.sessions.map((s) => (s.id === 'a' ? { ...s, vendorSessionId: talk } : s)), workbenches: [state.workbenches[0]!, { id: 'wb_bare', name: 'Bare', layout: pane('p1', ['a']) }] }, 'wb_bare', undefined, 100)
  const opened = resumePastConversation(put, { vendor: 'claude', id: talk, cwd: '/work', title: 'a' })!
  assert.equal(opened.session.id, 'a')
  assert.equal(opened.state.sessions.find((s) => s.id === 'a')?.archived, undefined)
  assert.equal(opened.state.archivedWorkbenches, undefined)
})

test('Undo brings it back to its place, with its marks and what was unread and pinned', () => {
  const first = start()
  first.sessions[0]!.unread = true
  first.sessions[2]!.unread = true
  first.sessions[2]!.unreadForAgent = true
  const before = workbenchBefore(first, 'wb_sale')!
  const undone = undoArchivedWorkbench(archiveWorkbench(first, 'wb_sale', undefined, 100), before, 200)
  assert.deepEqual(undone.workbenches.map((w) => w.id), ['wb_main', 'wb_sale', 'wb_shop'])
  assert.equal(undone.activeWorkbenchId, 'wb_sale')
  assert.equal(undone.archivedWorkbenches, undefined)
  assert.deepEqual(undone.sessions, first.sessions)
  // Put away while another was shown, asleep: that one stays shown, and it is asleep again.
  const asleep: AppState = { ...first, activeWorkbenchId: 'wb_main', workbenches: first.workbenches.map((w) => (w.id === 'wb_sale' ? { ...w, asleep: true, foldedAt: 7 } : w)) }
  const back = undoArchivedWorkbench(archiveWorkbench(asleep, 'wb_sale', undefined, 100), workbenchBefore(asleep, 'wb_sale')!, 200)
  assert.deepEqual(back.workbenches, asleep.workbenches)
  assert.equal(back.activeWorkbenchId, 'wb_main')
  // Restored from the archive meanwhile: nothing is left to undo.
  assert.equal(undoArchivedWorkbench(undone, before), undone)
})

test('one is offered to be put away only when it can be', () => {
  const state = start()
  assert.deepEqual(['wb_main', 'wb_sale', 'wb_shop', 'none'].map((id) => canArchiveWorkbench(state, id)), [true, true, false, false])
  assert.equal(canArchiveWorkbench({ ...state, workbenches: [state.workbenches[1]!] }, 'wb_sale'), false)
})

test('the last of its sessions brought back on its own takes the row with it, unless a page or a file is left', () => {
  const alone = archiveWorkbench({ ...start(), workbenches: [start().workbenches[0]!, { id: 'wb_bare', name: 'Bare', layout: pane('p1', ['a']) }] }, 'wb_bare', undefined, 100)
  const out = takeOutOfArchive(alone, ['a'])
  assert.equal(out.archivedWorkbenches, undefined)
  assert.deepEqual(out.sessions, start().sessions.map((s) => (s.id === 'a' ? session('a') : s)))
  assert.equal(takeOutOfArchive(alone, ['c']), alone)
  assert.equal(takeOutOfArchive(archiveWorkbench(start(), 'wb_sale', undefined, 100), ['a', 'b', 'c']).archivedWorkbenches?.length, 1)
  const two = { ...start(), workbenches: [start().workbenches[0]!, { id: 'wb_1', name: 'One', layout: pane('p1', ['a']) }, { id: 'wb_2', name: 'Two', layout: pane('p2', ['a']) }] }
  const both = archiveWorkbench(archiveWorkbench(two, 'wb_1', undefined, 100), 'wb_2', undefined, 200)
  assert.deepEqual(archivedJobs(both).jobs.map((j) => [j.workbench.name, j.sessions.length]), [['Two', 1], ['One', 0]])
  assert.equal(takeOutOfArchive(both, ['a']).archivedWorkbenches, undefined)
})

test('one deleted from the archive leaves its sessions, listed on their own, and comes back once', () => {
  const left = forgetArchivedWorkbench(archiveWorkbench(start(), 'wb_sale', undefined, 100), 'wb_sale')
  assert.equal(left.archivedWorkbenches, undefined)
  assert.deepEqual(archivedJobs(left).alone.map((s) => s.id), ['a', 'b', 'c', 'gone'])
  const put = archiveWorkbench(start(), 'wb_sale', undefined, 100)
  const back = keepArchivedWorkbench(left, put.archivedWorkbenches![0]!)
  assert.deepEqual(archivedJobs(back), archivedJobs(put))
  assert.equal(keepArchivedWorkbench(back, put.archivedWorkbenches![0]!), back)
})

test('two windows putting away one each lose neither', () => {
  const base = start()
  base.workbenches[2] = { ...base.workbenches[2]!, layout: pane('p9', ['other']) }
  const one = diffState(base, archiveWorkbench(base, 'wb_sale', undefined, 100))
  const two = diffState(base, archiveWorkbench(base, 'wb_shop', undefined, 101))
  assert.ok(one && two)
  const both = reread(applyStatePatch(applyStatePatch(base, one), two))
  assert.deepEqual(both.archivedWorkbenches?.map((w) => w.id), ['wb_sale', 'wb_shop'])
  assert.deepEqual(both.workbenches.map((w) => w.id), ['wb_main'])
})

test('one put away while another window restores or removes the only other one is kept, in either order', () => {
  const start2 = start()
  start2.workbenches[2] = { ...start2.workbenches[2]!, layout: pane('p9', ['other']) }
  const base = archiveWorkbench(start2, 'wb_sale', undefined, 100)
  const put = diffState(base, archiveWorkbench(base, 'wb_shop', undefined, 101))!
  for (const next of [restoreWorkbench(base, 'wb_sale', 102), forgetArchivedWorkbench(base, 'wb_sale')]) {
    const gone = diffState(base, next)!
    for (const [first, second] of [[put, gone], [gone, put]] as const) {
      const both = reread(applyStatePatch(applyStatePatch(base, first), second))
      assert.deepEqual(both.archivedWorkbenches?.map((w) => w.id), ['wb_shop'])
    }
  }
})

test('a damaged save keeps what can be read, and what a newer version added', () => {
  const put = archiveWorkbench(start(), 'wb_sale', undefined, 100)
  const [kept] = put.archivedWorkbenches!
  const read = parseState({ ...JSON.parse(JSON.stringify(savedState(put))), archivedWorkbenches: [null, 7, { id: 'x', name: 'X' }, { ...kept, later: { a: 1 }, pages: 'no', archivedAt: 'no' }, kept] })
  assert.equal(read?.archivedWorkbenches?.length, 1)
  const one = read!.archivedWorkbenches![0]! as unknown as Record<string, unknown>
  assert.deepEqual([one.later, one.archivedAt, one.pages], [{ a: 1 }, 0, undefined])
})
