// Commit with nothing staged: every change is listed first, and only what was listed is committed.

import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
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
const { changesPublishState, commitAllChanges, commitEverything } = await import('./main/changePublish.ts')
const { noteTrustSettings } = await import('./main/folderTrust.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-commit-all-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))
const trust = (...folders: string[]) => noteTrustSettings({ commands: {}, trustedFolders: folders })
trust(base)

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

test('the folder is asked about first, and what was shown is committed once it is trusted', async () => {
  const { root, git, write, state } = repository('asked')
  write('a.txt', 'edited\n')
  trust()
  try {
    const shown = (await state())?.everything
    const asked = await commitAllChanges(root, shown?.revision, 'All of it')
    assert.ok(!asked.ok && asked.trust === root, JSON.stringify(asked))
    // A worktree is trusted as its repository is.
    const tree = join(base, 'asked-tree')
    git('worktree', 'add', '-q', '-b', 'tree', tree)
    setSessionFolders([root, tree])
    const there = await commitEverything(tree, 'Nothing yet', ['a.txt'])
    assert.equal(there.ok ? undefined : there.trust, root)
    assert.equal(git('log', '--format=%s').trim(), 'Start')
    trust(root)
    assert.deepEqual(await commitAllChanges(root, shown?.revision, 'All of it'), { ok: true })
  } finally {
    trust(base)
  }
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
  assert.equal(git('diff', '--cached', '--name-only'), '', 'nothing is left staged')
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

test('what changed inside a submodule stays out of the commit, and the rest goes in', async () => {
  const library = repository('library')
  const { root, git, write, state } = repository('with-submodule')
  git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library.root, 'libs/ui')
  git('commit', '-q', '-m', 'Add the library')
  write('libs/ui/a.txt', 'edited inside\n')
  const only = await state()
  assert.equal(only?.notEverything, 'submodules')
  assert.ok(!only?.everything && !only?.dirty, 'there is nothing to commit here')

  write('a.txt', 'edited\n')
  const shown = (await state())?.everything
  assert.deepEqual([shown?.files, shown?.submodules], [[{ path: 'a.txt' }], ['libs/ui']])
  const done = await commitAllChanges(root, shown?.revision, 'The rest')
  assert.ok(done.ok, JSON.stringify(done))
  assert.equal(git('show', '--format=', '--name-only').trim(), 'a.txt')
  assert.equal(git('status', '--porcelain').trim(), 'M libs/ui')

  // Another commit of it is taken in like any change, with more left inside.
  git('-C', 'libs/ui', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-a', '-m', 'Inside')
  write('libs/ui/a.txt', 'and again\n')
  const moved = (await state())?.everything
  assert.deepEqual([moved?.files, moved?.submodules], [[{ path: 'libs/ui' }], ['libs/ui']], 'both are told')
  assert.ok((await commitAllChanges(root, moved?.revision, 'Newer library')).ok)

  // Another commit alone is something to commit, unless the repository says to ignore the submodule.
  git('-C', 'libs/ui', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-a', '-m', 'Inside again')
  assert.equal((await state())?.dirty, true)
  git('config', 'submodule.libs/ui.ignore', 'all')
  const ignored = await state()
  assert.ok(ignored && !ignored.dirty && !ignored.everything && !ignored.notEverything)
})

test('a new file inside a submodule is named as staying out of the commit too', async () => {
  const library = repository('library-new')
  const { root, git, write, state } = repository('with-new-inside')
  git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library.root, 'libs/ui')
  git('commit', '-q', '-m', 'Add the library')
  write('libs/ui/fresh.txt', 'new inside\n')
  const only = await state()
  assert.equal(only?.notEverything, 'submodules')
  assert.ok(!only?.everything && !only?.dirty, 'there is nothing to commit here')
  write('a.txt', 'edited\n')
  const shown = (await state())?.everything
  assert.deepEqual([shown?.files, shown?.submodules], [[{ path: 'a.txt' }], ['libs/ui']])
  assert.ok((await commitAllChanges(root, shown?.revision, 'The rest')).ok)
  assert.equal(git('show', '--format=', '--name-only').trim(), 'a.txt')
  // Another commit of it is taken in, and what is new in it is told of.
  git('-C', 'libs/ui', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'Inside')
  const moved = (await state())?.everything
  assert.deepEqual([moved?.files, moved?.submodules], [[{ path: 'libs/ui' }], ['libs/ui']])
})

test('a commit that a hook refuses leaves what was staged as it was', async () => {
  const { root, git, write, state } = repository('refused')
  mkdirSync(join(root, 'hooks'))
  writeFileSync(join(root, 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  git('config', 'core.hooksPath', join(root, 'hooks').replaceAll('\\', '/'))
  write('a.txt', 'edited\n')
  await rm(join(root, 'gone.txt'))
  const before = git('status', '--porcelain')
  assert.ok(!(await commitAllChanges(root, (await state())?.everything?.revision, 'All of it')).ok)
  assert.equal(git('status', '--porcelain'), before)
  // Staged in part: that part is told from the rest again.
  git('add', 'a.txt')
  write('a.txt', 'edited since\n')
  const part = git('status', '--porcelain')
  assert.ok(!(await commitEverything(root, 'All of it', ['a.txt', 'gone.txt'])).ok)
  assert.deepEqual([git('status', '--porcelain'), git('show', ':a.txt')], [part, 'edited\n'])
  // Another file staged while the hook ran is not taken out again.
  write('theirs.txt', 'theirs\n')
  writeFileSync(join(root, 'hooks', 'pre-commit'), '#!/bin/sh\ngit add theirs.txt\nexit 1\n', { mode: 0o755 })
  assert.ok(!(await commitEverything(root, 'All of it', ['a.txt', 'gone.txt'])).ok)
  assert.match(git('diff', '--cached', '--name-only'), /^theirs\.txt$/m)
  assert.ok(!existsSync(join(root, '.git', 'index.lock')))
})

test('a push names the submodules whose commit is only here', async () => {
  const library = repository('pushed-library')
  const { root, git, state } = repository('pushing')
  git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library.root, 'libs/ui')
  git('commit', '-q', '-m', 'Add the library')
  git('init', '-q', '--bare', join(base, 'pushing.git'))
  git('remote', 'add', 'origin', join(base, 'pushing.git'))
  const named = async () => (await changesPublishState(root, 'push'))?.submodulesToPush
  assert.equal(await named(), undefined, 'the library has that commit')
  git('push', '-q', 'origin', 'main')
  const inside = (...args: string[]) => git('-C', 'libs/ui', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args)
  inside('commit', '-q', '--allow-empty', '-m', 'Only here')
  assert.equal(await named(), undefined, 'nothing to push names it yet')
  git('commit', '-q', '-a', '-m', 'Newer library')
  assert.deepEqual(await named(), ['libs/ui'])
  assert.equal((await state())?.submodulesToPush, undefined, 'only the push dialog asks')
  inside('-c', 'protocol.file.allow=always', 'push', '-q', 'origin', 'HEAD:refs/heads/kept')
  assert.equal(await named(), undefined, 'pushed')
  inside('commit', '-q', '--allow-empty', '-m', 'Only here too')
  git('commit', '-q', '-a', '-m', 'Newer again')
  git('submodule', '--quiet', 'deinit', '-f', 'libs/ui')
  assert.equal(await named(), undefined, 'one not checked out cannot be told')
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
