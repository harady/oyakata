import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, constants, getPriority, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { changeTrees, coresForSessions, everyCore, keepToCores, startBelowNormal, under } from './shared/sessionPriority.ts'

const BELOW_NORMAL = constants.priority.PRIORITY_BELOW_NORMAL
const NORMAL = constants.priority.PRIORITY_NORMAL
/** Stays until whoever started it is gone (its input ends), however long a slow machine takes to look at it. */
const STAY = "process.stdin.on('end', () => process.exit()).resume()"
const module = resolve(dirname(fileURLToPath(import.meta.url)), 'shared/sessionPriority.ts')

test('sessions use the first three quarters of the processors, leaving at least one', () => {
  assert.equal(coresForSessions(1), null)
  assert.equal(coresForSessions(2), 0b1)
  assert.equal(coresForSessions(3), 0b11)
  assert.equal(coresForSessions(4), 0b111)
  assert.equal(coresForSessions(16), 0xfff)
  assert.equal(coresForSessions(64), 2 ** 48 - 1)
  // In more than one group, a mask names only some of them.
  assert.equal(coresForSessions(65), null)
})

test('on Windows a program is started below normal, so is what it starts, and the starter is put back', { skip: process.platform !== 'win32' }, () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-priority-'))
  try {
    const child = join(folder, 'child.mjs')
    writeFileSync(
      child,
      `import { getPriority } from 'node:os'
import { spawnSync } from 'node:child_process'
const grandchild = spawnSync(process.execPath, ['-e', "console.log(require('node:os').getPriority())"], { encoding: 'utf8', windowsHide: true })
console.log(JSON.stringify({ child: getPriority(), grandchild: Number(grandchild.stdout.trim()) }))
`,
    )
    // The test runner may already be below normal: this disposable process starts at normal.
    const starter = join(folder, 'starter.mjs')
    writeFileSync(
      starter,
      `import { constants, getPriority, setPriority } from 'node:os'
import { spawnSync } from 'node:child_process'
import { startBelowNormal } from ${JSON.stringify(pathToFileURL(module).href)}
setPriority(constants.priority.PRIORITY_NORMAL)
const run = startBelowNormal(() => spawnSync(process.execPath, [${JSON.stringify(child)}], { encoding: 'utf8', windowsHide: true }))
console.log(JSON.stringify({ ...JSON.parse(run.stdout), starter: getPriority() }))
`,
    )
    const seen = JSON.parse(execFileSync(process.execPath, ['--no-warnings', starter], { encoding: 'utf8', windowsHide: true }).trim())
    assert.deepEqual(seen, { child: BELOW_NORMAL, grandchild: BELOW_NORMAL, starter: NORMAL })
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('a starter already below normal is left as it is', { skip: process.platform !== 'win32' }, () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-priority-'))
  try {
    const starter = join(folder, 'starter.mjs')
    writeFileSync(
      starter,
      `import { constants, getPriority, setPriority } from 'node:os'
import { startBelowNormal } from ${JSON.stringify(pathToFileURL(module).href)}
setPriority(constants.priority.PRIORITY_LOW)
let during
startBelowNormal(() => ({ pid: (during = getPriority(), 1) }))
console.log(JSON.stringify({ during, after: getPriority() }))
`,
    )
    const seen = JSON.parse(execFileSync(process.execPath, ['--no-warnings', starter], { encoding: 'utf8', windowsHide: true }).trim())
    assert.deepEqual(seen, { during: constants.priority.PRIORITY_LOW, after: constants.priority.PRIORITY_LOW })
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('elsewhere the program it started is lowered at once', { skip: process.platform === 'win32' }, async () => {
  const child = startBelowNormal(() => spawn('sleep', ['5'], { stdio: 'ignore' }))
  try {
    // At least below normal: the test runner may already be lower.
    assert.ok(getPriority(child.pid!) >= BELOW_NORMAL)
  } finally {
    child.kill()
  }
})

test('a process is kept to the processors named (Windows)', { skip: process.platform !== 'win32' }, async () => {
  const child = spawn(process.execPath, ['-e', STAY], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
  try {
    await new Promise((done) => child.once('spawn', done))
    assert.equal(await keepToCores([child.pid!], 0b1), true)
    const affinity = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[long](Get-Process -Id ${child.pid}).ProcessorAffinity`], { encoding: 'utf8', windowsHide: true })
    assert.equal(Number(affinity.trim()), 1)
  } finally {
    child.kill()
  }
})

test('with no processes to keep, nothing is started', async () => {
  assert.equal(await keepToCores([], 0b1), true)
  assert.equal(await keepToCores([0, -3, 1.5], 0b1), true)
  assert.equal(await changeTrees(0, { mask: 0b1, belowNormal: true }), true)
})

test('every processor, as the signed mask PowerShell takes', () => {
  assert.equal(everyCore(1), null)
  assert.equal(everyCore(2), 0b11n)
  assert.equal(everyCore(16), 0xffffn)
  assert.equal(everyCore(63), 2n ** 63n - 1n)
  assert.equal(everyCore(64), -1n)
  assert.equal(everyCore(65), null)
})

test('the processes under one are found from what ps lists, each once', () => {
  const listing = ['  1     0', ' 10     1', ' 11    10', ' 12    10', ' 13    11', ' 20     1', ' 30    13', ''].join('\n')
  assert.deepEqual(under(10, listing), [11, 12, 13, 30])
  assert.deepEqual(under(20, listing), [])
  assert.deepEqual(under(99, listing), [])
})

test('the session host and all under it change at once: processors for all, priority below it (Windows)', { skip: process.platform !== 'win32' }, async () => {
  // A parent that starts a child, and says its ID once it is up, and how it ended if it does.
  const parent = spawn(process.execPath, ['-e', `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(`console.log(1); ${STAY}`)}], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); c.stdout.once('data', () => console.log(c.pid)); c.on('exit', (code, signal) => console.log('ended: ' + (signal ?? code))); ${STAY}`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  // PowerShell itself sometimes fails to start on a busy machine, with no output at all: ask again before giving up.
  const read = (pid: number, what: string): string => {
    for (let tries = 1; ; tries++) {
      try {
        const answer = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).${what}`], { encoding: 'utf8', windowsHide: true }).trim()
        if (answer !== '') return answer
        if (tries >= 3) throw new Error(`The process query gave no ${what}`)
      } catch (err) {
        if (tries >= 3) throw err
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
    }
  }
  // Asked again if PowerShell failed to start on a busy machine: the change can be repeated.
  const change = async (what: Parameters<typeof changeTrees>[1]): Promise<boolean> => {
    for (let tries = 1; ; tries++) {
      if (await changeTrees(parent.pid!, what)) return true
      if (tries >= 3) return false
    }
  }
  let childPid = 0
  let said = ''
  parent.stdout!.on('data', (d) => (said += String(d)))
  try {
    childPid = Number(await new Promise<string>((done) => parent.stdout!.once('data', (d) => done(String(d)))))
    assert.ok(childPid > 0)
    // As the test runs (below normal itself, when run in turn with the others).
    const parentPriority = read(parent.pid!, 'PriorityClass')
    assert.equal(await change({ mask: 0b1, belowNormal: true }), true)
    assert.equal(Number(read(parent.pid!, 'ProcessorAffinity.ToInt64()')), 1)
    assert.equal(Number(read(childPid, 'ProcessorAffinity.ToInt64()')), 1, 'what it started keeps to them too')
    assert.equal(read(childPid, 'PriorityClass'), 'BelowNormal')
    assert.equal(read(parent.pid!, 'PriorityClass'), parentPriority, 'the host itself keeps its priority')
    const every = everyCore(availableParallelism())
    assert.equal(await change({ mask: every ?? undefined, belowNormal: false }), true)
    if (every !== null) assert.equal(BigInt(read(childPid, 'ProcessorAffinity.ToInt64()')), every, 'and is put back on every processor')
    assert.equal(read(childPid, 'PriorityClass'), 'Normal')
  } catch (err) {
    // The readings above hold this process up: what the parent said meanwhile comes now.
    await new Promise((done) => setTimeout(done, 500))
    if (said.includes('ended')) throw new Error(`The child did not stay to be read (${said.trim().split('\n').at(-1)})`, { cause: err })
    throw err
  } finally {
    parent.kill()
    try {
      if (childPid) process.kill(childPid)
    } catch {
      // Ended already: what is thrown above says so.
    }
  }
})

