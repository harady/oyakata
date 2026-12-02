// The gate heavy runs wait at (e2e/turn.mjs, scripts/in-turn.mjs), with several processes at
// once, in a temporary folder of their own so that real runs on this computer are not counted.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const gate = resolve(dirname(fileURLToPath(import.meta.url)), '../../../scripts/in-turn.mjs')

/** Runs the command through the gate; what it printed, once it has ended well. */
function through(folder: string, command: string[], extra: Record<string, string> = {}, entry = gate): Promise<string> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    TEMP: folder,
    TMP: folder,
    TMPDIR: folder,
    // Next to no memory wanted and the processors not looked at: only the places count here.
    OYAKATA_E2E_MIN_FREE_GB: '0.001',
    OYAKATA_CPU_MAX: '1000',
    OYAKATA_TURN_LOOK_MS: '50',
    ...extra,
  }
  // This test itself may run within a turn.
  delete env.OYAKATA_E2E_TURN_HELD
  delete env.OYAKATA_E2E_TURN
  return new Promise((done, fail) => {
    const run = spawn(process.execPath, [entry, 'test', ...command], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    run.stdout.on('data', (d) => (out += d))
    run.stderr.on('data', (d) => (out += d))
    run.on('error', fail)
    run.on('exit', (code) => (code === 0 ? done(out) : fail(new Error(`exit ${code}: ${out}`))))
  })
}

test('a heavy command started by a normal-priority gate inherits BelowNormal on Windows', { skip: process.platform !== 'win32' }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
  try {
    const entry = join(folder, 'normal-gate.mjs')
    const work = join(folder, 'priority.mjs')
    // The test runner may already be below normal. Reset only this disposable process to normal.
    writeFileSync(entry, `import { constants, getPriority, setPriority } from 'node:os'
const { PRIORITY_NORMAL } = constants.priority
setPriority(PRIORITY_NORMAL)
if (getPriority() !== PRIORITY_NORMAL) throw new Error('expected a normal-priority gate')
await import(${JSON.stringify(pathToFileURL(gate).href)})
`)
    writeFileSync(work, "import { getPriority } from 'node:os'\nconsole.log(getPriority())\n")
    const out = await through(folder, ['node', work], {}, entry)
    assert.equal(Number(out.trim().split('\n').pop()), constants.priority.PRIORITY_BELOW_NORMAL)
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('runs asking at the same moment never take more places than there are', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
  try {
    const log = join(folder, 'log')
    const work = join(folder, 'work.mjs')
    writeFileSync(work, `import { appendFileSync } from 'node:fs'
appendFileSync(process.argv[2], '+')
await new Promise((r) => setTimeout(r, 250))
appendFileSync(process.argv[2], '-')
`)
    await Promise.all(Array.from({ length: 6 }, () => through(folder, ['node', work, log], { OYAKATA_HEAVY_MAX: '1' })))
    // One at a time: each starts and ends before the next starts.
    assert.equal(readFileSync(log, 'utf8'), '+-'.repeat(6))
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('arguments reach the command as they were given', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
  try {
    const echo = join(folder, 'echo.mjs')
    writeFileSync(echo, 'console.log(JSON.stringify(process.argv.slice(2)))\n')
    const args = ['plain', 'two words', 'a&b', '(x|y)', 'say "hi"', 'ends in\\', '--name=with space']
    const out = await through(folder, ['node', echo, ...args])
    assert.deepEqual(JSON.parse(out.trim().split('\n').pop()!), args)
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
