// Two accounts signed in to gh, each seeing repositories the other does not: what is read and
// written of each (src/main/pullRequests.ts, pullRequestMerge.ts). GitHub and gh are stand-ins.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Done = (error: unknown, out: string, err: string) => void
type Options = { cwd?: string; env: Record<string, string | undefined> }
delete process.env.GH_TOKEN
delete process.env.GITHUB_TOKEN
const head = 'a'.repeat(40)
/** Who sees what; `personal` is the one gh has active. */
const sees: Record<string, string[]> = { personal: ['me/site'], work: ['acme/app'] }
const repositories: Record<string, string> = { '/site': 'me/site', '/app': 'acme/app' }
/** What GitHub answers a change asked in GraphQL with, when it refuses it. */
let refusal = ''
const log: { who: string; args: string[] }[] = []
const stands = globalThis as { gh?: unknown; nameOf?: unknown }
stands.nameOf = (root: string) => repositories[root] ?? null
stands.gh = (args: string[], options: Options, done: Done) => {
  const who = options.env.GH_TOKEN ? options.env.GH_TOKEN.replace('token-', '') : 'personal'
  setImmediate(() => {
    const at = args.join(' ')
    if (at.startsWith('auth status')) return done(null, '  ✓ Logged in to github.com account personal (keyring)\n  - Active account: true\n  ✓ Logged in to github.com account work (keyring)\n  - Active account: false\n', '')
    if (at.startsWith('auth token')) return done(null, `token-${args.includes('--user') ? args.at(-1) : who}\n`, '')
    assert.ok(!at.includes('auth switch'))
    log.push({ who, args })
    if (at.includes(' user')) return done(null, args.includes('--jq') ? who : JSON.stringify({ login: who }), '')
    if (at.includes('reviewThreads')) return done(null, JSON.stringify([{ id: 'T_1', isResolved: false, comments: { nodes: [{ databaseId: 90 }] } }]), '')
    if (args.includes('graphql') && args.includes('--input')) return refusal ? done({ code: 1 }, refusal, 'gh: work does not have the correct permissions') : done(null, '{}', '')
    if (args.includes('graphql')) {
      const names = [...at.matchAll(/owner: ?"([^"]+)", ?name: ?"([^"]+)"/g)].map((m) => `${m[1]}/${m[2]}`)
      return done(null, JSON.stringify({ data: Object.fromEntries(names.map((name, i) => [`p${i}`, sees[who]!.includes(name) ? { pullRequest: { number: 7, state: 'OPEN', title: name, url: `https://github.com/${name}/pull/7`, statusCheckRollup: null } } : null])) }), '')
    }
    const name = /repos\/([^/ ]+\/[^/ ]+)/.exec(at)?.[1] ?? repositories[options.cwd ?? ''] ?? ''
    if (!sees[who]!.includes(name)) return done({ code: 1 }, '', args[0] === 'api' ? 'gh: Not Found (HTTP 404)' : `GraphQL: Could not resolve to a Repository with the name '${name}'. (repository)`)
    if (args[0] === 'pr') return done(null, JSON.stringify([{ number: 7, title: 'Fix', url: `https://github.com/${name}/pull/7`, state: 'OPEN', isDraft: false, headRefName: 'fix', baseRefName: 'main', updatedAt: '2026-12-01T00:00:00Z', statusCheckRollup: [], author: { login: who } }]), '')
    if (at.includes('/merge')) return done(null, 'true', '')
    if (at.includes('PATCH')) return done(null, JSON.stringify({ state: at.includes('state=open') ? 'open' : 'closed', draft: false, merged: false }), '')
    if (at.includes('/git/ref/')) return done(null, head, '')
    if (at.includes('/compare/')) return done(null, '', '')
    if (at.includes('/pulls/7')) return done(null, JSON.stringify({ number: 7, state: 'open', merged: false, title: 'Fix', mergeable_state: 'clean', mergeable: true, node_id: 'PR_7', head: { sha: head } }), '')
    return done(null, args.includes('.default_branch') ? 'main' : '{}', '')
  })
  return { stdin: { on() {}, end() {} } }
}
loadAsBuilt({
  electron: 'export const app = {}',
  '../shared/hiddenChild': 'export const execFileHidden = (file, args, options, done) => globalThis.gh(args, options, done)',
  './farFiles': 'export const isFar = () => false',
  './farRepositories': 'export const farRepositoryName = async () => null, repositoryToAgree = 0',
  './farWorktrees': 'export const farHeadOfOurs = 0, farRepositoryRoot = 0',
  './githubName': 'export const githubNameAt = async (root) => globalThis.nameOf(root), noneOnGitHub = async () => false',
  './pathChecks': 'export const isFullPath = () => true, isLocalPath = () => true',
  './worktrees': 'export const git = 0, skippedChanges = 0, repositoryRoot = (root) => root, SAFE_GIT_ENV = {}, repositoryWithCheckout = 0, madeFrom = 0, sameFolder = 0',
})
const { changePullRequestState, linkedPullRequests, prepareGitHubPullRequest, projectPullRequests, pullRequestsOf, resolvePullRequestThread } = await import('./main/pullRequests.ts')
const { mergePullRequest, pullRequestMergeView, requestPullRequestReviewers } = await import('./main/pullRequestMerge.ts')
const url = 'https://github.com/acme/app/pull/7'

test('a new pull request is drafted as the account that can see its repository', async () => {
  // Each worktree has a folder of its own.
  repositories['/app-tree'] = 'acme/app'
  const made = await prepareGitHubPullRequest('/app-tree', 'acme/app', 'fix', head)
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.draft.login, 'work')
})

test('a repository gh’s active account cannot see is read with the one that can, and the others as before', async () => {
  const pulls = await pullRequestsOf(['/app', '/site'])
  assert.equal(pulls['/app']?.fix?.url, url)
  assert.equal(pulls['/site']?.fix?.url, 'https://github.com/me/site/pull/7')
  const own = await projectPullRequests('/app', true)
  assert.ok(own.ok && own.pulls[0]?.mine, JSON.stringify(own))
  log.length = 0
  await pullRequestsOf(['/site'])
  await projectPullRequests('/site', true)
  assert.ok(log.length > 0 && log.every((l) => l.who === 'personal'))
})

test('pull requests of both, asked for together, are each asked for with their own account', async () => {
  const addresses = [url, 'https://github.com/me/site/pull/7']
  assert.deepEqual(Object.keys(await linkedPullRequests(addresses)).sort(), [...addresses].sort())
})

test('a write goes as the account it was shown with', async () => {
  const view = await pullRequestMergeView('/app', 'fix', url)
  assert.ok(view.ok, JSON.stringify(view))
  assert.equal(view.login, 'work')
  log.length = 0
  assert.ok((await requestPullRequestReviewers('/app', 'fix', url, ['bea'], 'work')).ok)
  const refused = await changePullRequestState('/app', 'fix', url, 'closed', 'personal')
  assert.equal(!refused.ok && refused.error, 'The GitHub account changed. Reopen this action and try again.')
  assert.ok(!log.some((l) => l.args.includes('PATCH')))
  assert.ok((await changePullRequestState('/app', 'fix', url, 'closed', 'work')).ok)
  assert.ok((await changePullRequestState('/app', 'fix', url, 'open', 'work')).ok)
  assert.ok((await mergePullRequest('/app', 'fix', url, 'merge', head, 'work')).ok)
  const writes = log.filter((l) => l.args.includes('--method'))
  assert.ok(writes.length === 4 && writes.every((l) => l.who === 'work'))
})

test('a conversation is resolved as the account it was shown with, from the look to the write', async () => {
  log.length = 0
  const refused = await resolvePullRequestThread('/app', 7, url, 90, true, 'personal')
  assert.equal(!refused.ok && refused.error, 'The GitHub account changed. Reopen this action and try again.')
  assert.ok(!log.some((l) => l.args.includes('graphql')), 'nothing more is asked')
  assert.deepEqual(await resolvePullRequestThread('/app', 7, url, 90, true, 'work'), { ok: true })
  const asked = log.filter((l) => l.args.includes('graphql'))
  assert.ok(asked.length === 2 && asked.every((l) => l.who === 'work'), JSON.stringify(asked))
})

test('a refusal is told as one, not as an answer that was lost', async () => {
  const resolve = () => resolvePullRequestThread('/app', 7, url, 90, true, 'work')
  refusal = JSON.stringify({ data: { x: null }, errors: [{ type: 'FORBIDDEN', message: 'work does not have the correct permissions' }] })
  log.length = 0
  const refused = await resolve()
  assert.equal(!refused.ok && refused.error, 'GitHub did not change this conversation. You may not have permission in this repository.')
  assert.equal(log.filter((l) => l.args.includes('graphql')).length, 2, 'it is not looked at again')
  // A time limit of GitHub's own says nothing of whether it was done.
  refusal = JSON.stringify({ errors: [{ message: 'Something went wrong while executing your query. This may be the result of a timeout.' }] })
  const lost = await resolve()
  assert.equal(!lost.ok && lost.error, 'GitHub did not answer. Try again.')
  refusal = ''
})
