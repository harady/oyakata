import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanWorktree,
  groupSessions,
  isWorktreeName,
  openDraft,
  parseState,
  startDraft,
  updateDraft,
  worktreeBranch,
  worktreeName,
  createInitialState,
  type AppState,
} from './index.ts'

test('a worktree gets a three-word name, none taken, and a branch named after it', () => {
  let n = 0
  const sequence = () => [0, 0, 0, 0.5, 0.5, 0.5][n++ % 6]!
  const first = worktreeName([], sequence)
  assert.match(first, /^[a-z]+-[a-z]+-[a-z]+$/)
  assert.ok(isWorktreeName(first))
  n = 0
  assert.notEqual(worktreeName([first], sequence), first)
  assert.equal(worktreeBranch('bright-running-fox'), 'worktree-bright-running-fox')
  assert.equal(isWorktreeName('../etc'), false)
})

test('a draft started in a worktree runs there, keeping its repository and branch', () => {
  const opened = openDraft(createInitialState(), { vendor: 'shell', cwd: '/work/app' })
  const id = opened.session.id
  let state: AppState = updateDraft(opened.state, id, { useWorktree: true })
  assert.equal(state.sessions.find((s) => s.id === id)?.useWorktree, true)
  state = startDraft(state, id, { worktree: { cwd: '/work/app/.claude/worktrees/calm-fox', path: '/work/app/.claude/worktrees/calm-fox', root: '/work/app', branch: 'worktree-calm-fox' } })
  const s = state.sessions.find((x) => x.id === id)!
  assert.deepEqual([s.cwd, s.worktree, s.useWorktree, s.draft], ['/work/app/.claude/worktrees/calm-fox', { path: '/work/app/.claude/worktrees/calm-fox', root: '/work/app', branch: 'worktree-calm-fox' }, undefined, undefined])
  // Kept across a restart; a broken one is dropped.
  const saved = JSON.parse(JSON.stringify(state))
  assert.deepEqual(parseState(saved)!.sessions.find((x) => x.id === s.id)?.worktree, s.worktree)
  saved.sessions.find((x: { id: string }) => x.id === s.id).worktree = { root: '/work/app', path: '/w', branch: 'a b;rm' }
  assert.equal(parseState(saved)!.sessions.find((x) => x.id === s.id)?.worktree, undefined)
  assert.equal(cleanWorktree({ root: 'C:\\work\\app', path: 'C:\\work\\app\\.claude\\worktrees\\x', branch: 'worktree-x' })?.branch, 'worktree-x')
  assert.equal(cleanWorktree({ root: '/work/app', branch: 'worktree-x' }), undefined)
})

test('a session in a worktree is listed with its repository', () => {
  const sessions = [
    { id: 'a', vendor: 'shell' as const, cwd: '/work/app', title: 'a', createdAt: 1 },
    { id: 'b', vendor: 'shell' as const, cwd: '/work/app/.claude/worktrees/calm-fox', title: 'b', createdAt: 2, worktree: { root: '/work/app', path: '/work/app/.claude/worktrees/calm-fox', branch: 'worktree-calm-fox' } },
  ]
  const groups = groupSessions(sessions, { groupBy: 'folder', sortBy: 'created', ascending: false }, { platform: 'linux', statusOf: () => 'running', startOfToday: 0 })
  assert.deepEqual(groups.map((g) => [g.label, g.detail, g.sessions.map((s) => s.id)]), [['app', '/work/app', ['b', 'a']]])
})
