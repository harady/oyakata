import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanWorktree, createInitialState, parseState, savedState, withoutOtherWorktrees, worktreesToDelete, type AppState, type Session } from './index.ts'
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
  // One that was there already has none: nothing is deleted with it.
  assert.equal(cleanWorktree({ ...web, existing: true })!.others, undefined)
})

test('an agent is given the worktree of a repository in place of its main folder', () => {
  const { settings } = setRepositoryPreference(createInitialState(), '/work/web', { folders: ['/work/api', '/work/api/docs', '/notes'] }, 'linux')
  assert.deepEqual(otherProjectFolders(settings, { cwd: web.path, worktree: web }), [web.others[0]!.path, `${web.others[0]!.path}/docs`, '/notes'])
  assert.deepEqual(otherProjectFolders(settings, { cwd: '/work/web' }), ['/work/api', '/work/api/docs', '/notes'])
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
