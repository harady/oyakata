// Git forgets a worktree that is gone, and none of the others whose folders it does not find: in a
// repository that was moved, those can still be repaired. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { makeWorktreeAgain, removeWorktree } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-forgotten-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const old = join(base, 'old')
execFileSync('git', ['init', '-q', '-b', 'main', old], { windowsHide: true })
writeFileSync(join(old, 'file.txt'), 'one\n')
writeFileSync(join(old, '.gitignore'), '.claude/\n')
git(old, 'add', '.')
git(old, 'commit', '-qm', 'first')
const treeIn = (root: string, name: string) => join(root, '.claude', 'worktrees', name)
const add = (root: string, name: string) => git(root, 'worktree', 'add', '-q', '-b', name, treeIn(root, name))
const listed = (root: string) => git(root, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter((l) => l.startsWith('branch ')).map((l) => l.slice('branch refs/heads/'.length)).sort()

test('with nothing else gone, one deleted by hand is forgotten and its branch deleted', async () => {
  add(old, 'plain')
  rmSync(treeIn(old, 'plain'), { recursive: true })
  assert.deepEqual(await removeWorktree(old, treeIn(old, 'plain'), 'plain', {}), { ok: true, branch: 'deleted' })
  assert.deepEqual(listed(old), ['main'])
})

test('a worktree on a drive that is not connected goes on as it was once it is back', async () => {
  // Beside the repository, as one kept on another drive.
  const away = join(base, 'drive', 'away')
  git(old, 'worktree', 'add', '-q', '-b', 'away', away)
  writeFileSync(join(away, 'file.txt'), 'not committed\n')
  renameSync(join(base, 'drive'), join(base, 'unplugged'))
  add(old, 'here')
  assert.deepEqual(await removeWorktree(old, treeIn(old, 'here'), 'here', {}), { ok: true, branch: 'deleted' })
  add(old, 'by-hand')
  rmSync(treeIn(old, 'by-hand'), { recursive: true })
  assert.deepEqual(await removeWorktree(old, treeIn(old, 'by-hand'), 'by-hand', {}), { ok: true, branch: 'deleted' })
  renameSync(join(base, 'unplugged'), join(base, 'drive'))
  assert.deepEqual(listed(old), ['away', 'main'])
  assert.equal(git(away, 'status', '--short'), 'M file.txt')
  assert.deepEqual(await removeWorktree(old, away, 'away', { discardChanges: true }), { ok: true, branch: 'deleted' })
})

test('a folder left there without git’s part of it is forgotten, when no other would be with it', async () => {
  add(old, 'part')
  rmSync(join(treeIn(old, 'part'), '.git'))
  await removeWorktree(old, treeIn(old, 'part'), 'part', { discardChanges: true })
  assert.ok(!existsSync(join(treeIn(old, 'part'), '.git')))
  rmSync(treeIn(old, 'part'), { recursive: true, force: true })
  assert.deepEqual((await removeWorktree(old, treeIn(old, 'part'), 'part', {})).ok, true)
  assert.deepEqual(listed(old), ['main'])
})

test('in a repository that was moved, worktrees are deleted and made again without the others being forgotten', async () => {
  add(old, 'kept')
  writeFileSync(join(treeIn(old, 'kept'), 'file.txt'), 'not committed\n')
  const root = join(base, 'new')
  renameSync(old, root)

  // One made since is deleted; so is one whose folder went by hand; one is made again.
  add(root, 'one')
  assert.deepEqual(await removeWorktree(root, treeIn(root, 'one'), 'one', {}), { ok: true, branch: 'deleted' })
  add(root, 'two')
  rmSync(treeIn(root, 'two'), { recursive: true })
  assert.deepEqual(await removeWorktree(root, treeIn(root, 'two'), 'two', {}), { ok: true, branch: 'deleted' })
  add(root, 'three')
  rmSync(treeIn(root, 'three'), { recursive: true })
  assert.deepEqual(await makeWorktreeAgain(root, treeIn(root, 'three'), 'three'), { ok: true })
  assert.ok(existsSync(join(treeIn(root, 'three'), 'file.txt')))
  assert.deepEqual(listed(root), ['kept', 'main', 'three'])

  git(root, 'worktree', 'repair', treeIn(root, 'kept'))
  assert.equal(git(treeIn(root, 'kept'), 'status', '--short'), 'M file.txt')
  assert.equal(readFileSync(join(treeIn(root, 'kept'), 'file.txt'), 'utf8').trim(), 'not committed')
})
