// What a worktree holds that git's own look at it leaves out is told of, and not deleted unless let go. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { inTrustedFolders, loadAsBuilt } from './mainImports.ts'

inTrustedFolders()
loadAsBuilt()
const { removeWorktree, worktreeState } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-unseen-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const root = join(base, 'app')
execFileSync('git', ['init', '-q', '-b', 'main', root], { windowsHide: true })
// Line ends as Windows' git writes them: a file it checked out is no change for them.
git(root, 'config', 'core.autocrlf', 'true')
writeFileSync(join(root, 'file.txt'), 'one\n')
writeFileSync(join(root, 'kept.txt'), 'one\n')
writeFileSync(join(root, '.gitignore'), '.claude/\n')
git(root, 'add', '.')
git(root, 'commit', '-qm', 'first')

let made = 0
const worktree = () => {
  const branch = `w${++made}`
  const path = join(root, '.claude', 'worktrees', branch)
  git(root, 'worktree', 'add', '-q', '-b', branch, path)
  return { path, branch }
}
const nothing = { changes: [], ignored: [], unmerged: false }
/** It is told of, stays unless it is let go, and goes when it is. */
const asked = async (w: ReturnType<typeof worktree>, told: object) => {
  assert.deepEqual(await worktreeState(root, w.path, w.branch), { ...nothing, ...told })
  assert.deepEqual(await removeWorktree(root, w.path, w.branch, {}), { ok: false, reason: 'changes' })
  assert.ok(existsSync(join(w.path, '.git')))
  assert.deepEqual(await removeWorktree(root, w.path, w.branch, { discardChanges: true }), { ok: true, branch: 'deleted' })
  assert.ok(!existsSync(w.path))
}

test('new files are told of when git is set to leave them out', async () => {
  git(root, 'config', 'status.showUntrackedFiles', 'no')
  try {
    const w = worktree()
    writeFileSync(join(w.path, 'new.txt'), 'x')
    await asked(w, { changes: ['new.txt'] })
  } finally {
    git(root, 'config', '--unset', 'status.showUntrackedFiles')
  }
})

test('commits on no branch are told of; on a branch, or in one already, they are not', async () => {
  const w = worktree()
  git(w.path, 'switch', '-q', '--detach')
  assert.deepEqual(await worktreeState(root, w.path, w.branch), nothing)
  git(w.path, 'commit', '-q', '--allow-empty', '-m', 'only here')
  const first = git(w.path, 'rev-parse', 'HEAD')
  assert.equal((await worktreeState(root, w.path, w.branch)).detached, first)
  git(w.path, 'commit', '-q', '--allow-empty', '-m', 'one more')
  await asked(w, { detached: git(w.path, 'rev-parse', 'HEAD') })

  const other = worktree()
  git(other.path, 'switch', '-q', '-c', 'moved-on')
  git(other.path, 'commit', '-q', '--allow-empty', '-m', 'on its branch')
  assert.deepEqual(await worktreeState(root, other.path, other.branch), nothing)
  assert.deepEqual(await removeWorktree(root, other.path, other.branch, {}), { ok: true, branch: 'deleted' })
  assert.equal(git(root, 'log', '-1', '--format=%s', 'moved-on'), 'on its branch')
})

test('another worktree in its folder is told of', async () => {
  const w = worktree()
  git(w.path, 'worktree', 'add', '-q', '-b', 'nested', join(w.path, '.claude', 'worktrees', 'nested'))
  await asked(w, { changes: ['.claude/worktrees/nested/'] })
  assert.equal(git(root, 'branch', '--list', 'nested').replace(/^\W+/, ''), 'nested')
})

test('a changed file git was told not to look at is told of, an unchanged one is not', async () => {
  for (const how of ['--skip-worktree', '--assume-unchanged']) {
    const w = worktree()
    git(w.path, 'update-index', how, 'file.txt', 'kept.txt')
    assert.deepEqual(await worktreeState(root, w.path, w.branch), nothing)
    writeFileSync(join(w.path, 'file.txt'), 'two\n')
    await asked(w, { changes: ['file.txt'] })
  }
})

test('a folder in the place of such a file is told of, and does not keep the worktree for ever', async () => {
  const w = worktree()
  git(w.path, 'update-index', '--skip-worktree', 'file.txt')
  unlinkSync(join(w.path, 'file.txt'))
  assert.deepEqual(await worktreeState(root, w.path, w.branch), nothing)
  mkdirSync(join(w.path, 'file.txt'))
  writeFileSync(join(w.path, 'file.txt', 'inside.txt'), 'x')
  const { changes } = await worktreeState(root, w.path, w.branch)
  assert.ok(changes.some((file) => file.startsWith('file.txt')), String(changes))
  assert.deepEqual(await removeWorktree(root, w.path, w.branch, {}), { ok: false, reason: 'changes' })
  assert.deepEqual(await removeWorktree(root, w.path, w.branch, { discardChanges: true }), { ok: true, branch: 'deleted' })
})

test('what a sparse checkout leaves out is not a change', async () => {
  const w = worktree()
  git(w.path, 'sparse-checkout', 'set', '--no-cone', '/file.txt')
  assert.ok(!existsSync(join(w.path, 'kept.txt')))
  assert.deepEqual(await worktreeState(root, w.path, w.branch), nothing)
  assert.deepEqual(await removeWorktree(root, w.path, w.branch, {}), { ok: true, branch: 'deleted' })
})
