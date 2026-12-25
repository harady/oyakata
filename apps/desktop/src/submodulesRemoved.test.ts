// A worktree with submodules is taken away, whole or not at all. What they hold: submodules.test.ts.

import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { base, git, remove, root, state, worktree } from './submodulesRepo.ts'

const { checkArchivedWorktree, cleanArchivedWorktree } = await import('./main/worktrees.ts')

test('one with nothing of its own in its submodules is taken away, and the main folder keeps its own', async () => {
  for (const fetched of [true, false]) {
    const w = worktree(fetched)
    assert.deepEqual(await state(w), { changes: [], ignored: [], unmerged: false })
    assert.deepEqual(await remove(w), { ok: true, branch: 'deleted' })
    assert.ok(!existsSync(w.path))
  }
  assert.equal(git(root, 'status', '--porcelain'), '')
  assert.equal(git(join(root, 'libs', 'one', 'deep'), 'log', '-1', '--format=%s'), 'first')
})

test('edits skipped by git in submodules keep the worktree until explicitly discarded', async () => {
  const w = worktree()
  const deep = join(w.lib, 'deep')
  git(w.lib, 'update-index', '--assume-unchanged', 'file.txt')
  git(deep, 'update-index', '--skip-worktree', 'file.txt')
  assert.deepEqual((await state(w)).changes, [])
  for (const folder of [w.lib, deep]) writeFileSync(join(folder, 'file.txt'), 'edited\n')
  assert.equal(git(w.path, 'status', '--porcelain', '--ignore-submodules=none'), '')
  assert.deepEqual((await state(w)).changes.sort(), ['libs/one/deep/file.txt', 'libs/one/file.txt'])
  assert.deepEqual(await remove(w), { ok: false, reason: 'changes' })
  for (const folder of [w.lib, deep]) assert.equal(readFileSync(join(folder, 'file.txt'), 'utf8'), 'edited\n')
  assert.deepEqual(await remove(w, true), { ok: true, branch: 'deleted' })
  assert.ok(!existsSync(w.path))
})

test('files in an uninitialized submodule prevent removal and archived cleanup', async () => {
  for (const nested of [false, true]) {
    const w = worktree(nested)
    if (nested) git(w.lib, 'submodule', '--quiet', 'deinit', 'deep')
    const path = nested ? 'libs/one/deep/' : 'libs/one/'
    const file = join(w.path, path, 'notes.txt')
    const head = git(w.path, 'rev-parse', 'HEAD')
    const before = await checkArchivedWorktree(w)
    assert.ok('head' in before && before.head === head)
    writeFileSync(file, 'keep this\n')
    assert.deepEqual((await state(w)).changes, [path])
    assert.deepEqual(await checkArchivedWorktree(w), { reason: 'changes' })
    const cleaned = await cleanArchivedWorktree({ ...w, savedPath: w.path }, head, async () => true)
    assert.equal(cleaned.removed, false)
    assert.deepEqual(await remove(w), { ok: false, reason: 'changes' })
    assert.equal(readFileSync(file, 'utf8'), 'keep this\n')
    assert.equal((await remove(w, true)).ok, true)
    assert.ok(!existsSync(w.path))
  }
})

test('one git keeps as locked stays, whole, after each try', async () => {
  const w = worktree()
  git(root, 'worktree', 'lock', w.path)
  const kept = await remove(w)
  assert.equal(kept.ok === false && kept.reason, 'error')
  assert.equal(git(w.lib, 'status', '--porcelain'), '')
  git(root, 'worktree', 'unlock', w.path)
  assert.equal((await remove(w)).ok, true)
})

test('one whose folder went, but that git could not forget at once, is forgotten on a later try', { skip: process.platform !== 'win32' && 'only Windows keeps a file that is open' }, async () => {
  const w = worktree()
  const held = join(git(w.path, 'rev-parse', '--absolute-git-dir'), 'commondir')
  const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$f = [IO.File]::Open($env:HELD, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); Start-Sleep 60"],
    { env: { ...process.env, HELD: held }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const ended = once(holder, 'exit')
  try {
    await once(holder.stdout, 'data')
    const removing = remove(w)
    for (const end = Date.now() + 30_000; existsSync(w.path) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20))
    // Held until git has given up on its first try: it tries for a moment itself.
    await new Promise((r) => setTimeout(r, 700))
    assert.ok(!existsSync(w.path) && existsSync(held))
    holder.kill()
    assert.deepEqual(await removing, { ok: true, branch: 'deleted' })
    assert.ok(!existsSync(held))
  } finally {
    holder.kill()
    await ended
  }
})

test('a link in a submodule goes, not what it leads to', async () => {
  const elsewhere = join(base, 'elsewhere')
  mkdirSync(elsewhere)
  writeFileSync(join(elsewhere, 'keep.txt'), 'keep\n')
  const w = worktree()
  symlinkSync(elsewhere, join(w.lib, 'packages.local'), 'junction')
  assert.equal((await remove(w)).ok, true)
  assert.ok(!existsSync(w.path))
  assert.equal(readFileSync(join(elsewhere, 'keep.txt'), 'utf8'), 'keep\n')
})

test('cleaning up archived ones takes one with submodules, but not what only they have', async () => {
  const w = worktree()
  const head = git(w.path, 'rev-parse', 'HEAD')
  const clean = (also = async () => {}) => cleanArchivedWorktree({ ...w, savedPath: w.path }, head, async () => true, async () => (await also(), []))
  writeFileSync(join(w.lib, 'run.local'), 'x')
  assert.deepEqual(await checkArchivedWorktree(w), { reason: 'changes' })
  await rm(join(w.lib, 'run.local'))
  // Written while GitHub is asked about its branch.
  assert.equal((await clean(async () => writeFileSync(join(w.lib, 'late.txt'), 'x'))).removed, false)
  await rm(join(w.lib, 'late.txt'))
  git(w.lib, 'branch', 'mine')
  git(w.lib, 'commit', '-q', '--allow-empty', '-m', 'only here')
  git(w.lib, 'branch', '-f', 'mine')
  git(w.lib, 'switch', '-q', '--detach', 'HEAD~1')
  assert.deepEqual(await checkArchivedWorktree(w), { reason: 'unpushed' })
  git(w.lib, 'branch', '-qD', 'mine')
  assert.deepEqual(await clean(), { removed: true, branchDeleted: false })
  assert.ok(!existsSync(w.path))
})
