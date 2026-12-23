import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  createInitialState,
  DEFAULT_LIST_VIEW,
  groupSessions,
  isScratchFolder,
  isDefaultListView,
  parseListView,
  parseState,
  projectKey,
  sameProjects,
  touchSession,
  type ListContext,
  type Session,
  type SessionStatus,
} from './index.ts'

// Local times: the date groups follow the computer's calendar.
const NOW = new Date(2026, 10, 28, 12).getTime()
const TODAY = new Date(2026, 10, 28).getTime()
const HOUR = 3600_000

function s(id: string, cwd: string, createdAt: number, extra: Partial<Session> = {}): Session {
  return { id, vendor: 'claude', cwd, title: id, createdAt, ...extra }
}

function ctx(statuses: Record<string, SessionStatus> = {}): ListContext {
  return { platform: 'linux', statusOf: (id) => statuses[id] ?? 'not-started', startOfToday: TODAY }
}

const labels = (groups: { label: string; sessions: Session[] }[]) => groups.map((g) => [g.label, g.sessions.map((x) => x.id)])

test('the default is by folder, last updated first', () => {
  assert.deepEqual(DEFAULT_LIST_VIEW, { groupBy: 'folder', sortBy: 'updated', ascending: false })
  assert.equal(isDefaultListView(parseListView(undefined)), true)
  // What an older version saved for the grouping and the direction is read as the default; A to Z goes with the name.
  assert.deepEqual(parseListView({ groupBy: 'status', sortBy: 'bogus', ascending: true }), DEFAULT_LIST_VIEW)
  assert.deepEqual(parseListView({ sortBy: 'name' }), { groupBy: 'folder', sortBy: 'name', ascending: true })
  assert.deepEqual(parseListView({ projectsBy: 'hand' }), { ...DEFAULT_LIST_VIEW, projectsBy: 'hand' })
  assert.equal(isDefaultListView(parseListView({ projectsBy: 'hand' })), false)
})

test('sessions started without a project share one group, each in a folder of its own', () => {
  const sessions = [s('a', '/home/me/Oyakata/scratch/2026-01-01-aa', NOW - HOUR), s('b', '/home/me/Oyakata/scratch/2026-01-02-bb', NOW - 2 * HOUR), s('c', '/work/api', NOW - 3 * HOUR)]
  assert.deepEqual(labels(groupSessions(sessions, DEFAULT_LIST_VIEW, ctx())), [['No project', ['a', 'b']], ['api', ['c']]])
  assert.equal(isScratchFolder('/home/me/Oyakata/scratch/x'), true)
  assert.equal(isScratchFolder('/home/me/Oyakata/scratch'), false)
  assert.equal(isScratchFolder('/data/scratch/x'), false)
  assert.equal(isScratchFolder('/work/api'), false)
})

test('by folder, the most recently active project and session come first', () => {
  const sessions = [
    s('a1', '/work/api', NOW - 5 * HOUR, { lastActiveAt: NOW - HOUR }),
    s('b1', '/work/web', NOW - 2 * HOUR),
    s('a2', '/work/api/', NOW - 3 * HOUR),
  ]
  assert.deepEqual(labels(groupSessions(sessions, DEFAULT_LIST_VIEW, ctx())), [
    ['api', ['a1', 'a2']],
    ['web', ['b1']],
  ])
  // Sorted by creation instead, web's session is the newest.
  assert.deepEqual(labels(groupSessions(sessions, { ...DEFAULT_LIST_VIEW, sortBy: 'created' }, ctx())), [
    ['web', ['b1']],
    ['api', ['a2', 'a1']],
  ])
})

test('by name, projects and sessions go A to Z when ascending', () => {
  const sessions = [s('zeta', '/w/web', 1), s('alpha', '/w/web', 2), s('beta', '/w/api', 3)]
  const groups = groupSessions(sessions, { groupBy: 'folder', sortBy: 'name', ascending: true }, ctx())
  assert.deepEqual(labels(groups), [
    ['api', ['beta']],
    ['web', ['alpha', 'zeta']],
  ])
})

test('Windows folders match regardless of case and separators', () => {
  assert.equal(projectKey('C:\\Work\\API\\', 'win32'), projectKey('c:/work/api', 'win32'))
  assert.notEqual(projectKey('/Work/API', 'linux'), projectKey('/work/api', 'linux'))
  const groups = groupSessions([s('a', 'C:\\Work\\Api', 1), s('b', 'c:\\work\\api', 2)], DEFAULT_LIST_VIEW, { ...ctx(), platform: 'win32' })
  assert.equal(groups.length, 1)
})

test('two folders with the same name are told apart by their parent', () => {
  const groups = groupSessions([s('a', '/one/app', 1), s('b', '/two/app', 2), s('c', '/x/docs', 3)], DEFAULT_LIST_VIEW, ctx())
  assert.deepEqual(groups.map((g) => g.label), ['docs', 'two/app', 'one/app'])
})

test('by status, groups go Needs you, Working, Done, Idle and empty groups are left out', () => {
  const sessions = [s('w', '/a', 1), s('q', '/a', 2), s('ask', '/a', 3), s('off', '/a', 4), s('idle', '/a', 5), s('bg', '/a', 6)]
  const status = { w: 'working', q: 'quiet', ask: 'needs-approval', off: 'exited', idle: 'running', bg: 'background' } as const
  const groups = groupSessions(sessions, { ...DEFAULT_LIST_VIEW, groupBy: 'status' }, ctx(status))
  assert.deepEqual(labels(groups), [
    ['Needs you', ['ask']],
    ['Working', ['w']],
    ['Working in background', ['bg']],
    ['Done', ['q']],
    ['Idle', ['idle']],
    ['Not running', ['off']],
  ])
})

test('a saved status filter applies before grouping and sorting, including estimated status', () => {
  const sessions = [s('waiting', '/a', 2), s('working', '/b', 3, { pinned: true }), s('quiet', '/a', 1)]
  const statuses = { waiting: 'waiting', working: 'working', quiet: 'quiet' } as const
  const saved = parseListView({ sortBy: 'created', statusFilter: 'status:attention' })
  assert.equal(saved.statusFilter, 'status:attention')
  assert.equal(isDefaultListView(parseListView({ statusFilter: saved.statusFilter })), false)
  assert.equal(isDefaultListView(parseListView({ statusFilter: 'unknown' })), true)
  // A filter an older version offered (one status of its own) is read as none.
  assert.equal(isDefaultListView(parseListView({ statusFilter: 'status:waiting' })), true)
  assert.deepEqual(labels(groupSessions(sessions, saved, ctx(statuses))), [['a', ['waiting', 'quiet']]])
  assert.deepEqual(labels(groupSessions(sessions, { ...saved, groupBy: 'status' }, ctx(statuses))), [['Done', ['waiting', 'quiet']]])
  // Working takes a subagent running in the background as well.
  const background = [s('now', '/a', 1), s('bg', '/a', 2), s('idle', '/a', 3)]
  const kinds = { now: 'working', bg: 'background', idle: 'running' } as const
  assert.deepEqual(labels(groupSessions(background, parseListView({ statusFilter: 'status:working' }), ctx(kinds))), [['a', ['bg', 'now']]])
})

test('the detached filter uses Git paths and leaves other rows and older views intact', () => {
  const tree = { root: '/app', path: '/trees/one', branch: 'feature/one' }
  const sessions = [
    s('root', '/app', 1),
    s('detached', '/trees/one/src', 3, { worktree: tree }),
    s('branch', '/trees/two', 2, { worktree: { ...tree, path: '/trees/two', branch: '' } }),
  ]
  const checkoutContext = { ...ctx(), detachedWorktrees: new Set(['/trees/one']) }
  assert.deepEqual(labels(groupSessions(sessions, parseListView({}), checkoutContext)), [['src', ['detached']], ['app', ['branch', 'root']]])
  const hiding = { ...checkoutContext, hideDetached: true }
  assert.deepEqual(labels(groupSessions(sessions, parseListView({}), hiding)), [['app', ['branch', 'root']]])
  assert.deepEqual(groupSessions(sessions, { ...parseListView({}), projectFilter: '/app/src' }, hiding), [])
  // An older version kept this in the view; it is a setting now, so what was saved there is ignored.
  assert.equal(isDefaultListView(parseListView({ hideDetached: true })), true)
})

test('by date, sessions fall into today, yesterday, the last week, the last month and older', () => {
  const sessions = [
    s('today', '/a', TODAY + HOUR),
    s('yday', '/a', TODAY - 2 * HOUR),
    s('week', '/a', TODAY - 3 * 24 * HOUR),
    s('month', '/a', TODAY - 20 * 24 * HOUR),
    s('old', '/a', TODAY - 90 * 24 * HOUR),
  ]
  const view = { ...DEFAULT_LIST_VIEW, groupBy: 'date' as const }
  assert.deepEqual(groupSessions(sessions, view, ctx()).map((g) => g.label), ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older'])
  assert.deepEqual(groupSessions(sessions, { ...view, ascending: true }, ctx()).map((g) => g.label)[0], 'Older')
})

test('no grouping gives one list; no sessions give no groups', () => {
  assert.deepEqual(labels(groupSessions([s('a', '/x', 1), s('b', '/y', 2)], { ...DEFAULT_LIST_VIEW, groupBy: 'none' }, ctx())), [['', ['b', 'a']]])
  assert.deepEqual(groupSessions([], { ...DEFAULT_LIST_VIEW, groupBy: 'none' }, ctx()), [])
})

test('activity is recorded on the session and kept through a save and load', () => {
  const { state, session } = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' })
  const touched = touchSession(state, session.id, NOW)
  assert.equal(touched.sessions[0]!.lastActiveAt, NOW)
  assert.equal(touchSession(touched, session.id, NOW), touched)
  assert.equal(parseState(JSON.parse(JSON.stringify(touched)))!.sessions[0]!.lastActiveAt, NOW)
  const broken = JSON.parse(JSON.stringify(touched))
  broken.sessions[0].lastActiveAt = 'yesterday'
  assert.equal('lastActiveAt' in parseState(broken)!.sessions[0]!, false)
})

test('a project opened through a link is one with its worktrees, and with the folder opened directly', () => {
  const tree = { path: '/data/shop/.worktrees/try', root: '/data/shop', branch: 'try' }
  const sessions = [
    s('worktree', tree.path, NOW - HOUR, { worktree: tree }),
    s('linked', '/home/me/shop', NOW - 3 * HOUR),
    s('direct', '/data/shop', NOW - 2 * HOUR),
    s('other', '/home/me/other/shop', NOW - 4 * HOUR),
  ]
  const places: Record<string, string> = { '/home/me/shop': '/data/shop', '/data/shop': '/data/shop', '/home/me/other/shop': '/home/me/other/shop' }
  const same = sameProjects(sessions, (folder) => places[folder], 'linux')
  const groups = groupSessions(sessions, DEFAULT_LIST_VIEW, { ...ctx(), sameProjects: same })
  // Listed by the path of the oldest session; a folder of the same name elsewhere stays apart.
  assert.deepEqual(groups.map((g) => [g.key, g.detail, g.sessions.map((x) => x.id)]), [
    ['/home/me/shop', '/home/me/shop', ['worktree', 'direct', 'linked']],
    ['/home/me/other/shop', '/home/me/other/shop', ['other']],
  ])
  // A filter saved with either path shows the whole project.
  for (const projectFilter of ['/home/me/shop', '/data/shop']) {
    assert.equal(groupSessions(sessions, { ...DEFAULT_LIST_VIEW, projectFilter }, { ...ctx(), sameProjects: same })[0]?.sessions.length, 3)
  }
  // Nothing is joined by a place that is not known.
  assert.equal(sameProjects(sessions, () => undefined, 'linux').size, 0)
})
