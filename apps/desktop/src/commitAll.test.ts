// Commit with nothing staged: every change is listed first, and only what was listed is committed.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

// What a commit does not need: the app's saved state, GitHub and the agents that draft texts.
loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
  './pullRequests': 'export const createGitHubPullRequest = 0, createGitHubRepository = 0, prepareGitHubPullRequest = 0, repositoryOwner = 0',
  './draftAgent': 'export const askAgentOnce = 0, DRAFT_AGENTS = [], isDraftAgent = () => false',
})
const { setSessionFolders } = await import('./main/changes.ts')
const { changesPublishState, commitAllChanges } = await import('./main/changePublish.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-commit-all-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))

function repository(name: string) {
  const root = join(base, name)
  const run = (args: string[], cwd = root) => spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
  const git = (...args: string[]) => {
    const done = run(args)
    assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
    return String(done.stdout)
  }
  const write = (file: string, text: string) => writeFileSync(join(root, file), text)
  assert.equal(run(['init', '-q', '-b', 'main', name], base).status, 0)
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git('config', key, value)
  write('a.txt', 'start\n')
  write('gone.txt', 'start\n')
  git('add', '.')
  git('commit', '-q', '-m', 'Start')
  setSessionFolders([root])
  return { root, git, run, write, state: () => changesPublishState(root, 'commit') }
}

test('every change is listed, new files marked, and committed together', async () => {
  const { root, git, write, state } = repository('all')
  assert.equal((await state())?.everything, undefined, 'nothing changed')
  write('a.txt', 'edited\n')
  write('new 日本.txt', 'new\n')
  await rm(join(root, 'gone.txt'))
  const shown = (await state())?.everything
  assert.deepEqual(shown?.files.toSorted((a, b) => a.path.localeCompare(b.path)), [{ path: 'a.txt' }, { path: 'gone.txt' }, { path: 'new 日本.txt', isNew: true }])
  assert.equal((await changesPublishState(root))?.everything, undefined, 'only the commit dialog asks for it')
  const done = await commitAllChanges(root, shown?.revision, 'All of it')
  assert.ok(done.ok, JSON.stringify(done))
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(git('log', '-1', '--format=%s').trim(), 'All of it')
})

test('a commit Git has no name for says so, and goes through once it has one', async (t) => {
  const { root, git, write, state } = repository('nameless')
  const own = process.env.GIT_CONFIG_GLOBAL
  t.after(() => { if (own === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = own })
  process.env.GIT_CONFIG_GLOBAL = join(base, 'no-such-config')
  git('config', '--unset', 'user.name')
  git('config', '--unset', 'user.email')
  // Never made up from the computer's own names.
  git('config', 'user.useConfigOnly', 'true')
  write('a.txt', 'edited\n')
  const commit = async () => commitAllChanges(root, (await state())?.everything?.revision, 'All of it')
  const refused = await commit()
  assert.ok(!refused.ok)
  assert.match(refused.error, /does not know your name and email yet/)
  assert.ok('detail' in refused && refused.detail)
  git('reset', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  const done = await commit()
  assert.ok(done.ok, JSON.stringify(done))
})

test('nothing is staged or committed once the changes are not the ones shown', async () => {
  const { root, git, write, state } = repository('changed')
  write('a.txt', 'edited\n')
  const refused = async (change: () => void) => {
    const shown = (await state())?.everything
    assert.ok(shown)
    change()
    const done = await commitAllChanges(root, shown.revision, 'All of it')
    assert.ok(!done.ok, 'refused')
    assert.equal(git('log', '-1', '--format=%s').trim(), 'Start')
  }
  await refused(() => write('a.txt', 'edited again\n'))
  await refused(() => write('.env', 'SECRET=1\n'))
  assert.equal(git('diff', '--cached', '--name-only'), '')
  await refused(() => { git('add', 'a.txt') })
  const staged = await state()
  assert.ok(staged?.commitRevision && !staged.everything, 'something staged is committed as before')
  assert.ok(!(await commitAllChanges(root, undefined, 'All of it')).ok)
})

test('a clash that is not resolved keeps every commit from being offered', async () => {
  const { root, git, run, write, state } = repository('clash')
  write('a.txt', 'kept aside\n')
  git('stash', '-q')
  write('a.txt', 'newer\n')
  git('commit', '-q', '-a', '-m', 'Newer')
  run(['stash', 'pop'])
  write('new.txt', 'new\n')
  const held = await state()
  assert.equal(held?.notEverything, 'conflict')
  assert.ok(!held?.everything && !held?.commitRevision && !held?.history)
  assert.ok(!(await commitAllChanges(root, undefined, 'All of it')).ok)
  assert.notEqual(git('ls-files', '--unmerged'), '', 'and nothing was staged')
  write('a.txt', 'both\n')
  git('add', 'a.txt')
  assert.ok((await state())?.commitRevision, 'resolved and staged')
})

test('a commit is done once Git is, though its hook left a program running', async () => {
  const { root, git, write, state } = repository('left-running')
  git('config', 'core.hooksPath', join(root, '.git', 'hooks').replaceAll('\\', '/'))
  mkdirSync(join(root, '.git', 'hooks'), { recursive: true })
  // It holds Git's output open, as a server started from a hook does.
  writeFileSync(join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n(cd / && exec sleep 30) &\nexit 0\n', { mode: 0o755 })
  write('a.txt', 'edited\n')
  const began = performance.now()
  const done = await commitAllChanges(root, (await state())?.everything?.revision, 'With a hook')
  assert.ok(done.ok, JSON.stringify(done))
  assert.ok(performance.now() - began < 20_000, 'not waited for')
  assert.equal(git('log', '-1', '--format=%s').trim(), 'With a hook')
})
