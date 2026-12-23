import assert from 'node:assert/strict'
import test from 'node:test'
import type { PullRequest, Session, SessionStatus } from '@oyakata/core'
import { finishedPullRequestSessions } from './renderer/src/archiveFinished.ts'

const session = (id: string, extra: Partial<Session> = {}): Session =>
  ({ id, vendor: 'claude', cwd: '/r', title: id, createdAt: 1, worktree: { root: '/r', path: '/r/w', branch: id }, ...extra }) as Session

test('only an idle session whose pull request is merged or closed is picked', () => {
  const pulls: Record<string, PullRequest['state']> = { merged: 'merged', closed: 'closed', open: 'open', draft: 'draft', working: 'merged', asking: 'merged', gone: 'merged' }
  const status: Record<string, SessionStatus> = { merged: 'waiting', closed: 'waiting', open: 'waiting', draft: 'waiting', working: 'working', asking: 'needs-approval', gone: 'waiting' }
  const sessions = [
    ...Object.keys(pulls).map((id) => session(id)),
    session('plain', { worktree: undefined }),
    session('away', { archived: true }),
    session('nopr'),
  ]
  const found = finishedPullRequestSessions(
    sessions,
    (s) => (pulls[s.id] ? { number: 1, state: pulls[s.id]!, url: 'u' } : undefined),
    (id) => status[id] ?? 'waiting',
    (id) => id === 'gone',
  )
  assert.deepEqual(found.map((s) => s.id), ['merged', 'closed'])
})

test('a session that works in several repositories stays while a pull request of one is open', () => {
  const pr = (state: PullRequest['state']): PullRequest => ({ number: 1, state, url: 'u' })
  const others: Record<string, (PullRequest | undefined)[]> = { done: [pr('merged'), pr('merged')], none: [pr('merged'), undefined], open: [pr('merged'), pr('open')], draft: [pr('merged'), pr('draft')] }
  const found = finishedPullRequestSessions(Object.keys(others).map((id) => session(id)), () => pr('merged'), () => 'waiting', () => false, (s) => others[s.id]!.map((o) => ({ pr: o })))
  assert.deepEqual(found.map((s) => s.id), ['done', 'none'])
})

test('a session stays while a pull request linked to it may be open', () => {
  const merged: PullRequest = { number: 1, state: 'merged', url: 'u' }
  const found = finishedPullRequestSessions(['over', 'maybe'].map((id) => session(id)), () => merged, () => 'waiting', () => false, () => [], (s) => s.id === 'over')
  assert.deepEqual(found.map((s) => s.id), ['over'])
})
