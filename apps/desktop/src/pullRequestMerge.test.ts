// A merge, or a change of auto-merge, whose answer is lost on the way: what GitHub holds now is
// what is said of it (src/main/pullRequestMerge.ts). GitHub and gh are stand-ins.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Done = (error: unknown, out: string, err: string) => void
const head = 'a'.repeat(40)
const url = 'https://github.com/example/app/pull/7'
/** `closes`: someone else closes it right after the next write. `cut`: when the connection breaks, before GitHub has the request or after it did what was asked. */
const github = { merged: false, draft: false, closed: false, closes: false, auto: '', writes: 0, cut: '' as '' | 'before' | 'after', reads: true, error: 'read: connection reset by peer', login: 'me' }
let related: 'base' | 'head' | 'unknown' | 'none' | undefined
const stands = globalThis as { gh?: unknown }
stands.gh = (args: string[], done: Done) => {
  let input = ''
  setImmediate(() => {
    const at = args.join(' ')
    const cut = () => done({ code: 1 }, '', github.error)
    if (args[0] === 'pr') return done(null, JSON.stringify([{ number: 7, title: 'Fix', url, state: 'OPEN', isDraft: github.draft, headRefName: 'fix' }]), '')
    if (args[0] === 'auth') return done(null, 'a token\n', '')
    if (at.includes(' user')) return done(null, at.includes('--jq') ? github.login : JSON.stringify({ login: github.login }), '')
    const merge = at.includes('/pulls/7/merge')
    if (!merge && !at.includes('graphql')) {
      if (!github.reads) return cut()
      if (related) {
        const repo = { full_name: 'example/app' }
        const ok = (data: unknown) => done(null, JSON.stringify(data), '')
        if (at.endsWith('repos/example/app')) return ok({ ...repo, default_branch: 'main', delete_branch_on_merge: false, permissions: { push: true } })
        if (at.endsWith('/branches/fix')) return ok({ protected: false, commit: { sha: head } })
        if (at.includes('/pulls?')) {
          if (at.includes('state=open&base=fix&per_page=1')) return ok(related === 'base' ? [{ number: 8 }] : [])
          if (at.includes('state=open&head=example%3Afix&per_page=2')) {
            if (related === 'unknown') return cut()
            return ok(related === 'head' ? [{ number: 7 }, { number: 9 }] : [{ number: 7 }])
          }
          return cut()
        }
        return ok({ number: 7, state: github.merged ? 'closed' : 'open', merged: github.merged, title: 'Fix', mergeable_state: 'clean',
          head: { ref: 'fix', sha: head, repo }, base: { ref: 'main', repo } })
      }
      return done(null, JSON.stringify({ number: 7, state: github.merged || github.closed ? 'closed' : 'open', merged: github.merged, draft: github.draft, title: 'Fix', mergeable_state: 'blocked',
        node_id: 'PR_7', head: { sha: head }, auto_merge: github.auto ? { merge_method: github.auto } : null }), '')
    }
    github.writes++
    if (github.closes) github.closed = true
    if (github.cut === 'before') return cut()
    if (merge) {
      if (github.merged) return done({ code: 1 }, '', 'gh: Pull Request is not mergeable (HTTP 405)')
      github.merged = true
      return github.cut ? cut() : done(null, 'true', '')
    }
    const { query, variables } = JSON.parse(input) as { query: string; variables: { method?: string } }
    if (query.includes('markPullRequestReadyForReview')) {
      github.draft = false
      return github.cut ? cut() : done(null, '{}', '')
    }
    github.auto = query.includes('enable') ? variables.method!.toLowerCase() : ''
    return github.cut ? cut() : done(null, JSON.stringify({ data: { x: { pullRequest: { autoMergeRequest: github.auto ? { mergeMethod: variables.method } : null } } } }), '')
  })
  return { stdin: { on() {}, end: (text: string) => { input = text } } }
}
loadAsBuilt({
  electron: 'export const app = {}',
  '../shared/hiddenChild': 'export const execFileHidden = (file, args, options, done) => globalThis.gh(args, done)',
  './farFiles': 'export const isFar = () => false',
  './farRepositories': 'export const farRepositoryName = async () => null, repositoryToAgree = 0',
  './farWorktrees': 'export const farHeadOfOurs = 0, farRepositoryRoot = 0',
  './worktrees': 'export const git = 0, skippedChanges = 0, repositoryRoot = 0, SAFE_GIT_ENV = {}, repositoryWithCheckout = 0, madeFrom = 0, sameFolder = 0',
})
const { found, pullRequestsOf } = await import('./main/pullRequests.ts')
const { autoMergePullRequest, mergePullRequest, pullRequestMergeView, readyPullRequest } = await import('./main/pullRequestMerge.ts')

const root = process.cwd()
/** The pull request as first listed (open), with GitHub answering as given. */
const anew = async (given: Partial<typeof github> = {}) => {
  Object.assign(github, { merged: false, draft: false, closed: false, closes: false, auto: '', writes: 0, cut: '', reads: true, error: 'read: connection reset by peer', login: 'me' }, given)
  assert.equal((await pullRequestsOf([root]))[root]?.fix?.state, github.draft ? 'draft' : 'open')
}
const merge = () => mergePullRequest(root, 'fix', url, 'merge', head, 'me')
const auto = (method: string | null) => autoMergePullRequest(root, 'fix', url, method, head, 'me')
const said = (reply: { ok: boolean; error?: string }) => (reply.ok ? 'ok' : reply.error)

test('a draft is made ready for review, and one that is ready already is not asked for again', async () => {
  await anew({ draft: true })
  const ready = () => readyPullRequest(root, 'fix', url, 'me')
  const reply = await ready()
  assert.ok(reply.ok && reply.pullRequest.state === 'open', JSON.stringify(reply))
  assert.equal(said(await ready()), 'ok')
  assert.equal(github.writes, 1)
  assert.equal(said(await readyPullRequest(root, 'fix', url + '1', 'me')), 'The pull request changed. Open its menu again.')
})

test('a draft made ready with the answer lost is looked at again', async () => {
  const lost = async (given: Partial<typeof github>, then = {}) => {
    await anew({ draft: true, ...given })
    const asked = readyPullRequest(root, 'fix', url, 'me')
    Object.assign(github, then)
    return said(await asked)
  }
  assert.equal(await lost({ cut: 'after' }), 'ok')
  assert.equal(await lost({ cut: 'before' }), 'GitHub did not answer. Oyakata checked, and the pull request is still a draft. Try again.')
  // Closed by someone else before it was looked at again: not open, and not kept as open.
  for (const cut of ['after', 'before'] as const) {
    assert.equal(await lost({ cut, closes: true }), 'The pull request changed. Open its menu again.')
    assert.equal(found.get(root)?.fix?.state, 'draft')
  }
})

test('a merge whose answer was lost is merged, and asked for once', async () => {
  await anew({ cut: 'after' })
  const reply = await merge()
  assert.ok(reply.ok && reply.pullRequest.state === 'merged', JSON.stringify(reply))
  assert.equal(github.writes, 1)
})

for (const use of ['base', 'head', 'unknown'] as const) {
  test('check for another open pull request before offering deletion and again after merging: ' + use, async () => {
    try {
      related = use
      await anew()
      const blocked = await pullRequestMergeView(root, 'fix', url)
      assert.ok(blocked.ok && !blocked.canDeleteBranch && blocked.branchNotice)
      const reason = use === 'unknown' ? /could not check/ : /another open pull request/
      assert.match(blocked.branchNotice.before, reason)
      // Only this pull request is open when the person checks the box.
      related = 'none'
      const offered = await pullRequestMergeView(root, 'fix', url)
      assert.ok(offered.ok && offered.canDeleteBranch && !offered.branchNotice)
      related = use
      const reply = await mergePullRequest(root, 'fix', url, 'merge', head, 'me', true)
      assert.ok(reply.ok && reply.pullRequest.state === 'merged')
      assert.equal(reply.branchIssue, blocked.branchNotice.after)
      assert.match(reply.branchIssue ?? '', reason)
      assert.equal(github.writes, 1)
    } finally {
      related = undefined
    }
  })
}

test('a missing permission after the merge is reported separately and leaves the branch alone', async () => {
  await anew()
  const reply = await mergePullRequest(root, 'fix', url, 'merge', head, 'me', true)
  assert.ok(reply.ok && reply.pullRequest.state === 'merged', JSON.stringify(reply))
  assert.match(reply.branchIssue ?? '', /branch was kept/)
  assert.equal(github.writes, 1)
})

test('a server error in place of the answer is looked into the same way', async () => {
  await anew({ cut: 'after', error: 'gh: Bad Gateway (HTTP 502)' })
  assert.equal(said(await merge()), 'ok')
})

test('one that never reached GitHub is not merged, and it says so', async () => {
  await anew({ cut: 'before' })
  assert.equal(said(await merge()), 'GitHub did not answer. Oyakata checked, and the pull request is not merged. Try again.')
})

test('when GitHub does not say either, it is not known; trying again then finds it merged', async () => {
  await anew({ cut: 'after', reads: false })
  assert.match(said(await merge())!, /it is not known whether the pull request was merged/)
  Object.assign(github, { cut: '', reads: true })
  const again = await merge()
  assert.ok(again.ok && again.pullRequest.state === 'merged', JSON.stringify(again))
})

test('refused, it is not looked into', async () => {
  await anew({ cut: 'before', error: 'gh: Head branch was modified (HTTP 409)' })
  assert.match(said(await merge())!, /has new commits/)
  await anew({ cut: 'before', error: 'gh: Not Found (HTTP 404)' })
  assert.match(said(await merge())!, /could not find/)
  await anew({ cut: 'before', error: 'gh: Pull Request is not mergeable (HTTP 405)' })
  assert.match(said(await merge())!, /not ready yet/)
})

test('auto-merge turned on or off whose answer was lost is as GitHub holds it', async () => {
  await anew({ cut: 'after' })
  const on = await auto('squash')
  assert.ok(on.ok && on.pullRequest.autoMerge === 'squash', JSON.stringify(on))
  const off = await auto(null)
  assert.ok(off.ok && !off.pullRequest.autoMerge, JSON.stringify(off))
  await anew({ cut: 'before' })
  assert.equal(said(await auto('merge')), 'GitHub did not answer. Oyakata checked, and auto-merge has not changed. Try again.')
})

test('nothing is sent as another account than the one shown', async () => {
  await anew({ login: 'someone-else' })
  assert.equal(said(await merge()), 'The GitHub account changed. Look at it again before merging.')
  assert.equal(said(await auto('squash')), 'The GitHub account changed. Look at it again before merging.')
  await anew({ draft: true, login: 'someone-else' })
  assert.equal(said(await readyPullRequest(root, 'fix', url, 'me')), 'The GitHub account changed. Reopen this action and try again.')
  assert.equal(github.writes, 0)
})
