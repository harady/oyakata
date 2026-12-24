import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanWorktree, githubWorkItemName, parsePullRequestNumbers, parsePullRequests, setSessionGithubLink, setSessionPullRequest, type AppState } from './index.ts'

const item = (number: number, branch: string, state = 'OPEN', more: Record<string, unknown> = {}) => ({ headRefName: branch, number, state, isDraft: false, url: `https://github.com/o/r/pull/${number}`, updatedAt: '2026-11-30T00:00:00Z', title: `PR ${number}`, ...more })

test('every pull request is found by its number, whatever its branch, and one that cannot be read is left out', () => {
  const json = JSON.stringify([item(7, 'feature/a'), item(8, 'feature/a', 'MERGED'), item(9, 'feature/b', 'OPEN', { isDraft: true }), { number: 10 }, item(11, 'x', 'OPEN', { url: 'http://insecure' })])
  const byNumber = parsePullRequestNumbers(json)
  assert.deepEqual(Object.keys(byNumber).sort(), ['7', '8', '9'])
  assert.equal(byNumber[8]!.state, 'merged')
  assert.equal(byNumber[9]!.state, 'draft')
  assert.equal(parsePullRequestNumbers('not json')[7], undefined)
  // One object from `gh pr view`, in a list, reads the same.
  assert.equal(parsePullRequestNumbers(`[${JSON.stringify(item(42, 'feature/z'))}]`)[42]!.title, 'PR 42')
})

test('by branch, the open one is still preferred over a merged one', () => {
  const byBranch = parsePullRequests(JSON.stringify([item(8, 'feature/a', 'MERGED'), item(7, 'feature/a')]))
  assert.equal(byBranch['feature/a']!.number, 7)
  assert.equal('updatedAt' in byBranch['feature/a']!, false)
})

test('a pull request tied by hand is kept with the worktree only as a plain number', () => {
  const tree = { root: '/r', path: '/r/w', branch: 'feature/a' }
  assert.equal(cleanWorktree({ ...tree, pullRequest: 8 })?.pullRequest, 8)
  for (const bad of [0, -1, 1.5, '8', null, 10_000_000]) assert.equal(cleanWorktree({ ...tree, pullRequest: bad })?.pullRequest, undefined, String(bad))
})

test('tying and letting go change one session only, and one without a worktree stays as it is', () => {
  const state = {
    version: 2,
    sessions: [
      { id: 's_a', vendor: 'claude', cwd: '/r/w', title: 'A', createdAt: 1, worktree: { root: '/r', path: '/r/w', branch: 'feature/a' } },
      { id: 's_b', vendor: 'claude', cwd: '/r/x', title: 'B', createdAt: 1, worktree: { root: '/r', path: '/r/x', branch: 'feature/b' } },
      { id: 's_c', vendor: 'claude', cwd: '/c', title: 'C', createdAt: 1 },
    ],
    workbenches: [],
    activeWorkbenchId: '',
  } as unknown as AppState
  const tied = setSessionPullRequest(state, 's_a', 8)
  assert.equal(tied.sessions[0]!.worktree?.pullRequest, 8)
  assert.equal(tied.sessions[1], state.sessions[1])
  assert.equal(setSessionPullRequest(tied, 's_c', 8).sessions[2], state.sessions[2])
  assert.equal('pullRequest' in setSessionPullRequest(tied, 's_a', null).sessions[0]!.worktree!, false)
})

test('an issue is linked to one session later, in place of the one it had, and taken away again', () => {
  const issue = 'https://github.com/o/r/issues/12'
  const state = {
    version: 2,
    sessions: [
      { id: 's_a', vendor: 'claude', cwd: '/r/w', title: 'A', createdAt: 1, worktree: { root: '/r', path: '/r/w', branch: 'feature/a', pullRequest: 8 } },
      { id: 's_c', vendor: 'claude', cwd: '/c', title: 'C', createdAt: 1 },
    ],
    workbenches: [],
    activeWorkbenchId: '',
  } as unknown as AppState
  const linked = setSessionGithubLink(state, 's_a', `${issue}#issuecomment-3`)
  assert.equal(linked.sessions[0]!.worktree?.githubLink, issue)
  assert.equal(linked.sessions[0]!.worktree?.pullRequest, 8, 'its pull request stays')
  assert.equal(setSessionGithubLink(linked, 's_a', 'https://github.com/o/other/issues/3').sessions[0]!.worktree?.githubLink, 'https://github.com/o/other/issues/3')
  assert.equal(setSessionGithubLink(linked, 's_a', 'https://example.invalid/1'), linked)
  assert.equal(setSessionGithubLink(state, 's_c', issue).sessions[1], state.sessions[1])
  assert.deepEqual(setSessionGithubLink(linked, 's_a', null).sessions[0], state.sessions[0])
  assert.equal(githubWorkItemName(issue), 'o/r#12')
})
