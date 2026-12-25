import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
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
    /** It was left alone: both scripts go on to their end once they may. */
    async goesOn() {
      assert.equal(child.exitCode ?? child.signalCode, null, 'git runs')
      writeFileSync(file('go-on'), '')
      assert.ok(await Promise.race([closed, wait(30_000).then(() => false)]), 'it ended by itself')
      assert.ok(existsSync(file('ended')) && existsSync(file('after')), 'both scripts went on to their end')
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

test('what runs beside it goes on: another git with its script, a terminal, another program', { timeout: 120_000 }, async () => {
  const other = await gitWithScripts()
  const program = spawnHidden(process.execPath, ['-e', 'setTimeout(() => {}, 90_000)'], { stdio: 'ignore' })
  const pty = createRequire(import.meta.url)('node-pty') as typeof import('node-pty')
  const terminal = process.platform === 'win32' ? pty.spawn(process.env.ComSpec || 'cmd.exe', '/d /k', { cols: 80, rows: 24 }) : pty.spawn('/bin/sh', [], { cols: 80, rows: 24 })
  let said = ''
  let terminalEnded = false
  terminal.onData((text) => (said += text))
  const terminalEnds = new Promise<void>((done) => terminal.onExit(() => {
    terminalEnded = true
    done()
  }))
  try {
    const git = await gitWithScripts()
    endWithConsole(git.child, { group: true })
    await git.allEnded()
    assert.equal(program.exitCode ?? program.signalCode, null, 'the other program runs')
    assert.ok(!terminalEnded, 'the terminal runs')
    // What it answers is not what is typed, which is shown too.
    const [line, answer] = process.platform === 'win32' ? ['echo still-%OS%', 'still-Windows_NT'] : ['echo still-$((40 + 2))', 'still-42']
    terminal.write(`${line}\r`)
    for (let i = 0; i < 100 && !said.includes(answer); i++) await wait(100)
    assert.ok(said.includes(answer), 'and answers')
    await other.goesOn()
  } finally {
    program.kill()
    if (!terminalEnded) terminal.kill()
    await terminalEnds
  }
})

test('a number that has become a program of another’s is left alone', { skip: process.platform !== 'win32' && 'for Windows', timeout: 60_000 }, async () => {
  // Started by another program, in a console of its own, as a person's terminal is.
  const script = "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true }); console.log(c.pid); setTimeout(() => {}, 60000)"
  const theirs = spawnHidden(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] })
  const pid = Number(await new Promise<string>((done) => theirs.stdout?.once('data', (text) => done(String(text)))))
  // Git ends by itself just as it is stopped, and its number goes to that program.
  const git = { pid, exitCode: null as number | null, signalCode: null, kill: () => true }
  endWithConsole(git as unknown as ChildProcess)
  git.exitCode = 0
  await wait(8000)
  // Nor as the app ends, by the way used when a console could not be joined.
  endWithConsolesSync([pid])
  try {
    assert.doesNotThrow(() => process.kill(pid, 0), 'it runs on')
  } finally {
    endWithConsolesSync([theirs.pid!])
    try {
      process.kill(pid)
    } catch {
      // Ended with the program that started it.
    }
  }
})

test('a program the script started in a console of its own ends too', { timeout: 60_000 }, async () => {
  const script = "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true }); console.log(c.pid); setTimeout(() => {}, 60000)"
  const child = spawnHidden(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'], detached: process.platform !== 'win32' })
  const pid = Number(await new Promise<string>((done) => child.stdout?.once('data', (text) => done(String(text)))))
  endWithConsole(child, { group: true })
  const runs = () => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  for (let i = 0; i < 200 && runs(); i++) await wait(100)
  assert.ok(!runs(), 'it ended')
})
