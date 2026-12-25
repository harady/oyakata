import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({
  './appState': 'export const savedSettings = () => ({}); export const sessionById = () => undefined',
  './pullRequests': 'export const createGitHubPullRequest = 0, createGitHubRepository = 0, prepareGitHubPullRequest = 0, repositoryOwner = 0',
})
const { setSessionFolders } = await import('./main/changes.ts')
const { noteTrustSettings, TRUST_FIRST } = await import('./main/folderTrust.ts')
const { changesPublishState, mergeChangesBranch, pullChangesBranch, pushChangesBranch, updateCheckout } = await import('./main/changePublish.ts')

test('the local base merge needs trust, matching refs and a clean checkout', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'update-branch-')))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const git = (...args: string[]) => {
    const done = spawnSyncHidden('git', args, { cwd: root, encoding: 'utf8' })
    assert.equal(done.status, 0, String(done.stderr))
    return String(done.stdout).trim()
  }
  git('init', '--template=', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('commit', '--allow-empty', '-m', 'Start')
  const head = git('rev-parse', 'HEAD')
  git('branch', 'topic')
  git('commit', '--allow-empty', '-m', 'Advance')
  const tip = git('rev-parse', 'HEAD')
  git('switch', 'topic')
  git('remote', 'add', 'origin', root)
  setSessionFolders([root])
  const update = (branch = 'topic', commit = head) => updateCheckout(root, 'example/app', branch, commit, 'main', root)
  assert.deepEqual(await update(), { ok: false, error: TRUST_FIRST, trust: root })
  noteTrustSettings({ commands: {}, trustedFolders: [root] })
  assert.equal((await update('other')).ok, false)
  assert.equal((await update('topic', tip)).ok, false)
  assert.equal((await updateCheckout(root, 'example/app', 'topic', head, 'main')).ok, false)
  await writeFile(join(root, 'new.txt'), 'local')
  git('add', 'new.txt')
  assert.equal((await update()).ok, false)
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('show', ':new.txt'), 'local')
  git('restore', '--staged', '--worktree', '--', 'new.txt')
  assert.deepEqual(await update(), { ok: true, conflicts: 0 })
  assert.equal(git('rev-parse', 'HEAD'), tip)
})

test('only an explicit merge in the same clean checkout can integrate a rejected push or pull', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'merge-origin-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const repo = join(root, 'work')
  const origin = join(root, 'remote')
  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSyncHidden('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
    assert.equal(result.status, 0, String(result.stderr))
    return String(result.stdout).trim()
  }
  git(root, 'init', '--template=', '-b', 'main', origin)
  git(origin, 'commit', '--allow-empty', '-m', 'Start')
  git(root, 'clone', '--template=', origin, repo)
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'config', 'commit.gpgsign', 'false')
  git(repo, 'commit', '--allow-empty', '-m', 'Here')
  git(origin, 'commit', '--allow-empty', '-m', 'There')
  setSessionFolders([repo])
  noteTrustSettings({ commands: {}, trustedFolders: [repo] })
  const local = git(repo, 'rev-parse', 'HEAD')
  const remote = git(origin, 'rev-parse', 'HEAD')
  const state = await changesPublishState(repo)
  assert.ok(state)
  for (const operation of [pushChangesBranch, pullChangesBranch]) {
    const result = await operation(repo, state.revision)
    assert.ok(!result.ok && result.why === 'diverged' && result.canMerge)
    assert.equal(git(repo, 'rev-parse', 'HEAD'), local)
  }
  const merge = () => mergeChangesBranch(repo, state.revision)
  git(repo, 'switch', '-c', 'changed')
  assert.equal((await merge()).ok, false)
  git(repo, 'switch', 'main')
  git(repo, 'remote', 'set-url', '--push', 'origin', root)
  assert.equal((await merge()).ok, false)
  assert.equal((await mergeChangesBranch(repo, (await changesPublishState(repo))?.revision)).ok, false)
  git(repo, 'config', '--unset', 'remote.origin.pushurl')
  await writeFile(join(repo, 'new.txt'), 'local')
  assert.equal((await merge()).ok, false)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), local)
  await rm(join(repo, 'new.txt'))
  assert.deepEqual(await merge(), { ok: true, conflicts: 0 })
  assert.equal(git(repo, 'rev-parse', 'HEAD^1'), local)
  assert.equal(git(repo, 'rev-parse', 'HEAD^2'), remote)
  assert.equal(git(origin, 'rev-parse', 'HEAD'), remote)

  for (const rewrite of ['amend', 'rebase']) {
    await t.test(`a refused push or pull after ${rewrite} keeps the replaced commits out`, async () => {
      git(repo, 'switch', '-c', rewrite, local)
      git(repo, 'push', '-q', 'origin', rewrite)
      if (rewrite === 'amend') git(repo, 'commit', '--amend', '--allow-empty', '-m', 'Rewritten')
      else git(repo, 'rebase', remote)
      const rewritten = git(repo, 'rev-parse', 'HEAD')
      assert.notEqual(rewritten, local)
      const current = await changesPublishState(repo)
      assert.ok(current)
      for (const operation of [pushChangesBranch, pullChangesBranch]) {
        const result = await operation(repo, current.revision)
        assert.ok(!result.ok && result.why === 'diverged')
        assert.equal(result.canMerge, undefined)
        assert.match(result.error, /rewritten locally/)
      }
      assert.equal((await mergeChangesBranch(repo, current.revision)).ok, false)
      assert.equal(git(repo, 'rev-parse', 'HEAD'), rewritten)
      assert.equal(git(origin, 'rev-parse', rewrite), local)
    })
  }
})
