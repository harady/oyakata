import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from './index.ts'
import { EMPTY_SHELF, archiveProject, parseShelf, projectsComingBack, runningSessions, setProjectPinned, shelfAsListed, shelfKeysOf, shelveGroups, unarchiveProject } from './projectShelf.ts'

const session = (id: string): Session => ({ id, vendor: 'claude', cwd: '/work', title: id, createdAt: 1 }) as Session
const group = (key: string, ...ids: string[]) => ({ key, label: key, detail: `/${key}`, sessions: ids.map(session) })
const any = () => true

test('a pinned project goes first and the others keep their order', () => {
  const groups = [group('a', '1'), group('b', '2'), group('c', '3')]
  const { shown } = shelveGroups(groups, setProjectPinned(EMPTY_SHELF, 'c', true), any)
  assert.deepEqual(shown.map((g) => g.key), ['c', 'a', 'b'])
})

test('pinned projects keep the order the list had them in, and unpinning puts one back', () => {
  const groups = [group('a', '1'), group('b', '2'), group('c', '3')]
  const both = setProjectPinned(setProjectPinned(EMPTY_SHELF, 'c', true), 'b', true)
  assert.deepEqual(shelveGroups(groups, both, any).shown.map((g) => g.key), ['b', 'c', 'a'])
  assert.deepEqual(shelveGroups(groups, setProjectPinned(both, 'c', false), any).shown.map((g) => g.key), ['b', 'a', 'c'])
})

test('an archived project leaves the list and is listed as archived', () => {
  const groups = [group('a', '1'), group('b', '2', '3')]
  const shelf = archiveProject(EMPTY_SHELF, 'b', ['2', '3'])
  const out = shelveGroups(groups, shelf, any)
  assert.deepEqual(out.shown.map((g) => g.key), ['a'])
  assert.deepEqual(out.archived.map((g) => g.key), ['b'])
  assert.equal(out.shelf, shelf)
})

test('archiving takes the pin off, and bringing it back does not pin it again', () => {
  const pinned = setProjectPinned(EMPTY_SHELF, 'b', true)
  const archived = archiveProject(pinned, 'b', ['2'])
  assert.deepEqual(archived.pinned, [])
  assert.deepEqual(unarchiveProject(archived, 'b'), EMPTY_SHELF)
})

test('a session started in an archived project brings it back, and the shelf forgets it', () => {
  const shelf = archiveProject(EMPTY_SHELF, 'b', ['2'])
  const groups = [group('a', '1'), group('b', '2', '9')]
  const back = projectsComingBack(groups, shelf, any, () => 'not-started')
  assert.deepEqual([...back], ['b'])
  const out = shelveGroups(groups, shelf, any, back)
  assert.deepEqual(out.shown.map((g) => g.key), ['a', 'b'])
  assert.deepEqual(out.archived, [])
  assert.deepEqual(out.shelf, EMPTY_SHELF)
})

test('an old session that runs again brings the project back, even a working or approval one', () => {
  const shelf = archiveProject(EMPTY_SHELF, 'b', ['2', '3'])
  const groups = [group('a', '1'), group('b', '2', '3')]
  for (const status of ['working', 'needs-approval', 'waiting'] as const) {
    const back = projectsComingBack(groups, shelf, any, (id) => (id === '3' ? status : 'exited'))
    assert.deepEqual([...back], ['b'], status)
  }
  assert.deepEqual([...projectsComingBack(groups, shelf, any, () => 'exited')], [])
})

test('a project comes back whole: the sessions a filter hides count, and one that is not a project does not', () => {
  const shelf = archiveProject(EMPTY_SHELF, 'b', ['2'])
  const whole = [group('b', '2', '3')]
  assert.deepEqual([...projectsComingBack(whole, shelf, any, (id) => (id === '3' ? 'working' : 'exited'))], ['b'])
  assert.deepEqual([...projectsComingBack(whole, shelf, () => false, () => 'working')], [])
})

test('a project that is not in the list now (a filter, or no session) stays archived and pinned', () => {
  const shelf = setProjectPinned(archiveProject(EMPTY_SHELF, 'b', ['2']), 'z', true)
  const out = shelveGroups([group('a', '1')], shelf, any)
  assert.equal(out.shelf, shelf)
  assert.deepEqual(out.shown.map((g) => g.key), ['a'])
})

test('only the groups that are projects are shelved', () => {
  const shelf = setProjectPinned(archiveProject(EMPTY_SHELF, 'b', ['2']), 'c', true)
  const heading = { key: 'status:done', label: 'Done', sessions: [session('5')] }
  const groups = [group('a', '1'), group('b', '2'), group('c', '3'), heading]
  const out = shelveGroups(groups, shelf, (g) => g.detail !== undefined)
  assert.deepEqual(out.shown.map((g) => g.key), ['c', 'a', 'status:done'])
  assert.deepEqual(out.archived.map((g) => g.key), ['b'])
})

test('a project with a session that runs is not one to archive', () => {
  const sessions = [session('1'), session('2'), session('3')]
  const status = (id: string) => (id === '1' ? 'working' : id === '2' ? 'exited' : 'not-started') as 'working' | 'exited' | 'not-started'
  assert.deepEqual(runningSessions(sessions, status).map((s) => s.id), ['1'])
  assert.deepEqual(runningSessions(sessions, () => 'waiting').map((s) => s.id), ['1', '2', '3'])
  assert.deepEqual(runningSessions(sessions, () => 'not-started'), [])
})

test('what was saved is read back, and nonsense is dropped', () => {
  const shelf = setProjectPinned(archiveProject(EMPTY_SHELF, 'b', ['2']), 'a', true)
  assert.deepEqual(parseShelf(JSON.parse(JSON.stringify(shelf))), shelf)
  assert.deepEqual(parseShelf(null), EMPTY_SHELF)
  assert.deepEqual(parseShelf('x'), EMPTY_SHELF)
  assert.deepEqual(parseShelf({ pinned: ['a', 3, '', 'a'], archived: { b: ['1', 2], c: 'x', '': ['1'] } }), { pinned: ['a'], archived: { b: ['1'] } })
})

test('what was saved under each path of one project holds for the project they are listed as', () => {
  const same = new Map([['/data/shop', { key: '/home/me/shop', folder: '/home/me/shop' }]])
  const saved = archiveProject(archiveProject(EMPTY_SHELF, '/home/me/shop', ['1']), '/data/shop', ['2'])
  const groups = [group('/home/me/shop', '1', '2'), group('other', '3')]
  const back = projectsComingBack(groups, shelfAsListed(saved, same), any, () => 'not-started')
  assert.equal(back.size, 0)
  assert.deepEqual(shelveGroups(groups, shelfAsListed(saved, same), any, back).archived.map((g) => g.key), ['/home/me/shop'])
  // Archived under one path only, it is listed: the other's sessions were never put away.
  const half = archiveProject(EMPTY_SHELF, '/data/shop', ['2'])
  assert.deepEqual([...projectsComingBack(groups, shelfAsListed(half, same), any, () => 'not-started')], ['/home/me/shop'])
  // A pin under either path pins it.
  assert.deepEqual(shelfAsListed(setProjectPinned(EMPTY_SHELF, '/data/shop', true), same).pinned, ['/home/me/shop'])
  assert.equal(shelfAsListed(saved, new Map()), saved)
})

test('a project that a session brings back is off the shelf under all its paths, and stays when the session ends', () => {
  const same = new Map([['/data/shop', { key: '/home/me/shop', folder: '/home/me/shop' }]])
  const all = ['1', '2']
  const saved = ['/home/me/shop', '/data/shop', '/other'].reduce((shelf, path) => archiveProject(shelf, path, all), EMPTY_SHELF)
  // By path, the one whose session runs again comes back.
  const back = projectsComingBack([group('/home/me/shop', '1'), group('/data/shop', '2')], saved, any, (id) => (id === '2' ? 'working' : 'not-started'))
  assert.deepEqual([...back], ['/data/shop'])
  const next = shelfKeysOf(back, saved, same).reduce(unarchiveProject, saved)
  assert.deepEqual(Object.keys(next.archived), ['/other'])
  assert.equal(projectsComingBack([group('/home/me/shop', '1', '2')], shelfAsListed(next, same), any, () => 'exited').size, 0)
  assert.deepEqual(shelveGroups([group('/home/me/shop', '1', '2')], shelfAsListed(next, same), any).archived, [])
  assert.deepEqual(shelfKeysOf(new Set(), saved, same), [])
})
