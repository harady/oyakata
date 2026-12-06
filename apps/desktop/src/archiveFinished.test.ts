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
