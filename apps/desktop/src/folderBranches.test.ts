// The branch an ordinary folder has checked out, for its pull request (src/main/folderBranches.ts),
// read from real repositories in a temporary folder.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ electron: 'export const app = {}' })
const { folderBranches, folderRepositories } = await import('./main/folderBranches.ts')
const { sameFolder } = await import('./main/worktrees.ts')

const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-folder-branches-')))
after(() => rmSync(work, { recursive: true, force: true }))
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
const repo = join(work, 'app')
mkdirSync(join(repo, 'src'), { recursive: true })
git(repo, 'init', '-q', '-b', 'main')
git(repo, 'commit', '-q', '--allow-empty', '-m', 'first')
const branchAt = async (folder: string) => (await folderBranches([folder]))[folder]?.branch

test('a folder says the branch it has now, each time it is asked', async () => {
  assert.equal(await branchAt(repo), undefined, 'the default branch has none')
  git(repo, 'switch', '-q', '-c', 'feature/a')
  assert.equal(await branchAt(repo), 'feature/a')
  assert.equal(await branchAt(join(repo, 'src')), 'feature/a')
  assert.ok(sameFolder((await folderBranches([join(repo, 'src')]))[join(repo, 'src')]!.root, repo), 'one repository, however deep the folder')
  git(repo, 'switch', '-q', '-c', 'fix/b')
  assert.equal(await branchAt(repo), 'fix/b')
  git(repo, 'switch', '-q', '--detach')
  assert.equal(await branchAt(repo), undefined)
  git(repo, 'switch', '-q', 'fix/b')
})

test('a worktree nobody noted says its own branch, and the main folder as its repository', async () => {
  const tree = join(work, 'tree')
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/tree', tree)
  const found = (await folderBranches([tree]))[tree]!
  assert.equal(found.branch, 'feature/tree')
  assert.ok(sameFolder(found.root, repo), found.root)
})

test('the default branch is the one the remote names', async () => {
  const other = join(work, 'other')
  mkdirSync(other)
  git(other, 'init', '-q', '-b', 'develop')
  git(other, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(other, 'update-ref', 'refs/remotes/origin/develop', 'HEAD')
  git(other, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop')
  assert.equal(await branchAt(other), undefined)
  git(other, 'switch', '-q', '-c', 'main')
  assert.equal(await branchAt(other), 'main')
})

test('the repository of a folder is said on its default branch too', async () => {
  git(repo, 'switch', '-q', 'main')
  assert.equal(await branchAt(repo), undefined)
  const deep = join(repo, 'src')
  const found = await folderRepositories([repo, deep])
  assert.ok(sameFolder(found[repo]!, repo) && sameFolder(found[deep]!, repo), JSON.stringify(found))
})

test('a folder made a repository since is found when asked anew', async () => {
  const late = join(work, 'late')
  mkdirSync(late)
  assert.deepEqual(await folderRepositories([late]), {})
  git(late, 'init', '-q', '-b', 'main')
  assert.deepEqual(await folderRepositories([late]), {}, 'kept for a while')
  assert.ok(sameFolder((await folderRepositories([late], true))[late]!, late))
  assert.ok(sameFolder((await folderRepositories([late]))[late]!, late), 'and kept from then on')
})

test('no folder is left out, however many there are', async () => {
  const many = Array.from({ length: 230 }, (_, i) => join(work, 'gone', String(i)))
  assert.deepEqual(Object.keys(await folderRepositories([...many, repo])), [repo])
})

test('what is no folder of a repository on this computer is left out', async () => {
  const plain = join(work, 'plain')
  mkdirSync(plain)
  assert.deepEqual(await folderBranches([plain, join(work, 'gone'), '//server/share/app', 'app', 3, null]), {})
  assert.deepEqual(await folderBranches('x'), {})
  assert.deepEqual(await folderRepositories([plain, join(work, 'gone'), 'app', null]), {})
})
