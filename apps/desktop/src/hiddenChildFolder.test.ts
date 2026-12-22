import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { execFileHidden, spawnHidden, spawnSyncHidden } from './shared/hiddenChild.ts'

// A folder of another machine (wsl://…, ssh://…) is no folder here: nothing starts in it from here.
test('a program is never started here in a folder of another machine', () => {
  for (const cwd of ['wsl://Ubuntu/home/me/app', 'ssh://box/home/me', ' SSH://pc/C:/Users/me']) {
    assert.throws(() => spawnHidden(process.execPath, ['-e', ''], { cwd }), /another machine/, cwd)
    assert.throws(() => spawnSyncHidden(process.execPath, ['-e', ''], { cwd }), /another machine/, cwd)
    assert.throws(() => execFileHidden(process.execPath, ['-e', ''], { cwd }, () => {}), /another machine/, cwd)
  }
  // This computer's folders, a drive letter among them, start as before.
  const ran = spawnSyncHidden(process.execPath, ['-e', 'process.stdout.write("ok")'], { cwd: tmpdir(), encoding: 'utf8' })
  assert.equal(ran.stdout, 'ok')
})
