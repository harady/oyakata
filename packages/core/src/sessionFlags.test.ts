import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  archiveSession,
  attentionFrom,
  findPane,
  groupSessions,
  listedSessions,
  pane,
  parseState,
  setPaneSession,
  setSessionPinned,
  setSessionUnread,
  unarchiveSession,
  stampArchived,
  archivedWorktreesToRemove,
  cleanupDays,
  unreadCount,
  withAttentionMarks,
  removeSession,
  sessionBefore,
  putSessionBack,
  tabsOf,
  splitPane,
  setTabPinned,
  closePane,
  sessionsInLayout,
  type AppState,
  type Session,
} from './index.ts'

const session = (id: string, at: number, extra: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: '/work/app', title: id, createdAt: at, lastActiveAt: at, ...extra })

function stateWith(...sessions: Session[]): AppState {
  const p = pane('a')
  return {
    version: 2,
    sessions,
    workbenches: [{ id: 'w1', name: 'Main', layout: setPaneSession(p, p.id, 'b') }],
    activeWorkbenchId: 'w1',
  }
}

test('a pinned session stays at the top of its group, whatever the order', () => {
  const state = setSessionPinned(stateWith(session('a', 1), session('b', 2), session('c', 3)), 'a', true)
  const groups = groupSessions(state.sessions, { groupBy: 'folder', sortBy: 'updated', ascending: false }, { platform: 'linux', statusOf: () => 'running', startOfToday: 0 })
  assert.deepEqual(groups[0]?.sessions.map((s) => s.id), ['a', 'c', 'b'])
  assert.equal(setSessionPinned(state, 'a', false).sessions[0]?.pinned, undefined)
})

test('unread is counted for the taskbar, and archiving puts a session away from every workbench', () => {
  let state = stateWith(session('a', 1), session('b', 2), session('c', 3))
  state = setSessionUnread(setSessionUnread(state, 'a', true), 'b', true)
  assert.equal(unreadCount(state), 2)
  state = archiveSession(setSessionPinned(state, 'b', true), 'b')
  const b = state.sessions.find((s) => s.id === 'b')!
  assert.deepEqual([b.archived, b.pinned, b.unread], [true, undefined, undefined])
  assert.equal(unreadCount(state), 1)
  // Out of the pane that held it; the other tab stays.
  const held = findPane(state.workbenches[0]!.layout, (state.workbenches[0]!.layout as { id: string }).id)!
  assert.equal(held.sessionId, 'a')
  assert.deepEqual(listedSessions(state.sessions).archived.map((s) => s.id), ['b'])
  // Put away, it is not marked unread again; brought back, it is listed.
  assert.equal(setSessionUnread(state, 'b', true).sessions.find((s) => s.id === 'b')!.unread, undefined)
  assert.deepEqual(listedSessions(unarchiveSession(state, 'b').sessions).listed.map((s) => s.id), ['a', 'b', 'c'])
})

test('an archived session is in no workbench, even one an older version put it back in', () => {
  const saved = JSON.parse(JSON.stringify(stateWith(session('a', 1), session('b', 2, { archived: true }))))
  const state = parseState(saved)!
  const layout = state.workbenches[0]!.layout as { sessionId: string | null; tabs?: string[] }
  assert.deepEqual([layout.sessionId, layout.tabs], ['a', undefined])
  assert.equal(state.sessions.find((s) => s.id === 'b')?.archived, true)
})

test('the flags are kept across a restart, and only as true', () => {
  const saved = JSON.parse(JSON.stringify(setSessionPinned(setSessionUnread(stateWith(session('a', 1), session('b', 2, { archived: true })), 'a', true), 'a', true)))
  saved.sessions[1].pinned = 'yes'
  const state = parseState(saved)!
  assert.deepEqual(
    state.sessions.map((s) => [s.pinned, s.unread, s.archived]),
    [
      [true, true, undefined],
      [undefined, undefined, true],
    ],
  )
})

test('notification choices round-trip and resetting removes their overrides', async () => {
  const { notificationDelivery, parseSettings, updateSettings, createInitialState } = await import('./index.ts')
  assert.equal(notificationDelivery(undefined, 'finished'), 'system')
  const off = updateSettings(createInitialState(), { notifyFinished: false })
  const both = updateSettings(off, { notifyNeedsYou: 'sound' })
  const loaded = parseSettings(JSON.parse(JSON.stringify(both.settings)))
  assert.deepEqual([notificationDelivery(loaded, 'finished'), notificationDelivery(loaded, 'needs-you')], ['unread', 'sound'])
  assert.deepEqual(updateSettings(both, { notifyFinished: true, notifyNeedsYou: true }).settings, {})
})

test('finishing a turn and asking for the user call for the user; other changes do not', () => {
  assert.equal(attentionFrom('working', 'waiting'), 'finished')
  assert.equal(attentionFrom('working', 'quiet'), 'finished')
  assert.equal(attentionFrom('working', 'needs-approval'), 'needs-you')
  assert.equal(attentionFrom('running', 'needs-approval'), 'needs-you')
  assert.equal(attentionFrom('needs-approval', 'needs-approval'), null)
  assert.equal(attentionFrom('needs-approval', 'working'), null)
  assert.equal(attentionFrom('running', 'waiting'), null)
  assert.equal(attentionFrom('working', 'exited'), null)
  // A turn that leaves work going on in the background has not finished: the agent carries on.
  assert.equal(attentionFrom('working', 'background'), null)
  assert.equal(attentionFrom('background', 'working'), null)
})

test('the marks kept apart from the state decide which sessions are unread and when each was last active', () => {
  const base = stateWith(session('a', 1, { unread: true }), session('b', 2), session('c', 3, { archived: true }))
  const next = withAttentionMarks(base, { unread: ['b', 'c'], lastActive: { a: 10 } })
  assert.deepEqual(
    next.sessions.map((s) => [s.id, s.unread === true, s.lastActiveAt]),
    [
      ['a', false, 10],
      ['b', true, 2],
      ['c', false, 3],
    ],
  )
  assert.equal(withAttentionMarks(next, { unread: ['b'], lastActive: { a: 10 } }), next)
})

test('that another agent was the last to speak is kept over a restart, read or not', () => {
  const marked = withAttentionMarks(stateWith(session('a', 1), session('b', 2)), { unread: [], askedByAgent: ['a'], lastActive: {} })
  const again = parseState(JSON.parse(JSON.stringify(marked)))!
  assert.deepEqual(again.sessions.map((s) => [s.id, s.askedByAgent]), [['a', true], ['b', undefined]])
  assert.equal(withAttentionMarks(again, { unread: [], askedByAgent: [], lastActive: {} }).sessions[0]!.askedByAgent, undefined)
})

test('that a run ended in the middle is kept over a restart, and goes once it is read or put away', () => {
  const ids = ['a', 'b']
  const marked = withAttentionMarks(stateWith(session('a', 1), session('b', 2)), { unread: ids, personReplies: ids, endedMidway: ids, endedRuns: ['a'], lastActive: {} })
  const again = parseState(JSON.parse(JSON.stringify(marked)))!
  assert.deepEqual(again.sessions.map((s) => [s.id, s.endedMidway, s.endedRun]), [['a', true, true], ['b', true, undefined]])
  for (const read of [setSessionUnread(marked, 'a', false), archiveSession(marked, 'a'), withAttentionMarks(marked, { unread: ['b'], personReplies: ids, endedMidway: ids, endedRuns: ['a'], lastActive: {} })]) assert.equal(read.sessions[0]!.endedRun, undefined)
})

test('the mark of a turn another agent asked for goes with the unread mark, and is dropped when it goes', () => {
  const base = stateWith(session('a', 1), session('b', 2))
  const marked = withAttentionMarks(base, { unread: ['a', 'b'], forAgent: ['a', 'b'], lastActive: {} })
  assert.deepEqual(marked.sessions.map((s) => [s.id, s.unread === true, s.unreadForAgent === true]), [['a', true, true], ['b', true, true]])
  const read = withAttentionMarks(marked, { unread: ['b'], forAgent: ['a', 'b'], lastActive: {} })
  assert.deepEqual(read.sessions.map((s) => [s.id, s.unread === true, s.unreadForAgent === true]), [['a', false, false], ['b', true, true]])
  // Marked unread by the person, or read by them, it is theirs again.
  assert.equal(setSessionUnread(marked, 'a', true).sessions[0]!.unreadForAgent, undefined)
  assert.equal(setSessionUnread(marked, 'a', false).sessions[0]!.unreadForAgent, undefined)
  // Put away, it has no mark; the undo puts back what it had.
  const away = archiveSession(marked, 'a')
  assert.deepEqual([away.sessions[0]!.unread, away.sessions[0]!.unreadForAgent], [undefined, undefined])
  assert.equal(setSessionUnread(unarchiveSession(away, 'a'), 'a', true, true).sessions[0]!.unreadForAgent, true)
})

test('an archived session notes when, and its worktree becomes eligible for cleanup a month after that or its last use', () => {
  const DAY = 24 * 60 * 60 * 1000
  const tree = (name: string, existing = false) => ({ root: '/r', path: `/r/.claude/worktrees/${name}`, branch: `worktree-${name}`, ...(existing ? { existing: true as const } : {}) })
  const s = (id: string, extra: Partial<Session>): Session => ({ id, vendor: 'shell', cwd: '/r', title: id, createdAt: 0, ...extra })
  let state: AppState = {
    version: 2,
    sessions: [
      s('old', { worktree: tree('old') }),
      s('used', { worktree: tree('used'), lastActiveAt: 35 * DAY }),
      s('there', { worktree: tree('there', true) }),
      s('shared', { worktree: tree('shared') }),
      s('other', { worktree: tree('shared') }),
      s('plain', {}),
    ],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 'other' } }],
    activeWorkbenchId: 'wb',
  }
  for (const id of ['old', 'used', 'there', 'shared', 'plain']) state = archiveSession(state, id, 1 * DAY)
  assert.equal(state.sessions.find((x) => x.id === 'old')?.archivedAt, 1 * DAY)
  // Not yet a month.
  assert.deepEqual(archivedWorktreesToRemove(state, 20 * DAY), [])
  // A shorter time asked for in the cleanup window lists it earlier.
  assert.deepEqual(archivedWorktreesToRemove(state, 10 * DAY, 7).map((w) => w.sessionId), ['old'])
  // A month on: its own worktree, not one there already, not one another session still works in.
  assert.deepEqual(archivedWorktreesToRemove(state, 31 * DAY).map((w) => w.sessionId), ['old'])
  assert.deepEqual(archivedWorktreesToRemove(state, 31 * DAY)[0], { sessionId: 'old', root: '/r', path: '/r/.claude/worktrees/old', branch: 'worktree-old' })
  // Used after it was archived: a month after that.
  assert.deepEqual(archivedWorktreesToRemove(state, 66 * DAY).map((w) => w.sessionId).sort(), ['old', 'used'])
  // Back from the archive: kept, and the time goes.
  const back = unarchiveSession(state, 'old')
  assert.equal(back.sessions.find((x) => x.id === 'old')?.archivedAt, undefined)
  assert.ok(!archivedWorktreesToRemove(back, 99 * DAY).some((w) => w.sessionId === 'old'))
  // Kept through a save and a load.
  assert.equal(parseState(JSON.parse(JSON.stringify(state)))?.sessions.find((x) => x.id === 'old')?.archivedAt, 1 * DAY)
  // Archived before it was noted: taken to be now, never at once.
  const unnoted: AppState = { ...state, sessions: state.sessions.map((x) => (x.id === 'old' ? { ...x, archivedAt: undefined } : x)) }
  const stamped = stampArchived(unnoted, 50 * DAY)
  assert.equal(stamped.sessions.find((x) => x.id === 'old')?.archivedAt, 50 * DAY)
  assert.equal(stampArchived(stamped, 60 * DAY), stamped)
})

test('the cleanup window takes only the days it offers, and anything else is the usual 30', () => {
  assert.equal(cleanupDays(7), 7)
  assert.equal(cleanupDays(90), 90)
  for (const bad of [0, 1, -5, 30.5, 365, '7', null, undefined, NaN]) assert.equal(cleanupDays(bad), 30)
})

test('when the person\'s turn ended is kept only while the session waits for them', () => {
  const marked = withAttentionMarks(stateWith(session('a', 1)), { unread: ['a'], lastActive: {}, yourTurnAt: { a: 7 } })
  assert.equal(marked.sessions[0]!.yourTurnAt, 7)
  assert.equal(parseState(JSON.parse(JSON.stringify(marked)))!.sessions[0]!.yourTurnAt, 7)
  assert.equal(setSessionUnread(marked, 'a', false).sessions[0]!.yourTurnAt, undefined)
  assert.equal(archiveSession(marked, 'a').sessions[0]!.yourTurnAt, undefined)
  const restored = unarchiveSession(archiveSession(marked, 'a'), 'a')
  assert.equal(setSessionUnread(restored, 'a', true, false, marked.sessions[0]!.yourTurnAt).sessions[0]!.yourTurnAt, 7)
  assert.equal(withAttentionMarks(marked, { unread: [], lastActive: {}, yourTurnAt: { a: 7 } }).sessions[0]!.yourTurnAt, undefined)
})

test('a removed session comes back as it was: in the list where it was, in its pane at its place, shown and pinned as it was', () => {
  const p = pane('a')
  let layout = setPaneSession(setPaneSession(p, p.id, 'b'), p.id, 'c')
  layout = setTabPinned(layout, p.id, 'b', true)
  layout = setPaneSession(layout, p.id, 'b')
  const state: AppState = {
    version: 2,
    sessions: [session('a', 1), session('b', 2, { vendorSessionId: 'conv-b', pinned: true }), session('c', 3)],
    workbenches: [{ id: 'w1', name: 'Main', layout }, { id: 'w2', name: 'Other', layout: pane('b') }],
    activeWorkbenchId: 'w1',
  }
  const before = sessionBefore(state, 'b')!
  const removed = removeSession(state, 'b')
  assert.equal(removed.sessions.some((s) => s.id === 'b'), false)
  const back = putSessionBack(removed, before)
  assert.deepEqual(back.sessions, state.sessions)
  assert.deepEqual(findPane(back.workbenches[0]!.layout, p.id), findPane(state.workbenches[0]!.layout, p.id))
  assert.deepEqual(tabsOf(findPane(back.workbenches[1]!.layout, state.workbenches[1]!.layout.id)!), ['b'])
  // Once there, it is not put back twice.
  assert.equal(putSessionBack(back, before), back)
})

test('a removed session whose pane has gone comes back in another pane, and one not shown comes back only to the list', () => {
  const first = pane('a')
  const { layout, paneId } = splitPane(first, first.id, 'right', 'b')
  const state: AppState = { version: 2, sessions: [session('a', 1), session('b', 2), session('z', 3)], workbenches: [{ id: 'w1', name: 'Main', layout }], activeWorkbenchId: 'w1' }
  const before = sessionBefore(state, 'b')!
  const gone = removeSession(state, 'b')
  const closed = { ...gone, workbenches: [{ ...gone.workbenches[0]!, layout: closePane(gone.workbenches[0]!.layout, paneId) }] }
  const back = putSessionBack(closed, before)
  assert.deepEqual(sessionsInLayout(back.workbenches[0]!.layout), ['a', 'b'])
  const unseen = sessionBefore(state, 'z')!
  assert.deepEqual(unseen.places, [])
  const z = putSessionBack(removeSession(state, 'z'), unseen)
  assert.deepEqual(z.sessions.map((s) => s.id), ['a', 'b', 'z'])
  assert.deepEqual(z.workbenches, state.workbenches)
})
