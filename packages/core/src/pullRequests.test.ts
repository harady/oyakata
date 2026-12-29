import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedMergeMethods, canAutoMerge, keepNoted, NOTED_KEPT_MS, gitHubReadError, mergeMethodOf, isGitHubLogin, parseCommitsBetween, parseGitHubBudget, parsePullRequestActivity, parsePullRequestCommits, parsePullRequestFiles, parsePullRequests, parsePullRequestView, PULL_REQUEST_PATCH_LIMIT, pullRequestActivityArgs, pullRequestAsked, pullRequestToMerge, reviewerChoices } from './index.ts'

const SHA = 'a'.repeat(40)
const pull = (o: Record<string, unknown> = {}) => ({ number: 7, state: 'open', merged: false, draft: false, title: 'Fix it', mergeable_state: 'clean', head: { sha: SHA }, ...o })

test('merge methods are the ones the repository allows, all when GitHub does not say', () => {
  assert.deepEqual(allowedMergeMethods({ allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: true }), ['squash', 'merge', 'rebase'])
  assert.deepEqual(allowedMergeMethods({ allow_squash_merge: false, allow_merge_commit: true, allow_rebase_merge: false }), ['merge'])
  assert.deepEqual(allowedMergeMethods({ name: 'app' }), ['squash', 'merge', 'rebase'])
  assert.deepEqual(allowedMergeMethods(null), ['squash', 'merge', 'rebase'])
})

test('a pull request to merge says what is in the way', () => {
  assert.deepEqual(pullRequestToMerge(pull(), {}, 7), { title: 'Fix it', head: SHA, methods: ['squash', 'merge', 'rebase'], failing: false, behind: false })
  assert.equal(pullRequestToMerge(pull({ draft: true }), {}, 7)?.blocker, 'draft')
  assert.equal(pullRequestToMerge(pull({ mergeable_state: 'dirty' }), {}, 7)?.blocker, 'conflicts')
  assert.equal(pullRequestToMerge(pull({ mergeable_state: 'blocked' }), {}, 7)?.blocker, 'blocked')
  assert.equal(pullRequestToMerge(pull({ mergeable_state: undefined }), {}, 7)?.blocker, 'checking')
  assert.equal(pullRequestToMerge(pull({ state: 'closed' }), {}, 7)?.blocker, 'closed')
  assert.equal(pullRequestToMerge(pull({ merged: true }), {}, 7)?.blocker, 'closed')
  assert.equal(pullRequestToMerge(pull({ mergeable_state: 'unstable' }), {}, 7)?.failing, true)
  assert.equal(pullRequestToMerge(pull({ mergeable_state: 'behind' }), {}, 7)?.behind, true)
  assert.equal(pullRequestToMerge(pull(), {}, 8), null, 'another number')
  assert.equal(pullRequestToMerge(pull({ head: { sha: 'main' } }), {}, 7), null, 'no commit to pin')
})

test("a pull request's commits: the first line of each message, its author and time", () => {
  const commits = parsePullRequestCommits([
    { sha: SHA, author: { login: 'bea' }, commit: { message: 'Fix the loader\n\nLonger words', author: { name: 'Bea B', date: '2026-12-10T01:02:03Z' } } },
    { sha: 'b'.repeat(40), author: null, commit: { message: 'No account', author: { name: 'Someone', date: 'not a date' } } },
    { sha: 'main', commit: { message: 'not a commit' } },
    null,
  ])
  assert.deepEqual(commits, [
    { sha: SHA, headline: 'Fix the loader', author: 'bea', at: '2026-12-10T01:02:03Z' },
    { sha: 'b'.repeat(40), headline: 'No account', author: 'Someone', at: '' },
  ])
  assert.deepEqual(parsePullRequestCommits({}), [])
})

test("a pull request's files: their status, counts and diff, without one too large", () => {
  const files = parsePullRequestFiles([
    { filename: 'src/a.ts', status: 'modified', additions: 2, deletions: 1, sha: SHA, patch: '@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d' },
    { filename: 'src/new.ts', previous_filename: 'src/old.ts', status: 'renamed', additions: 0, deletions: 0 },
    { filename: 'big.json', status: 'added', sha: SHA, additions: 9, deletions: 0, patch: 'x'.repeat(PULL_REQUEST_PATCH_LIMIT + 1) },
    { filename: 'odd', status: 'strange', sha: 'x', additions: -1 },
    { status: 'added' },
  ])
  assert.deepEqual(files, [
    { path: 'src/a.ts', status: 'modified', added: 2, removed: 1, patch: '@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d' },
    { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'renamed', added: 0, removed: 0 },
    { path: 'big.json', status: 'added', added: 9, removed: 0, blob: SHA },
    { path: 'odd', status: 'modified', added: 0, removed: 0 },
  ])
})

test('the files changed between two commits of a pull request, unless its branch was written anew', () => {
  const answer = (o: object = {}) => ({ status: 'ahead', total_commits: 1, commits: [{ parents: [{}] }], files: [{ filename: 'a.ts', status: 'modified', additions: 1, deletions: 0 }], ...o })
  const files = [{ path: 'a.ts', status: 'modified', added: 1, removed: 0 }]
  assert.deepEqual(parseCommitsBetween(answer()), { files, rewritten: false, merged: false })
  assert.deepEqual(parseCommitsBetween(answer({ commits: [{ parents: [{}, {}] }] })), { files, rewritten: false, merged: true })
  assert.equal(parseCommitsBetween(answer({ total_commits: 300 }))?.merged, true)
  for (const status of ['diverged', 'behind']) assert.deepEqual(parseCommitsBetween(answer({ status })), { files: [], rewritten: true, merged: false })
  for (const bad of [null, 'x', {}, { status: 'ahead' }]) assert.equal(parseCommitsBetween(bad), null)
})

test('auto-merge can be turned on only while GitHub holds a pull request back, and the repository allows it', () => {
  const blocked = (o: Record<string, unknown> = {}, repo: unknown = { allow_auto_merge: true }) =>
    pullRequestToMerge(pull({ mergeable_state: 'blocked', node_id: 'PR_kw1', ...o }), repo, 7)!
  assert.equal(canAutoMerge(blocked()), true)
  assert.equal(canAutoMerge(blocked({}, {})), true, 'GitHub did not say: offered, and GitHub refuses it if not allowed')
  assert.equal(blocked({}, {}).autoMergeAllowed, undefined)
  assert.equal(canAutoMerge(blocked({}, { allow_auto_merge: false })), false)
  assert.equal(blocked({}, { allow_auto_merge: false }).autoMergeAllowed, false)
  assert.equal(canAutoMerge(pullRequestToMerge(pull({ node_id: 'PR_kw1' }), { allow_auto_merge: true }, 7)!), false, 'it can be merged now')
  assert.equal(canAutoMerge(blocked({ draft: true })), false)
  assert.equal(canAutoMerge(blocked({ node_id: undefined })), false, 'nothing to name it by')
  assert.equal(canAutoMerge(blocked({ node_id: 'a b' })), false)
  const on = blocked({ auto_merge: { merge_method: 'squash', enabled_by: { login: 'bea' } } })
  assert.deepEqual(on.autoMerge, { method: 'squash', by: 'bea' })
  assert.equal(canAutoMerge(on), false, 'already on')
  assert.equal(blocked({ auto_merge: { merge_method: 'octopus' } }).autoMerge, undefined)
  assert.equal(mergeMethodOf('REBASE'), 'rebase')
  assert.equal(mergeMethodOf(null), undefined)
})

test('reviewer choices leave out the author and those already asked', () => {
  const choices = reviewerChoices({ users: [{ login: 'bea' }, { login: 'Author' }] },
    [{ login: 'zed' }, { login: 'author' }, { login: 'Bea' }, { login: 'amy' }, { login: 'bad name' }, { login: 'amy' }], 'author')
  assert.deepEqual(choices, { requested: ['bea'], candidates: ['amy', 'zed'] })
  assert.deepEqual(reviewerChoices(null, null, 'x'), { requested: [], candidates: [] })
  assert.ok(isGitHubLogin('first-user') && !isGitHubLogin('-x') && !isGitHubLogin('a b') && !isGitHubLogin('x'.repeat(40)))
})

const pr = (o: Record<string, unknown>) => ({ headRefName: 'feature/a', number: 1, state: 'OPEN', isDraft: false, url: 'https://github.com/o/r/pull/1', updatedAt: '2026-01-01T00:00:00Z', ...o })

test('GitHub rate limits are distinct from access errors and connection failures', () => {
  assert.equal(gitHubReadError('HTTP 403: API rate limit exceeded'), 'rate-limited')
  assert.equal(gitHubReadError('HTTP 429'), 'rate-limited')
  // What gh says with no network, and when the way there turns it down (on Windows, in its own words).
  assert.equal(gitHubReadError('error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com'), 'unreachable')
  assert.equal(gitHubReadError('proxyconnect tcp: dial tcp 127.0.0.1:9: connectex: No connection could be made because the target machine actively refused it.'), 'unreachable')
  assert.equal(gitHubReadError('HTTP 403: Resource not accessible by integration'), 'forbidden')
  assert.equal(gitHubReadError('HTTP 401: Bad credentials'), 'authentication')
  assert.equal(gitHubReadError('HTTP 404: Not Found'), 'not-found')
  assert.equal(gitHubReadError('network connection timed out'), 'unreachable')
  assert.equal(gitHubReadError('spawn gh ENOENT', 'ENOENT'), 'missing-cli')
})

test('the budget shows the three usable counter families and ignores invalid counters', () => {
  const row = { limit: 100, remaining: 20, reset: 1800000000 }
  const resources = { core: row, graphql: { ...row, remaining: -1 }, search: { ...row, remaining: 0 }, other: row }
  assert.deepEqual(parseGitHubBudget(JSON.stringify({ resources })), [
    { kind: 'core', ...row },
    { kind: 'search', ...row, remaining: 0 },
  ])
})

test('activity keeps recent plain-text comments and reviews with no body', () => {
  const author = { login: 'reviewer' }
  const at = '2026-01-01T00:00:00Z'
  const comments = Array.from({ length: 31 }, (_, i) => ({ databaseId: 100 + i, author, body: `<b>Comment ${i}</b>`, createdAt: at }))
  const got = parsePullRequestActivity(JSON.stringify({ comments, reviews: [{ author: null, body: '', submittedAt: at, state: 'APPROVED' }] }))
  assert.equal(got?.comments.length, 30)
  assert.equal(got?.lastComment, 130)
  assert.equal(parsePullRequestActivity(JSON.stringify({ comments: [], reviews: [] }))?.lastComment, 0)
  assert.deepEqual(got?.comments[0], { author: 'reviewer', body: '<b>Comment 30</b>', at, state: '' })
  assert.deepEqual(got?.reviews, [{ author: '', body: '', at, state: 'APPROVED' }])
  assert.equal(parsePullRequestActivity(JSON.stringify({ description: '  Adds a page.  ', comments: [], reviews: [] }))?.description, 'Adds a page.')
  assert.equal('description' in (parsePullRequestActivity(JSON.stringify({ description: '', comments: [], reviews: [] })) ?? {}), false)
  assert.equal(parsePullRequestActivity('{}'), null)
  // A review of nothing but comments on lines has no words of its own to show; an approval says something without any.
  const bare = ['COMMENTED', 'APPROVED'].map((state) => ({ author, body: '', submittedAt: at, state }))
  assert.deepEqual(parsePullRequestActivity(JSON.stringify({ comments: [], reviews: bare }))?.reviews.map((r) => r.state), ['APPROVED'])
})

test('activity asks GitHub for one recent page of each collection on the pull request host', () => {
  const pr = { number: 42, state: 'open', url: 'https://github.example.com/Owner/repo/pull/42' } as const
  const args = pullRequestActivityArgs(pr)
  assert.ok(args)
  assert.deepEqual(args.slice(0, 4), ['api', 'graphql', '--hostname', 'github.example.com'])
  assert.match(args[5]!, /viewer \{ login \}.*title viewerCanUpdate body/)
  assert.match(args.at(-1)!, /viewerCanUpdate, login: \$login/)
  assert.match(args[5]!, /comments\(last:\$limit\).*reviews\(last:\$limit\)/)
  assert.deepEqual(args.slice(6, 14), ['-f', 'owner=Owner', '-f', 'repo=repo', '-F', 'number=42', '-F', 'limit=30'])
  assert.ok(!args.includes('--paginate'))
  assert.match(args.at(-1)!, /description.*\[:65536\].*comments\.nodes.*\[:10000\].*reviews\.nodes.*\[:10000\]/)
  assert.equal(pullRequestActivityArgs({ ...pr, number: 43 }), null)
})

test("each branch's pull request is read from gh's list, with its state", () => {
  const list = [
    pr({}),
    pr({ headRefName: 'feature/b', number: 2, isDraft: true, url: 'https://github.com/o/r/pull/2' }),
    pr({ headRefName: 'feature/c', number: 3, state: 'MERGED', url: 'https://github.com/o/r/pull/3' }),
    pr({ headRefName: 'feature/d', number: 4, state: 'CLOSED', url: 'https://github.com/o/r/pull/4' }),
  ]
  assert.deepEqual(parsePullRequests(JSON.stringify(list)), {
    'feature/a': { number: 1, state: 'open', url: 'https://github.com/o/r/pull/1' },
    'feature/b': { number: 2, state: 'draft', url: 'https://github.com/o/r/pull/2' },
    'feature/c': { number: 3, state: 'merged', url: 'https://github.com/o/r/pull/3' },
    'feature/d': { number: 4, state: 'closed', url: 'https://github.com/o/r/pull/4' },
  })
})

test("what the reviewers decided shows on an open pull request only, and 'review required' says nothing", () => {
  const list = [
    pr({ reviewDecision: 'APPROVED' }),
    pr({ headRefName: 'feature/b', number: 2, url: 'https://github.com/o/r/pull/2', reviewDecision: 'CHANGES_REQUESTED' }),
    pr({ headRefName: 'feature/c', number: 3, url: 'https://github.com/o/r/pull/3', reviewDecision: 'REVIEW_REQUIRED' }),
    pr({ headRefName: 'feature/d', number: 4, url: 'https://github.com/o/r/pull/4', reviewDecision: '' }),
    pr({ headRefName: 'feature/e', number: 5, state: 'MERGED', url: 'https://github.com/o/r/pull/5', reviewDecision: 'APPROVED' }),
  ]
  const got = parsePullRequests(JSON.stringify(list))
  assert.equal(got['feature/a']?.review, 'approved')
  assert.equal(got['feature/b']?.review, 'changes')
  assert.ok(!('review' in got['feature/c']!))
  assert.ok(!('review' in got['feature/d']!))
  assert.ok(!('review' in got['feature/e']!))
})

test('auto-merge shows on an open pull request that is waiting to be merged by GitHub', () => {
  const list = [
    pr({ autoMergeRequest: { mergeMethod: 'SQUASH', enabledBy: { login: 'bea' } } }),
    pr({ headRefName: 'feature/b', number: 2, url: 'https://github.com/o/r/pull/2', autoMergeRequest: null }),
    pr({ headRefName: 'feature/c', number: 3, state: 'MERGED', url: 'https://github.com/o/r/pull/3', autoMergeRequest: { mergeMethod: 'MERGE' } }),
    pr({ headRefName: 'feature/d', number: 4, url: 'https://github.com/o/r/pull/4', autoMergeRequest: { mergeMethod: 'OCTOPUS' } }),
  ]
  const got = parsePullRequests(JSON.stringify(list))
  assert.equal(got['feature/a']?.autoMerge, 'squash')
  assert.ok(!('autoMerge' in got['feature/b']!))
  assert.ok(!('autoMerge' in got['feature/c']!))
  assert.ok(!('autoMerge' in got['feature/d']!))
})

test('a branch with several pull requests shows the open one, else the latest', () => {
  const list = [
    pr({ number: 5, state: 'CLOSED', updatedAt: '2026-03-01T00:00:00Z', url: 'https://github.com/o/r/pull/5' }),
    pr({ number: 6, state: 'OPEN', updatedAt: '2026-02-01T00:00:00Z', url: 'https://github.com/o/r/pull/6' }),
    pr({ headRefName: 'feature/x', number: 7, state: 'CLOSED', updatedAt: '2026-01-01T00:00:00Z', url: 'https://github.com/o/r/pull/7' }),
    pr({ headRefName: 'feature/x', number: 8, state: 'MERGED', updatedAt: '2026-02-01T00:00:00Z', url: 'https://github.com/o/r/pull/8' }),
  ]
  const got = parsePullRequests(JSON.stringify(list))
  assert.equal(got['feature/a']?.number, 6)
  assert.equal(got['feature/x']?.number, 8)
})

test('what cannot be read, or is not a web page, is left out', () => {
  assert.deepEqual(parsePullRequests('not json'), {})
  assert.deepEqual(parsePullRequests('{}'), {})
  const list = [pr({ url: 'file:///C:/x' }), pr({ headRefName: 'b', url: 'javascript:alert(1)' }), pr({ headRefName: 'c', state: 'WEIRD' }), pr({ headRefName: 'd', number: -1 }), pr({ headRefName: '' })]
  assert.deepEqual(parsePullRequests(JSON.stringify(list)), {})
})

test('a pull request is named by its number, its page, or the command that checks it out', () => {
  assert.deepEqual(pullRequestAsked('#42'), { number: 42 })
  assert.deepEqual(pullRequestAsked(' 42 '), { number: 42 })
  assert.deepEqual(pullRequestAsked('gh pr checkout 42'), { number: 42 })
  assert.deepEqual(pullRequestAsked('https://github.com/Owner/App/pull/42'), { number: 42, repo: 'owner/app' })
  assert.deepEqual(pullRequestAsked('https://github.com/owner/app/pull/42/files#diff'), { number: 42, repo: 'owner/app' })
  // Nothing else.
  for (const other of ['', 'fix-login', '#0', '#12345678', 'https://gitlab.com/o/r/-/merge_requests/4', 'http://github.com/o/r/pull/4', 'gh pr checkout 4; rm -rf /', 'https://github.com/o/r/issues/4', 42]) {
    assert.equal(pullRequestAsked(other), null, String(other))
  }
})

test('a pull request to work on is read from gh pr view: its branch, and whether it is from a fork', () => {
  const view = { number: 42, title: 'Fix the login\n', state: 'OPEN', isDraft: false, url: 'https://github.com/Owner/App/pull/42', headRefName: 'feature/login', isCrossRepository: false }
  assert.deepEqual(parsePullRequestView(JSON.stringify(view)), { number: 42, title: 'Fix the login', state: 'open', url: view.url, branch: 'feature/login', fork: false, repo: 'owner/app' })
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, isCrossRepository: true, isDraft: true }))?.fork, true)
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, isDraft: true }))?.state, 'draft')
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, author: { login: 'octo-cat' } }))?.author, 'octo-cat')
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, author: { login: 'app/some-bot' } }))?.author, 'app/some-bot')
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, author: { login: 'not a\u202elogin' } }))?.author, undefined)
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, headRefOid: SHA }))?.head, SHA)
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, headRefOid: '--upload-pack=x' }))?.head, undefined)
  // What cannot be used is not read.
  assert.equal(parsePullRequestView('nope'), null)
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, headRefName: '../../x' })), null)
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, url: 'https://example.com/pull/42' })), null)
  assert.equal(parsePullRequestView(JSON.stringify({ ...view, state: 'WEIRD' })), null)
})

test('a pull request just noted stays until the list has had it, or long enough', () => {
  const made = { number: 8, url: 'https://github.com/owner/app/pull/8', title: 'New', state: 'open' as const }
  const old = { ...made, number: 3, url: 'https://github.com/owner/app/pull/3', title: 'Old', state: 'merged' as const }
  const noted = new Map([['feature', { pr: made, at: 1000 }]])
  // A list without it does not take it away, nor put an older one of the branch in its place.
  assert.deepEqual(keepNoted({}, {}, noted, 2000), { feature: made })
  assert.deepEqual(keepNoted({ feature: old }, { 3: old }, noted, 3000), { feature: made })
  assert.equal(noted.size, 1)
  // Once the list has it, the list alone says, as when it is gone from it again.
  const listed = { ...made, state: 'merged' as const }
  assert.deepEqual(keepNoted({ feature: listed }, { 8: listed }, noted, 4000), { feature: listed })
  assert.equal(noted.size, 0)
  assert.deepEqual(keepNoted({}, {}, noted, 5000), {})
  noted.set('feature', { pr: made, at: 1000 })
  assert.deepEqual(keepNoted({}, {}, noted, 1000 + NOTED_KEPT_MS), {})
  assert.equal(noted.size, 0)
})
