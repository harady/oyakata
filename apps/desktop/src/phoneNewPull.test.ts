// A pull request made from a phone is of what the person was shown, and of nothing else. Git is
// real, in a folder made for the test; GitHub is a stand-in.

import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { PullRequestDraft } from './shared/api.ts'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

const github = {
  open: null as object | null | undefined,
  known: true,
  answer: { ok: true, url: 'https://github.com/hana/app/pull/12' } as object,
  made: [] as PullRequestDraft[],
  noted: [] as { root: string; branch: string; pr: object }[],
}
;(globalThis as { github?: unknown }).github = github
loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
  './draftAgent': 'export const askAgentOnce = 0, DRAFT_AGENTS = [], isDraftAgent = () => false',
  './pullRequests': `
    const g = globalThis.github
    export const createGitHubRepository = 0, repositoryOwner = 0
    export const prepareGitHubPullRequest = async (root, repository, branch, head) => ({ ok: true, draft: { login: 'hana', base: 'main', repository, branch, head, title: branch, body: '' } })
    export const createGitHubPullRequest = async (root, repository, branch, head, draft) => { g.made.push(draft); return g.answer }
    export const openPullRequest = async () => g.open
    export const knownWithoutPullRequest = () => g.known
    export const notePullRequest = async (root, branch, pr) => { g.noted.push({ root, branch, pr }) }`,
})
const { setSessionFolders } = await import('./main/changes.ts')
const { makePhonePull, phoneCanMakePull, phoneNewPull } = await import('./main/phoneNewPull.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-phone-new-pull-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))

const run = (args: string[], cwd: string) => {
  const done = spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
  assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
}

/** A checkout on `feature/next`, all of it on origin, which is said to be on GitHub. */
function repository(name: string) {
  Object.assign(github, { open: null, known: true, answer: { ok: true, url: 'https://github.com/hana/app/pull/12' }, made: [], noted: [] })
  const root = join(base, name)
  run(['init', '-q', '-b', 'main', name], base)
  const git = (...args: string[]) => run(args, root)
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git('config', key, value)
  const commit = (file: string) => {
    writeFileSync(join(root, file), file)
    git('add', '--', file)
    git('commit', '-q', '-m', file)
  }
  commit('a.txt')
  run(['init', '-q', '--bare', '-b', 'main', `${name}-origin`], base)
  git('remote', 'add', 'origin', join(base, `${name}-origin`))
  git('push', '-q', 'origin', 'main')
  git('switch', '-q', '-c', 'feature/next')
  commit('b.txt')
  git('push', '-q', 'origin', 'feature/next')
  git('remote', 'set-url', 'origin', 'https://github.com/hana/app.git')
  setSessionFolders([root])
  return { root, tree: { root }, git, commit }
}
const words = { title: 'Show the next run', body: 'In each row.', draft: false }
const look = async (at: { root: string; tree: { root: string } }) => {
  const answer = await phoneNewPull(at.root, at.tree, false)
  assert.ok('pull' in answer, JSON.stringify(answer))
  return answer
}

test('one is offered only of a branch that is all on origin, and that GitHub said has none', async () => {
  const at = repository('offered')
  const can = (branch = 'feature/next') => phoneCanMakePull(at.root, at.tree, branch)
  assert.equal(await can(), true)
  assert.equal(await phoneCanMakePull(at.root, undefined, 'feature/next'), false)
  github.known = false
  assert.equal(await can(), false)
  github.known = true
  writeFileSync(join(at.root, 'c.txt'), 'c')
  assert.equal(await can(), false, 'something is not committed')
  at.commit('c.txt')
  assert.equal(await can(), false, 'something is not pushed')
  at.git('switch', '-q', 'main')
  assert.equal(await can('main'), false, 'the default branch')
  at.git('switch', '-q', 'feature/next')
  at.git('reset', '-q', '--hard', 'origin/feature/next')
  assert.equal(await can(), true)
  at.git('remote', 'set-url', 'origin', 'https://example.com/hana/app.git')
  assert.equal(await can(), false, 'not on GitHub')
})

test('it is made as it was shown, with the words of the phone, and noted', async () => {
  const at = repository('made')
  const { pull, open } = await look(at)
  assert.deepEqual({ ...pull, stamp: '' }, { to: 'hana/app', branch: 'feature/next', base: 'main', login: 'hana', title: 'feature/next', stamp: '' })
  assert.equal(open, undefined)
  assert.equal(github.made.length, 0, 'looking makes nothing')
  const url = 'https://github.com/hana/app/pull/12'
  assert.deepEqual(await makePhonePull(at.root, at.tree, { stamp: pull.stamp, ...words, draft: true }), { ok: true, pull: { number: 12, url, title: words.title } })
  const { head: _head, ...sent } = github.made[0]!
  assert.deepEqual(sent, { login: 'hana', base: 'main', repository: 'hana/app', branch: 'feature/next', ...words, draft: true })
  assert.deepEqual(github.noted, [{ root: at.root, branch: 'feature/next', pr: { number: 12, url, title: words.title, state: 'draft' } }])
})

test('what changed after the look is said, and nothing is made', async () => {
  const at = repository('moved')
  const { stamp } = (await look(at)).pull
  const press = (given = stamp) => makePhonePull(at.root, at.tree, { stamp: given, ...words })
  const changed = (moved: string) => ({ ok: false, why: 'changed', moved })
  at.git('remote', 'set-url', 'origin', 'https://github.com/other/app.git')
  assert.deepEqual(await press(), changed('to'))
  at.git('remote', 'set-url', 'origin', 'https://github.com/hana/app.git')
  at.commit('c.txt')
  assert.deepEqual(await press(), changed('commits'))
  at.git('reset', '-q', '--hard', 'HEAD~1')
  at.git('switch', '-q', 'main')
  assert.deepEqual(await press(), changed('branch'))
  at.git('switch', '-q', 'feature/next')
  assert.deepEqual(await press('0'.repeat(20)), changed('unread'), 'one it never showed')
  assert.deepEqual(await makePhonePull(base, at.tree, { stamp, ...words }), changed('unread'), 'one of another folder')
  assert.equal(github.made.length, 0)
  for (const why of ['account', 'base']) {
    github.answer = { ok: false, error: 'x', why }
    assert.deepEqual(await press(), changed(why))
  }
})

test('one that is there already is shown, not made again; a lost answer is said to be one', async () => {
  const at = repository('there')
  const url = 'https://github.com/hana/app/pull/9'
  const there = { title: 'By an agent', html_url: url, draft: false }
  const { stamp } = (await look(at)).pull
  github.answer = { ok: false, error: 'x', why: 'open', open: there }
  const open = { number: 9, url, title: 'By an agent' }
  assert.deepEqual(await makePhonePull(at.root, at.tree, { stamp, ...words }), { ok: false, why: 'open', open })
  assert.deepEqual(github.noted.at(-1)?.pr, { ...open, state: 'open' })
  github.answer = { ok: false, error: 'x', why: 'unknown' }
  assert.deepEqual(await makePhonePull(at.root, at.tree, { stamp, ...words }), { ok: false, why: 'unknown' })
  github.answer = { ok: false, error: 'No.' }
  assert.deepEqual(await makePhonePull(at.root, at.tree, { stamp, ...words }), { ok: false, why: 'refused', error: 'No.' })
  github.open = there
  assert.deepEqual((await look(at)).open, open)
  github.open = undefined
  assert.deepEqual(await phoneNewPull(at.root, at.tree, false), { error: 'The GitHub request failed.' })
})
