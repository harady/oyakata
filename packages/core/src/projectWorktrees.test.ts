import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanWorktree, createInitialState, parseState, savedState, withoutOtherWorktrees, withWorktreesMadeWith, worktreesToDelete, type AppState, type Session } from './index.ts'
import { otherProjectFolders, placeName, viewableFolders } from './projectFolders.ts'
import { setRepositoryPreference } from './repositoryPreferences.ts'
import { trustFolder } from './settings.ts'

const at = (root: string) => ({ root, path: `${root}/.claude/worktrees/calm-otter`, branch: 'worktree-calm-otter' })
const web = { ...at('/work/web'), others: [at('/work/api')] }
const session = (id: string, cwd: string, worktree?: Session['worktree']): Session => ({ id, vendor: 'claude', cwd, title: id, createdAt: 1, ...(worktree ? { worktree } : {}) })
const withSessions = (...sessions: Session[]): AppState => ({ ...createInitialState(), sessions })

test('a session keeps the worktrees made with its own, and only what is usable of them', () => {
  const state = withSessions(session('a', web.path, web))
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(savedState(state))))!.sessions[0]!.worktree, web)
  assert.deepEqual(cleanWorktree({ ...web, others: [{ root: '/x' }, null, { ...at('/work/api'), others: [at('/y')] }] }), web)
  assert.equal(cleanWorktree({ ...at('/work/web'), others: 'api' })!.others, undefined)
  // One that was there already keeps them too, but nothing is deleted with it.
  const there = { ...web, existing: true as const }
  assert.deepEqual(cleanWorktree(there), there)
  const joined = withSessions(session('b', web.path, there))
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(savedState(joined))))!.sessions[0]!.worktree, there)
  assert.deepEqual(worktreesToDelete(joined.sessions, joined.sessions[0]!), [])
})

test('an agent is given the worktree of a repository in place of its main folder', () => {
  const { settings } = setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api', '/work/api/docs', '/notes'] }, 'linux')
  assert.deepEqual(otherProjectFolders(settings, { cwd: web.path, worktree: web }), [web.others[0]!.path, `${web.others[0]!.path}/docs`, '/notes'])
  assert.deepEqual(otherProjectFolders(settings, { cwd: '/work/web' }), ['/work/api', '/work/api/docs', '/notes'])
})

test('a second session in one of the worktrees works in the others too', () => {
  const { settings } = setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api', '/notes'] }, 'linux')
  const found = { ...at('/work/web'), existing: true as const }
  const first = session('a', web.path, web)
  const worktree = withWorktreesMadeWith(found, [session('x', '/work/web'), first])
  assert.deepEqual(worktree, { ...found, others: web.others })
  assert.deepEqual(otherProjectFolders(settings, { cwd: web.path, worktree }), [web.others[0]!.path, '/notes'])
  // One nothing was made with, or on another branch since, is as it was found.
  assert.equal(withWorktreesMadeWith(found, [session('a', web.path, at('/work/web'))]), found)
  const moved = { ...found, branch: 'elsewhere' }
  assert.equal(withWorktreesMadeWith(moved, [first]), moved)
  assert.deepEqual(otherProjectFolders(settings, { cwd: web.path, worktree: found }), ['/work/api', '/notes'])
  // What was set for the project is found by the link it was opened at, for this one too.
  assert.equal(withWorktreesMadeWith(found, [session('a', web.path, { ...web, openedAt: '/link/web' })]).openedAt, '/link/web')
})

test('folders in worktrees of one name are told apart by their repositories', () => {
  const session = { cwd: web.path, worktree: web }
  assert.deepEqual([web.path, web.others[0]!.path, `${web.others[0]!.path}/docs`, '/notes'].map((folder) => placeName(session, folder)), ['web', 'api', 'docs', 'notes'])
})

test('another folder of the session’s own repository is the one in its worktree', () => {
  const { settings } = setRepositoryPreference(createInitialState(), '/mono/web', { folders: ['/mono/api'] }, 'linux')
  const tree = at('/mono')
  assert.deepEqual(otherProjectFolders(settings, { cwd: `${tree.path}/web`, worktree: tree }), [`${tree.path}/api`])
})

test('the side panel shows the worktrees of trusted folders', () => {
  const { settings } = trustFolder(setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api', '/strange'] }, 'linux'), '/work/api')
  assert.deepEqual(viewableFolders(settings, { cwd: web.path, worktree: web }), [web.path, web.others[0]!.path])
})

test('the worktrees made with a session’s own are deleted with it, but for one another session works in', () => {
  const a = session('a', web.path, web)
  assert.deepEqual(worktreesToDelete([a], a).map((t) => t.root), ['/work/api', '/work/web'])
  assert.deepEqual(worktreesToDelete([a, session('b', `${web.others[0]!.path}/src`)], a).map((t) => t.root), ['/work/web'])
  assert.deepEqual(worktreesToDelete([a, session('b', web.path, web)], a), [])
})

test('a session forgets the ones that were deleted when another could not be', () => {
  const state = withSessions(session('a', web.path, { ...web, others: [at('/work/api'), at('/work/docs')] }))
  const left = withoutOtherWorktrees(state, 'a', [at('/work/api').path])
  assert.deepEqual(left.sessions[0]!.worktree!.others, [at('/work/docs')])
  assert.equal('others' in withoutOtherWorktrees(left, 'a', [at('/work/docs').path]).sessions[0]!.worktree!, false)
})
