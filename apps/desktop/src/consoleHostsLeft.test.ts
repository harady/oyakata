// On Windows every pseudoconsole has a console host process. The terminal library does not close
// one whose program ended by itself (patched: see patches/), so each usage reading or sign-in check
// would leave a console host behind for as long as the app runs.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { runHidden } from './main/hiddenRun.ts'

const require = createRequire(import.meta.url)

/**
 * The console hosts that are children of this process. The query is asked again, a second later,
 * when it fails: on a busy computer PowerShell's process query sometimes fails with no output,
 * which says nothing of the console hosts.
 */
function consoleHosts(): number {
  const filter = `ParentProcessId=${process.pid} AND (Name='conhost.exe' OR Name='OpenConsole.exe')`
  for (let tries = 1; ; tries++) {
    try {
      const answer = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `@(Get-CimInstance Win32_Process -Filter "${filter}").Count`], { windowsHide: true, encoding: 'utf8' }).trim()
      // An empty answer is no count (Number('') would read it as 0).
      if (/^\d+$/.test(answer)) return Number(answer)
      if (tries >= 3) throw new Error(`The process query gave no count`)
    } catch (err) {
      if (tries >= 3) throw err
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
  }
}

/** Waits for the count to come back to what it was: the library lets go a moment after the output. */
async function settled(before: number): Promise<number> {
  const until = Date.now() + 20_000
  let now = consoleHosts()
  while (now > before && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500))
    now = consoleHosts()
  }
  return now
}

test('a command run out of sight leaves no console host behind', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const before = consoleHosts()
  for (let i = 0; i < 3; i++) {
    const run = runHidden('ver')
    let out = ''
    run.onData((d) => (out += d.toString()))
    assert.equal(await new Promise((done) => run.onExit(done)), 0)
    assert.match(out, /Windows/)
  }
  assert.equal(await settled(before), before)
})

test('a program that ends by itself leaves no console host behind', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const pty = require('node-pty') as typeof import('node-pty')
  const before = consoleHosts()
  for (let i = 0; i < 3; i++) {
    const term = pty.spawn(process.env.ComSpec || 'cmd.exe', '/d /c ver', { cols: 80, rows: 24 })
    term.onData(() => {})
    await new Promise<void>((done) => term.onExit(() => done()))
    // What a caller may still do with it once it has ended does not throw.
    term.write('late')
    term.kill()
  }
  assert.equal(await settled(before), before)
})
