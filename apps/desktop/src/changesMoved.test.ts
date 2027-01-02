// A list read while the index was written says so, and one read of a folder at rest does not.

import { strict as assert } from 'node:assert'
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({})
const { branchChanges, setSessionFolders } = await import('./main/changes.ts')

const root = mkdtempSync(join(tmpdir(), 'oyakata-moved-'))
after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
const git = (...args: string[]) => {
  const done = spawnSyncHidden('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
}
git('init', '-q', '-b', 'main')
writeFileSync(join(root, 'a.txt'), 'start\n')
git('add', '.')
git('commit', '-q', '-m', 'Start')
writeFileSync(join(root, 'a.txt'), 'changed\n')
setSessionFolders([root])

test('a folder at rest is not marked, and reading it does not write its index', async () => {
  for (let i = 0; i < 2; i++) assert.equal((await branchChanges(root)).moved, undefined)
})

test('the whole read while the index is written is marked; a side of it is not', async () => {
  let at = Date.now()
  const write = setInterval(() => { at += 2000; utimesSync(join(root, '.git', 'index'), at / 1000, at / 1000) }, 1)
  try {
    assert.equal((await branchChanges(root)).moved, true)
    assert.equal((await branchChanges(root, 'staged')).moved, undefined)
  } finally {
    clearInterval(write)
  }
})
