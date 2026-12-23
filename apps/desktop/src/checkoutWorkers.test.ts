// A worktree is checked out on every core, unless the user chose a number of workers for themselves. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { checkoutWorkersFlags } = await import('./main/worktrees.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-workers-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const repository = (name: string): string => {
  const path = join(base, name)
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'file.txt'), 'one\n')
  git(path, 'add', '.')
  git(path, 'commit', '-qm', 'first')
  return path
}

test('every core checks files out, unless the repository already says how many workers', async () => {
  const plain = repository('plain')
  assert.deepEqual(await checkoutWorkersFlags(plain), ['-c', 'checkout.workers=0'])
  const own = repository('own')
  git(own, 'config', 'checkout.workers', '2')
  assert.deepEqual(await checkoutWorkersFlags(own), [])
  // The user's own configuration is left as it was: nothing was written.
  assert.throws(() => git(plain, 'config', '--local', '--get', 'checkout.workers'))
})
