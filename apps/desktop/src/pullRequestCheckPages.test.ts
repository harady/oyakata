import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  electron: 'export const app = {}',
  '../shared/hiddenChild': 'export const execFileHidden = (file, args, options, done) => globalThis.gh(args, done)',
  './farFiles': 'export const isFar = () => false',
  './farRepositories': 'export const farRepositoryName = async () => null, repositoryToAgree = 0',
  './farWorktrees': 'export const farHeadOfOurs = 0, farRepositoryRoot = 0',
  './pathChecks': 'export const isFullPath = () => true, isLocalPath = () => true',
  './worktrees': 'export const git = 0, repositoryRoot = (root) => root, SAFE_GIT_ENV = {}',
  './pullRequestComments': 'export const listPullRequestReviewComments = 0, LOOK_AGAIN_MS = 0, pullRequestReviewActor = 0, resolvedThreads = 0, resolvePullRequestThread = 0, reviewResource = 0, writePullRequestReviewComment = 0, REVIEW_COMMENTS_LIMIT = 30, reviewFixture = () => true, reviewRow = 0',
})
const { projectPullRequests, readWatchedPullRequests } = await import('./main/pullRequests.ts')

const pass = Array.from({ length: 100 }, (_, i) => ({ name: 'job-' + i, state: 'SUCCESS' }))
const pull = (number: number, statusCheckRollup = pass) => ({
  number, title: 'Example', headRefName: 'topic-' + number, baseRefName: 'main', state: 'OPEN',
  url: 'https://github.com/example/repo/pull/' + number, headRefOid: 'head', statusCheckRollup,
})

test('a full page in the list needs a separate reading for the project and the watched pull request', async () => {
  const asked: string[] = []
  const rows = [pull(1), pull(2, pass.slice(1)), pull(3)]
  const all = [...pass, { name: 'last', state: 'FAILURE' }]
  let offline = false
  let refused = false
  const gh = (args: string[], done: (err: unknown, out: string, errText: string) => void) => {
    if (args[0] === 'api') return done(null, '{"login":"me"}', '')
    if (args[1] === 'list') return done(null, JSON.stringify(rows), '')
    asked.push(args.slice(1, 3).join(' '))
    if (offline) return done({ code: 1 }, '', 'error connecting to api.github.com')
    if (refused && args[1] === 'view') {
      if (args.some((arg) => arg.includes('statusCheckRollup'))) return done({ code: 1 }, '', 'GraphQL: Resource not accessible by personal access token (repository.pullRequest.statusCheckRollup)')
      return done(null, JSON.stringify({ ...pull(1), statusCheckRollup: undefined }), '')
    }
    const checks = args[2] === '3' ? pass : all
    done(null, JSON.stringify(args[1] === 'view' ? pull(1, checks) : checks), '')
  }
  Object.assign(globalThis, { gh })
  const list = async () => {
    const result = await projectPullRequests('repo', true)
    assert.ok(result.ok)
    return result.pulls.sort((a, b) => a.number - b.number).map((p) => p.checks)
  }
  assert.deepEqual(await list(), ['fail', 'pass', 'pass'])
  const watched = await readWatchedPullRequests('repo', [1, 2])
  assert.equal(watched.get(1)?.snapshot.checks?.at(-1)?.state, 'fail')
  assert.deepEqual(asked.sort(), ['checks 1', 'checks 3', 'view 1'])
  offline = true
  assert.deepEqual(await list(), [null, 'pass', null])
  assert.equal((await readWatchedPullRequests('repo', [1])).has(1), false)
  offline = false
  refused = true
  asked.length = 0
  const limited = await readWatchedPullRequests('repo', [1])
  assert.equal(limited.get(1)?.title, 'Example')
  assert.deepEqual(limited.get(1)?.snapshot.checks, [])
  assert.deepEqual(asked, ['view 1', 'view 1'])
  refused = false
  asked.length = 0
  rows.splice(0, rows.length, ...Array.from({ length: 21 }, (_, i) => pull(i + 1)))
  const bounded = await list()
  assert.equal(asked.length, 20)
  assert.equal(bounded.filter((mark) => mark === null).length, 1)
})
