// On Windows another program (one that syncs, indexes or scans files) can hold a file for a moment
// while git deletes a worktree: git then takes it off its list and leaves the rest of it there.
// With real git and a real program holding a file, in temporary folders.

import { strict as assert } from 'node:assert'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const windows = { skip: process.platform === 'win32' ? false : 'only Windows keeps a file that is held' }
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-held-')))
/** The programs holding files: one left by a test that failed keeps the whole run from ending. */
const holders: ChildProcess[] = []
after(async () => {
  for (const holder of holders) if (holder.exitCode === null && holder.kill()) await once(holder, 'exit')
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })

/** A repository and a clean worktree of it, with a file in `src` that another program holds. */
async function heldWorktree(name: string) {
  const root = join(base, name)
  const path = join(base, `${name}-tree`)
  mkdirSync(join(root, 'src'), { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  for (const name of ['server.js', 'loader.js']) writeFileSync(join(root, 'src', name), 'one\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'first')
  git(root, 'worktree', 'add', '-q', '-b', 'work', path)
  const file = join(path, 'src', 'server.js')
  // Read shared with readers only, as such programs do; let go of when its input ends.
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','Read','Read'); 'held'; [Console]::In.ReadToEnd() | Out-Null; $f.Close()`], { windowsHide: true })
  holders.push(holder)
  await once(holder.stdout, 'data')
  return { root, path, file, letGo: async () => { holder.stdin.end(); await once(holder, 'exit') } }
}
const { removeWorktree } = await import('./main/worktrees.ts')
/** Git has let the worktree go, with what is held still there. */
const released = async (root: string) => {
  let unread: unknown
  for (let i = 0; i < 100; i++) {
    try {
      if (!git(root, 'worktree', 'list').includes('-tree')) return
      unread = undefined
    } catch (error) {
      // The list cannot be read while git is deleting the record of the worktree: not yet, so ask again.
      unread = error
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  if (unread) throw unread
}

test('a clean worktree with a file held for a moment goes once it is let go, with nothing asked', windows, async () => {
  const { root, path, letGo } = await heldWorktree('moment')
  const removing = removeWorktree(root, path, 'work', {})
  await released(root)
  assert.ok(existsSync(path), 'what is held is still there')
  await letGo()
  assert.deepEqual(await removing, { ok: true, branch: 'deleted' })
  assert.equal(existsSync(path), false)
})

test('a file that comes meanwhile is kept, and asked about', windows, async () => {
  const { root, path, letGo } = await heldWorktree('arrives')
  const removing = removeWorktree(root, path, 'work', {})
  await released(root)
  writeFileSync(join(path, 'src', 'notes.txt'), 'new')
  await letGo()
  assert.deepEqual(await removing, { ok: false, reason: 'changes' })
  assert.equal(readFileSync(join(path, 'src', 'notes.txt'), 'utf8'), 'new')
})

test('another version put in its place with its old time, as a program that syncs does, is kept too', windows, async () => {
  const { root, path, letGo } = await heldWorktree('synced')
  const file = join(path, 'src', 'loader.js')
  const { atime, mtime } = statSync(file)
  const removing = removeWorktree(root, path, 'work', {})
  await released(root)
  const other = join(base, 'from-elsewhere.js')
  writeFileSync(other, 'two\n')
  utimesSync(other, atime, mtime)
  renameSync(other, file)
  await letGo()
  assert.deepEqual(await removing, { ok: false, reason: 'changes' })
  assert.equal(readFileSync(file, 'utf8'), 'two\n')
})

test('one held for good says its files are in use, not that it has changes', windows, async () => {
  const { root, path, file, letGo } = await heldWorktree('stays')
  try {
    const removed = await removeWorktree(root, path, 'work', {})
    assert.equal(removed.ok, false)
    assert.equal(!removed.ok && removed.reason, 'error')
    assert.match((!removed.ok && removed.reason === 'error' && removed.error) || '', /in use/)
    assert.ok(existsSync(file))
  } finally {
    await letGo()
  }
})
