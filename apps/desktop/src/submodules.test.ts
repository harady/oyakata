// What the submodules of a worktree hold, and that a worktree with some is taken away without losing it. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { inTrustedFolders, loadAsBuilt } from './mainImports.ts'

inTrustedFolders()
loadAsBuilt()
const { checkArchivedWorktree, cleanArchivedWorktree, removeWorktree, worktreeState } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-submodules-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'protocol.file.allow=always', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const repository = (name: string): string => {
  const path = join(base, name)
  mkdirSync(path)
  git(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'file.txt'), 'one\n')
  writeFileSync(join(path, '.gitignore'), '*.local\n')
  git(path, 'add', '.')
  git(path, 'commit', '-qm', 'first')
  return path
}
// A library with one of its own in it, in an app that has a remote.
const inner = repository('inner')
const library = repository('library')
git(library, 'submodule', '--quiet', 'add', inner, 'deep')
git(library, 'commit', '-qm', 'with inner')
const root = repository('app')
git(root, 'submodule', '--quiet', 'add', library, 'libs/one')
git(root, 'submodule', '--quiet', 'update', '--init', '--recursive')
git(root, 'commit', '-qm', 'with a library')
git(base, 'clone', '-q', '--bare', root, 'app.git')
git(root, 'remote', 'add', 'origin', join(base, 'app.git'))
git(root, 'fetch', '-q')

let made = 0
const worktree = (fetched = true) => {
  const branch = `w${++made}`
  const path = join(base, branch)
  git(root, 'worktree', 'add', '-q', '-b', branch, path)
  if (fetched) git(path, 'submodule', '--quiet', 'update', '--init', '--recursive')
  return { root, path, branch, lib: join(path, 'libs', 'one') }
}
const state = (w: ReturnType<typeof worktree>) => worktreeState(w.root, w.path, w.branch)
const remove = (w: ReturnType<typeof worktree>, discardChanges = false) => removeWorktree(w.root, w.path, w.branch, { discardChanges })
/** It is told of, and not taken away unless it is let go. */
const kept = async (w: ReturnType<typeof worktree>) => {
  assert.deepEqual(await remove(w), { ok: false, reason: 'changes' })
  assert.ok(existsSync(join(w.path, '.git')))
}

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
