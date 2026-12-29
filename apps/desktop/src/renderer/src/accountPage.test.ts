import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pane, type AppState, type Session } from '@oyakata/core'
import { pageForAccount } from './accountPage.ts'

const work = { name: 'Work', folder: '/home/me/.claude-work' }
const there = 'ssh://dev-box/work/app'

function stateWith(page: Partial<Session>, settings: AppState['settings'] = {}): AppState {
  return {
    version: 2,
    sessions: [{ id: 'page', vendor: 'claude', cwd: '/w/api', title: 'New session', createdAt: 1, draft: true, ...page }],
    workbenches: [{ id: 'wb', name: 'Main', layout: pane('page') }],
    activeWorkbenchId: 'wb',
    settings,
  } as AppState
}
const shown = (s: AppState) => s.sessions[0]!

test("the permission mode is the one remembered for the page's own folder", () => {
  const settings = { rememberedPermissions: { [there]: { claude: 'bypassPermissions' }, '/w/api': { claude: 'plan' } } }
  const moved = shown(pageForAccount(stateWith({ cwd: there, launch: { permission: 'bypassPermissions' } }, settings), 'page', 'claude', work, '/w/api', false))
  assert.equal(moved.cwd, '/w/api')
  assert.equal(moved.launch?.permission, 'plan')
  const none = shown(pageForAccount(stateWith({ cwd: there, launch: { permission: 'bypassPermissions' } }, { rememberedPermissions: { [there]: { claude: 'bypassPermissions' } } }), 'page', 'claude', work, '/w/api', true))
  assert.equal(none.launch?.permission, undefined)
})

test('a page of this computer for the same agent keeps what was picked on it', () => {
  const page = shown(pageForAccount(stateWith({ launch: { permission: 'plan' } }), 'page', 'claude', work, '/w/web', false))
  assert.equal(page.cwd, '/w/api')
  assert.equal(page.launch?.permission, 'plan')
  assert.deepEqual(page.account, work)
})

test('a new page has the worktree on where its folder remembers it', () => {
  const settings = { rememberedWorktrees: ['/w/api'] }
  assert.equal(shown(pageForAccount(stateWith({}, settings), 'page', 'claude', work, '/w/api', true)).useWorktree, true)
  assert.equal(shown(pageForAccount(stateWith({}, settings), 'page', 'claude', work, '/w/api', false)).useWorktree, undefined)
})
