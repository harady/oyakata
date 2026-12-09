import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { constants, getPriority, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { coresForSessions, keepToCores, startBelowNormal } from './shared/sessionPriority.ts'

const BELOW_NORMAL = constants.priority.PRIORITY_BELOW_NORMAL
const NORMAL = constants.priority.PRIORITY_NORMAL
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
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore', windowsHide: true })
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
})
