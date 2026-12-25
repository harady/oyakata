import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
const { updateCheckout } = await import('./main/changePublish.ts')

test('the local base merge needs trust, matching refs and a clean checkout', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'update-branch-'))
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
  assert.deepEqual(await update(), { ok: false, error: TRUST_FIRST })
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
