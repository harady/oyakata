import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { endWithConsole, endWithConsolesSync } from './main/consoleEnd.ts'
import { spawnHidden } from './shared/hiddenChild.ts'

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Git running a shell line as it runs a hook, in which a second script waits until it may go on. */
async function gitWithScripts() {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-console-end-'))
  const file = (name: string) => join(folder, name).replaceAll('\\', '/')
  writeFileSync(file('inner.sh'), `echo started > "${file('started')}"\nwhile [ ! -f "${file('go-on')}" ]; do sleep 1; done\necho ended > "${file('ended')}"\n`)
  const child = spawnHidden('git', ['-c', `alias.scripts=!sh "${file('inner.sh')}"; echo after > "${file('after')}"`, 'scripts'], {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  })
  child.stdout?.resume()
  child.stderr?.resume()
  const closed = new Promise<true>((done) => child.once('close', () => done(true)))
  for (let i = 0; i < 300 && !existsSync(file('started')); i++) await wait(100)
  assert.ok(existsSync(file('started')), 'the script started')
  return {
    child,
    /** Its output closed, and nothing of it goes on once it may. */
    async allEnded() {
      const inTime = await Promise.race([closed, wait(30_000).then(() => false)])
      writeFileSync(file('go-on'), '')
      await wait(2500)
      assert.ok(inTime, 'its output closed')
      assert.ok(!existsSync(file('ended')), 'the second script did not go on')
      assert.ok(!existsSync(file('after')), 'nor the first')
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}

test('ending git ends the script its hook runs, and what that runs', { timeout: 120_000 }, async () => {
  const git = await gitWithScripts()
  endWithConsole(git.child, { group: true })
  await git.allEnded()
})

test('as the app ends too, several at once', { skip: process.platform !== 'win32' && 'for Windows', timeout: 120_000 }, async () => {
  const gits = [await gitWithScripts(), await gitWithScripts()]
  endWithConsolesSync(gits.map((git) => git.child.pid!))
  for (const git of gits) await git.allEnded()
})
