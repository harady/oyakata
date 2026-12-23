import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCliRequest, checksQuestion, cleanPullRequestLinks, linkedPullRequestsOver, linkedPullRequestsShown, parseChecksAnswer, parsePullRequestCommand, parseState, pullRequestAddress, pullRequestName, PULL_REQUEST_LINKS_MOST, worstChecked, type AppState, type LinkedPullRequest } from './index.ts'

const page = (n: number, repo = 'o/api') => `https://github.com/${repo}/pull/${n}`
const state = () => parseState({
  version: 2,
  sessions: [{ id: 's_a', vendor: 'claude', cwd: '/work/web', title: 'Search', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_a' } }],
  activeWorkbenchId: 'wb',
}) as AppState

test('pr link takes the address of a pull request on github.com and nothing else', () => {
  assert.deepEqual(parsePullRequestCommand('link', [page(12)]), { kind: 'pr-link', action: 'link', url: page(12) })
  assert.deepEqual(parsePullRequestCommand('unlink', [`${page(12)}/files?w=1#diff`]), { kind: 'pr-link', action: 'unlink', url: page(12) })
  for (const rest of [[], ['12'], [page(1), page(2)], ['https://example.com/o/api/pull/1'], ['https://github.com/o/api/issues/1'], ['https://github.com/o/../pull/1'], ['http://github.com/o/api/pull/1']]) {
    const r = parsePullRequestCommand('link', rest)
    assert.ok('ok' in r && !r.ok, rest.join(' '))
  }
  assert.equal(pullRequestAddress('https://github.com/o/api/pull/0'), null)
  assert.equal(pullRequestName(page(12)), 'o/api#12')
})

test('a link is kept with its session once, the newest last, and is taken off again', () => {
  const ask = (s: AppState, action: 'link' | 'unlink', url: string) => applyCliRequest(s, 's_a', { kind: 'pr-link', action, url }, 1)
  let now = state()
  for (const url of [page(1), page(2), page(1).replace('o/api', 'O/API')]) now = ask(now, 'link', url).state
  assert.deepEqual(now.sessions[0]!.pullRequestLinks, [page(2), 'https://github.com/O/API/pull/1'])
  // It is there after a restart.
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(now)))!.sessions[0]!.pullRequestLinks, now.sessions[0]!.pullRequestLinks)
  assert.deepEqual(ask(now, 'link', page(3)).reply, { ok: true, message: 'Linked o/api#3 to "Search"' })
  assert.equal(ask(now, 'unlink', page(9)).reply.ok, false)
  now = ask(ask(now, 'unlink', page(1)).state, 'unlink', page(2)).state
  assert.equal('pullRequestLinks' in now.sessions[0]!, false)
})

test('what is stored is only addresses, and not more than the newest few', () => {
  assert.equal(cleanPullRequestLinks('x'), undefined)
  assert.equal(cleanPullRequestLinks([1, null, 'https://example.com/o/r/pull/1', 'javascript:alert(1)']), undefined)
  const many = cleanPullRequestLinks(Array.from({ length: PULL_REQUEST_LINKS_MOST + 5 }, (_, i) => page(i + 1)))!
  assert.equal(many.length, PULL_REQUEST_LINKS_MOST)
  assert.equal(many.at(-1), page(PULL_REQUEST_LINKS_MOST + 5))
})

test('the answer to the shared question says what a pull request is, for one known by its address', () => {
  const targets = [{ owner: 'o', name: 'api', number: 12 }]
  assert.match(checksQuestion(targets), /title url state isDraft/)
  const pr = { number: 12, title: 'Keys', url: page(12), state: 'OPEN', isDraft: true, autoMergeRequest: null, mergeable: 'MERGEABLE', reviewDecision: null, statusCheckRollup: null }
  assert.deepEqual(parseChecksAnswer(JSON.stringify({ data: { p0: { pullRequest: pr } } }), targets), [
    { checks: [], mergeable: 'yes', pullRequest: { number: 12, state: 'draft', url: page(12), title: 'Keys' } },
  ])
})

test('those shown are the open ones, or the newest when none is open; never one of its branch again', () => {
  const read = (n: number, prState: LinkedPullRequest['pullRequest']['state']): [string, LinkedPullRequest] => [page(n), { checks: [], pullRequest: { number: n, state: prState, url: page(n) } }]
  const all = Object.fromEntries([read(1, 'merged'), read(2, 'open'), read(3, 'draft'), read(4, 'closed')])
  const shown = (links: string[], own?: string[]) => linkedPullRequestsShown(links, all, own).map((o) => o.pullRequest.number)
  assert.deepEqual(shown([page(1), page(2), page(3), page(4)]), [2, 3])
  assert.deepEqual(shown([page(1), page(4)]), [4])
  assert.deepEqual(shown([page(2), page(3)], [page(2)]), [3])
  assert.deepEqual(shown([page(1)], [page(7)]), [])
  assert.deepEqual(shown([page(99)]), [])
  assert.deepEqual(linkedPullRequestsShown(undefined, all), [])
  // One not read may be open.
  assert.equal(linkedPullRequestsOver([page(1), page(4)], all), true)
  assert.equal(linkedPullRequestsOver([page(1), page(3)], all), false)
  assert.equal(linkedPullRequestsOver([page(1), page(99)], all), false)
  assert.equal(linkedPullRequestsOver(undefined, all), true)
})

test('several shown as one carry the mark of the one whose checks stand worst', () => {
  const row = (number: number, prState: LinkedPullRequest['pullRequest']['state'], ...states: ('pass' | 'fail' | 'pending')[]) => ({ pr: { number, state: prState, url: page(number) }, checks: states.map((checkState) => ({ name: 'test', state: checkState })) })
  assert.equal(worstChecked([row(1, 'open', 'pass'), row(2, 'draft', 'pending'), row(3, 'open', 'pass', 'fail')])?.pr.number, 3)
  assert.equal(worstChecked([row(1, 'open', 'pass'), row(2, 'draft', 'pending'), row(3, 'merged', 'fail')])?.pr.number, 2)
  assert.equal(worstChecked([row(1, 'open'), { pr: row(2, 'open').pr, checks: undefined }]), undefined)
})
