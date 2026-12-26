// A project's list of pull requests is kept for a short while: never an answer older than what is
// known (src/main/pullRequests.ts). gh is a stand-in that answers when the test says.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Done = (error: unknown, out: string, err: string) => void
delete process.env.GH_TOKEN
delete process.env.GITHUB_TOKEN
let merges = 0
/** The lists asked for and not answered yet, in the order they were asked. */
/** `null`: answered with none open. */
const waiting: ((requested: boolean | null) => void)[] = []
const stands = globalThis as { gh?: unknown; nameOf?: unknown }
stands.nameOf = () => 'me/site'
stands.gh = (args: string[], _options: unknown, done: Done) => {
  const at = args.join(' ')
  if (at.includes('/pulls/8/merge')) {
    merges++
    void setImmediate(() => done(null, 'true', ''))
    return { stdin: { on() {}, end() {} } }
  }
  if (args[0] !== 'pr') return void setImmediate(() => done(null, at.startsWith('auth status') ? '  ✓ Logged in to github.com account me (keyring)\n  - Active account: true\n' : at.startsWith('auth token') ? 'token\n' : args.includes('--jq') ? 'me' : '{"login":"me"}', ''))
  waiting.push((requested) => done(null, JSON.stringify(requested === null ? [] : [{ number: 8, title: 'Faster start', url: 'https://github.com/me/site/pull/8', state: 'OPEN', isDraft: false, author: { login: 'bea' },
    headRefName: 'fast', baseRefName: 'main', updatedAt: '2026-12-01T00:00:00Z', reviewRequests: requested ? [{ login: 'me' }] : [], statusCheckRollup: [] }]), ''))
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
const { found, keepSearched, knownPullRequest, projectPullRequests, forgetProjectPullRequests } = await import('./main/pullRequests.ts')

const { mergePullRequest } = await import('./main/pullRequestMerge.ts')

const asked = async (n: number) => {
  for (const end = Date.now() + 5000; waiting.length < n;) {
    assert.ok(Date.now() < end, 'the list was asked for')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const requested = async (reply: ReturnType<typeof projectPullRequests>) => {
  const list = await reply
  assert.ok(list.ok, JSON.stringify(list))
  return list.pulls[0]?.reviewRequested ?? false
}

test('a list asked for before a review was sent is not kept, though it is answered last', async () => {
  const before = projectPullRequests('/site', false)
  await asked(1)
  forgetProjectPullRequests()
  const after = projectPullRequests('/site', true)
  await asked(2)
  waiting[1]!(false)
  assert.equal(await requested(after), false)
  waiting[0]!(true)
  assert.equal(await requested(before), true)
  assert.equal(await requested(projectPullRequests('/site', false)), false, 'opened again soon, it is the newer one')
  assert.equal(waiting.length, 2, 'and GitHub is not asked again')
})

test('nor when nothing newer was read yet', async () => {
  forgetProjectPullRequests()
  const before = projectPullRequests('/site', false)
  await asked(3)
  forgetProjectPullRequests()
  waiting[2]!(true)
  assert.equal(await requested(before), true)
  const next = projectPullRequests('/site', false)
  await asked(4)
  waiting[3]!(false)
  assert.equal(await requested(next), false)
})

test('one open while its review is sent is still known until the list is read again', () => {
  forgetProjectPullRequests()
  assert.equal(knownPullRequest('/site', 8)?.title, 'Faster start')
})

test('of two reads, the one asked last is kept, whichever is answered last', async () => {
  const first = projectPullRequests('/site', true)
  await asked(5)
  const second = projectPullRequests('/site', true)
  await asked(6)
  waiting[5]!(false)
  await second
  waiting[4]!(true)
  assert.equal(await requested(first), true)
  assert.equal(await requested(projectPullRequests('/site', false)), false)
})

test('one of the list is merged with no branch here, and leaves ours of the same name alone', async () => {
  const url = 'https://github.com/me/site/pull/8'
  const ours = { number: 3, state: 'open' as const, url: 'https://github.com/me/site/pull/3' }
  found.set('/site', { fast: ours })
  const merge = (branch: string, at = url) => mergePullRequest('/site', branch, at, 'merge', 'a'.repeat(40), 'me')
  assert.ok(!(await merge('other')).ok, 'its branch is the one the list says')
  assert.ok(!(await merge('fast', url + '1')).ok)
  assert.equal(merges, 0)
  const done = await merge('fast')
  assert.ok(done.ok && done.pullRequest.state === 'merged', JSON.stringify(done))
  assert.deepEqual([merges, found.get('/site'), knownPullRequest('/site', 8)?.state], [1, { fast: ours }, 'merged'])
  assert.ok(!(await merge('fast')).ok, 'not a second time')
  assert.equal(merges, 1)
  const again = projectPullRequests('/site', false)
  await asked(7)
  waiting[6]!(false)
  assert.ok((await again).ok, 'and the list is read anew')
  // Gone from the list, it is not open again for a search that said so before.
  keepSearched('/site', { number: 8, state: 'open', url })
  forgetProjectPullRequests()
  const without = projectPullRequests('/site', false)
  await asked(8)
  waiting[7]!(null)
  await without
  assert.equal(knownPullRequest('/site', 8)?.state, 'merged')
})
