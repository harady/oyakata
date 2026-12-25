// What the submodules of a worktree hold is told, and kept from going with it. The rest of taking one away: submodulesRemoved.test.ts.

import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { base, git, kept, remove, root, state, worktree } from './submodulesRepo.ts'

test('files changed, new or ignored in a submodule are named, however deep and whatever its settings say', async () => {
  const w = worktree()
  git(w.path, 'config', 'submodule.libs/one.ignore', 'all')
  git(w.lib, 'config', 'status.showUntrackedFiles', 'no')
  writeFileSync(join(w.lib, 'new.txt'), 'x')
  writeFileSync(join(w.lib, 'deep', 'file.txt'), 'two\n')
  writeFileSync(join(w.lib, 'run.local'), 'x')
  const found = await state(w)
  assert.deepEqual([...found.changes].sort(), ['libs/one/deep/file.txt', 'libs/one/new.txt'])
  assert.deepEqual(found.ignored, ['libs/one/run.local'])
  await kept(w)
  assert.equal((await remove(w, true)).ok, true)
  assert.ok(!existsSync(w.path))
  git(root, 'config', '--unset', 'submodule.libs/one.ignore')
})

test('a commit only in a submodule is told of, though git sees nothing changed; once pushed it is not', async () => {
  const w = worktree()
  const deep = join(w.lib, 'deep')
  writeFileSync(join(deep, 'file.txt'), 'two\n')
  git(deep, 'commit', '-qam', 'only here')
  git(w.lib, 'commit', '-qam', 'inner moved')
  git(w.path, 'commit', '-qam', 'library moved')
  assert.equal(git(w.path, 'status', '--porcelain', '--ignore-submodules=none'), '')
  assert.deepEqual((await state(w)).submodules, ['libs/one', 'libs/one/deep'])
  await kept(w)
  git(deep, 'push', '-q', 'origin', 'HEAD:refs/heads/kept')
  assert.deepEqual((await state(w)).submodules, ['libs/one'])
  git(w.lib, 'push', '-q', 'origin', 'HEAD:refs/heads/kept')
  assert.equal((await state(w)).submodules, undefined)
  assert.equal((await remove(w)).ok, true)
  assert.ok(!existsSync(w.path))
})

test('so are a stash, and a branch that is not checked out', async () => {
  const stashed = worktree()
  writeFileSync(join(stashed.lib, 'file.txt'), 'two\n')
  git(stashed.lib, 'stash', '-q')
  assert.deepEqual(await state(stashed), { changes: [], ignored: [], unmerged: false, submodules: ['libs/one'] })
  await kept(stashed)
  const branched = worktree()
  git(branched.lib, 'switch', '-qc', 'mine')
  git(branched.lib, 'commit', '-q', '--allow-empty', '-m', 'only here')
  git(branched.lib, 'switch', '-q', '--detach', 'HEAD~1')
  assert.deepEqual((await state(branched)).submodules, ['libs/one'])
  await kept(branched)
})

test('and what a submodule no longer checked out still holds', async () => {
  const w = worktree()
  git(w.lib, 'commit', '-q', '--allow-empty', '-m', 'only here')
  git(w.lib, 'branch', 'mine')
  git(w.path, 'submodule', '--quiet', 'deinit', '-f', 'libs/one')
  assert.deepEqual((await state(w)).submodules, ['libs/one'])
  await kept(w)
})

test('a submodule that cannot be read is not taken for one with nothing in it', async () => {
  const w = worktree()
  // Git hides it on Windows, where a hidden file is not written over.
  await rm(join(w.lib, '.git'))
  writeFileSync(join(w.lib, '.git'), 'gitdir: nowhere\n')
  assert.equal((await state(w)).unread, true)
  assert.equal((await remove(w)).ok, false)
  assert.ok(existsSync(join(w.lib, 'file.txt')))
})

test('a worktree asked for in a submodule is refused for what it is', async () => {
  const { createWorktree } = await import('./main/worktrees.ts')
  const w = worktree()
  assert.deepEqual(await createWorktree(w.lib), { ok: false, error: 'A submodule gets no worktree of its own. Start in the repository it is part of.' })
  const plain = join(base, 'plain')
  mkdirSync(plain)
  assert.deepEqual(await createWorktree(plain), { ok: false, error: 'The folder is not in a git repository.' })
})
