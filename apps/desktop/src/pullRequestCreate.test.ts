// A pull request is made once, whatever is cut on the way (src/main/pullRequests.ts, farPullRequest.ts).
// GitHub, gh and the machine are stand-ins; as GitHub does, it refuses a second one of a branch.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequestDraft } from './shared/api.ts'
import { loadAsBuilt } from './mainImports.ts'

type Done = (error: unknown, out: string, err: string) => void
const head = 'a'.repeat(40)
const github = { made: [] as { head: string; base: string; title: string; html_url: string; draft?: boolean }[], drafts: true, posts: 0, answers: true, reads: true, compared: '' }
const machine = { connected: true }
const stands = globalThis as { gh?: unknown; answer?: unknown }
stands.answer = () => (machine.connected ? { ok: true, value: { repository: 'example/app', branch: 'fix', head } } : { ok: false, why: 'apart' })
stands.gh = (args: string[], done: Done) => {
  let input = ''
  const cut = () => done({ code: 1 }, '', 'read: connection reset by peer')
  setImmediate(() => {
    const at = args.join(' ')
    if (args[0] === 'auth') return done(null, 'token', '')
    if (at.includes(' user ')) return done(null, 'me', '')
    if (at.includes('/git/ref/')) return done(null, head, '')
    if (at.includes('/compare/main...' + head)) return github.reads ? done(null, github.compared + '\n', '') : cut()
    if (at.includes('/pulls?')) return github.reads ? done(null, JSON.stringify(github.made), '') : cut()
    if (!at.includes('--method POST')) return done(null, 'main', '')
    github.posts++
    const asked = JSON.parse(input) as PullRequestDraft & { head: string }
    if (asked.draft && !github.drafts) return done({ code: 1 }, '{"message":"Draft pull requests are not supported in this repository."}', 'gh: Draft pull requests are not supported in this repository. (HTTP 422)')
    if (github.made.some((p) => p.head === asked.head && p.base === asked.base)) return done({ code: 1 }, '', 'gh: Validation Failed (HTTP 422)')
    github.made.push({ ...asked, html_url: `https://github.com/example/app/pull/${github.made.length + 1}` })
    return github.answers ? done(null, JSON.stringify(github.made.at(-1)), '') : cut()
  })
  return { stdin: { on() {}, end: (text: string) => { input = text } } }
}
loadAsBuilt({
  electron: 'export const app = {}',
  '../shared/hiddenChild': 'export const execFileHidden = (file, args, options, done) => globalThis.gh(args, done)',
  './changePublish': "export const failed = (error) => ({ ok: false, error }); export const stale = () => failed('stale'); export const BAD_DRAFT = failed('draft'); export const pullRequestDraftOf = (draft) => draft",
  './farFolder': 'export const askFar = async () => globalThis.answer()',
  './farFiles': "export const isFar = (p) => p.startsWith('ssh://')",
  './farRepositories': 'export const farRepositoryName = async () => null, repositoryToAgree = 0',
  './farWorktrees': 'export const farHeadOfOurs = 0, farRepositoryRoot = 0',
  './worktrees': 'export const git = 0, skippedChanges = 0, repositoryRoot = 0, SAFE_GIT_ENV = {}, repositoryWithCheckout = 0, madeFrom = 0, sameFolder = 0',
})
const { previewFarPullRequest, publishFarPullRequest } = await import('./main/farPullRequest.ts')

const create = (title = 'Fix', draft?: boolean) => publishFarPullRequest('ssh://box/work/app', 'r', { login: 'me', base: 'main', repository: 'example/app', branch: 'fix', head, title, body: '', ...(draft === undefined ? {} : { draft }) })
const anew = (given: Partial<typeof github> = {}) => Object.assign(github, { made: [], posts: 0, answers: true, reads: true, compared: '', drafts: true }, given)
const url = 'https://github.com/example/app/pull/1'

test('the title is at first the subject of the only commit, and else the name of the branch', async () => {
  const title = async (given: Partial<typeof github>) => {
    anew(given)
    const said = await previewFarPullRequest('ssh://box/work/app', 'r')
    return said.ok ? said.draft.title : said.error
  }
  assert.equal(await title({ compared: 'Fix the loader\n\nIt read past the end.' }), 'Fix the loader')
  assert.equal(await title({ compared: 'x'.repeat(300) }), 'x'.repeat(256))
  // Several commits, or GitHub does not say.
  assert.equal(await title({ compared: '' }), 'fix')
  assert.equal(await title({ compared: 'Fix the loader', reads: false }), 'fix')
})

test('the machine is needed only until it has said what the pull request is made from', async () => {
  anew()
  machine.connected = false
  assert.deepEqual(await create(), { ok: false, error: 'That machine is not connected.' })
  assert.equal(github.posts, 0)
  machine.connected = true
  const making = create()
  machine.connected = false
  assert.deepEqual(await making, { ok: true, url })
  machine.connected = true
})

test('one made whose answer was lost is found, and not made again', async () => {
  anew({ answers: false })
  assert.deepEqual(await create(), { ok: true, url })
  assert.deepEqual(await create('Another title'), { ok: false, error: 'This branch already has an open pull request.', why: 'open', open: github.made[0] })
  assert.equal(github.made.length, 1)
})

test('it is made as a draft only when that was chosen, and a repository without drafts says so', async () => {
  anew()
  assert.deepEqual(await create('Fix', false), { ok: true, url })
  assert.equal('draft' in github.made[0]!, false)
  anew()
  assert.deepEqual(await create('Fix', true), { ok: true, url })
  assert.equal(github.made[0]!.draft, true)
  anew({ drafts: false })
  assert.deepEqual(await create('Fix', true), { ok: false, error: 'This repository does not take draft pull requests.' })
  assert.equal(github.made.length, 0)
})

test('when GitHub does not say either, it is said that it is not known', async () => {
  anew({ answers: false, reads: false })
  const said = await create()
  assert.ok(!said.ok && said.error.includes('it is not known whether'), JSON.stringify(said))
  assert.equal(github.posts, 1)
})
