// A repository with a submodule that has one of its own, and worktrees of it: for submodules.test.ts and
// submodulesRemoved.test.ts. With real git, in a temporary folder that goes when the tests end.

import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { removeWorktree, worktreeState } = await import('./main/worktrees.ts')
const { spawnSyncHidden } = await import('./shared/hiddenChild.ts')

export const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-submodules-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
export const git = (cwd: string, ...args: string[]): string => {
  const ran = spawnSyncHidden('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'protocol.file.allow=always', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  assert.equal(ran.status, 0, `git ${args.join(' ')}: ${ran.error ?? ran.stderr}`)
  return String(ran.stdout).trim()
}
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
export const root = repository('app')
git(root, 'submodule', '--quiet', 'add', library, 'libs/one')
git(root, 'submodule', '--quiet', 'update', '--init', '--recursive')
git(root, 'commit', '-qm', 'with a library')
git(base, 'clone', '-q', '--bare', root, 'app.git')
git(root, 'remote', 'add', 'origin', join(base, 'app.git'))
git(root, 'fetch', '-q')

let made = 0
export const worktree = (fetched = true) => {
  const branch = `w${++made}`
  const path = join(base, branch)
  git(root, 'worktree', 'add', '-q', '-b', branch, path)
  if (fetched) git(path, 'submodule', '--quiet', 'update', '--init', '--recursive')
  return { root, path, branch, lib: join(path, 'libs', 'one') }
}
export const state = (w: ReturnType<typeof worktree>) => worktreeState(w.root, w.path, w.branch)
export const remove = (w: ReturnType<typeof worktree>, discardChanges = false) => removeWorktree(w.root, w.path, w.branch, { discardChanges })
/** It is told of, and not taken away unless it is let go. */
export const kept = async (w: ReturnType<typeof worktree>) => {
  assert.deepEqual(await remove(w), { ok: false, reason: 'changes' })
  assert.ok(existsSync(join(w.path, '.git')))
}
