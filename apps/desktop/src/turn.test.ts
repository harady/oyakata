// The gate heavy runs wait at (e2e/turn.mjs, scripts/in-turn.mjs), with several processes at
// once, in a temporary folder of their own so that real runs on this computer are not counted.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const gate = resolve(dirname(fileURLToPath(import.meta.url)), '../../../scripts/in-turn.mjs')

/** Runs the command through the gate; what it printed, once it has ended well. */
function through(folder: string, command: string[], extra: Record<string, string> = {}, entry = gate): Promise<string> {
  return runGate(folder, [entry, 'test', ...command], extra)
}

/**
 * With `until`, ends the run as soon as it has printed that (a run that waits is not left to give
 * up on its own: on a busy computer it may do so before its first look, saying nothing).
 */
function runGate(folder: string, args: string[], extra: Record<string, string> = {}, cpuLoad = 0, until?: RegExp): Promise<string> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    TEMP: folder,
    TMP: folder,
    TMPDIR: folder,
    // Run in a private ticket directory, with load sampled independently of the real computer.
    OYAKATA_E2E_MIN_FREE_GB: '0.001',
    OYAKATA_TURN_LOOK_MS: '50',
    OYAKATA_IDLE_SECONDS: '9999',
    OYAKATA_BRAKE: '0',
    ...extra,
  }
  // This test itself may run within a turn.
  delete env.OYAKATA_E2E_TURN_HELD
  delete env.OYAKATA_E2E_TURN
  const cpuFixture = `data:text/javascript,${encodeURIComponent(`
import os from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
let sample = 0
os.cpus = () => {
  sample++
  return [{ times: { idle: sample * ${100 - cpuLoad}, user: sample * ${cpuLoad}, nice: 0, sys: 0, irq: 0 } }]
}
syncBuiltinESMExports()
`)}`
  return new Promise((done, fail) => {
    const run = spawn(process.execPath, ['--import', cpuFixture, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    const read = (d: Buffer) => {
      out += d
      if (until?.test(out)) {
        run.kill()
        done(out)
      }
    }
    run.stdout.on('data', read)
    run.stderr.on('data', read)
    run.on('error', fail)
    // Not at 'exit': what it printed last, as why it failed, may not have been read by then.
    run.on('close', (code) => (code === 0 ? done(out) : fail(new Error(`exit ${code}: ${out}`))))
  })
}

test('the heavy, check and CPU limits hold even when the environment asks for more', async (t) => {
  const limits = [
    { name: 'an older build ticket and a command use all three places', running: ['build', 'test'], kind: 'command', label: 'test', reason: /3 of 3 heavy places/ },
    { name: 'a new build needs two free places', running: ['test', 'typecheck'], kind: 'command', label: 'build', reason: /2 of 3 heavy places/ },
    { name: 'two checks block another even with a heavy place free', running: ['check-one', 'check-two'], kind: 'checks', label: 'check-three', reason: /at most 2 runs of checks/ },
    { name: 'with a person at the computer, one run of checks blocks another', running: ['check-one'], kind: 'checks', label: 'check-two', idle: '5', reason: /at most 1 runs of checks/ },
    { name: 'at 70 percent CPU a run waits', running: [], kind: 'command', label: 'test', cpuLoad: 70, reason: /70% busy \(OYAKATA_CPU_MAX=70\)/ },
  ]
  for (const { name, running, kind, label, cpuLoad, idle, reason } of limits) {
    await t.test(name, { timeout: 120_000 }, async () => {
      const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
      try {
        for (const [index, job] of running.entries()) {
          const pid = [process.pid, process.ppid][index]
          const dir = join(folder, job.startsWith('check') ? 'oyakata-e2e-turns' : 'oyakata-command-turns')
          mkdirSync(dir, { recursive: true })
          // No kind field, as in old tickets. Both processes used for the IDs are still live.
          writeFileSync(join(dir, `${pid}.json`), JSON.stringify({ pid, label: job, running: true, since: Date.now(), first: false }))
        }
        const turn = pathToFileURL(resolve(dirname(gate), '../apps/desktop/e2e/turn.mjs')).href
        const ask = `import { takeTurn } from ${JSON.stringify(turn)}; takeTurn(${JSON.stringify(label)}, ${JSON.stringify(kind)})`
        const said = await runGate(folder, ['--input-type=module', '-e', ask], {
          OYAKATA_HEAVY_MAX: '8',
          OYAKATA_E2E_MAX_RUNS: '8',
          OYAKATA_CPU_MAX: '100',
          // Long: the run is ended once it has said why it waits, not by giving up.
          OYAKATA_E2E_WAIT_MIN: '5',
          ...(idle ? { OYAKATA_IDLE_SECONDS: idle } : {}),
        }, cpuLoad, new RegExp(`Waiting for a turn[^\n]*${reason.source}`))
        assert.match(said, reason)
      } finally {
        rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }
    })
  }
})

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

test('a left-over ticket that cannot be cleared does not end the run', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
  try {
    // A folder in its place: removing it as a file fails on every system. No process has this ID.
    mkdirSync(join(folder, 'oyakata-command-turns', '999999999.json'), { recursive: true })
    const work = join(folder, 'work.mjs')
    writeFileSync(work, "console.log('ran')\n")
    assert.match(await through(folder, ['node', work], { OYAKATA_HEAVY_MAX: '1' }), /^ran$/m)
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

test('one wrapper covers nested jobs, preserves arguments, and returns the job status', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
  try {
    const wrapper = join(folder, 'job wrapper.mjs')
    const log = join(folder, 'labels')
    writeFileSync(wrapper, `import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
const [label, executable, ...args] = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, label + '\\n')
process.exitCode = spawnSync(executable, args, { stdio: 'inherit' }).status ?? 1
`)
    const work = join(folder, 'work.mjs')
    writeFileSync(work, "console.log(JSON.stringify(process.argv.slice(2)))\nprocess.exitCode = process.env.OYAKATA_E2E_TURN_HELD ? 17 : 18\n")
    const args = ['one two', 'a&b']
    await assert.rejects(through(folder, ['node', gate, 'nested', 'node', work, ...args], {
      OYAKATA_HEAVY_WRAP: wrapper,
    }), (error: Error) => error.message.startsWith('exit 17:') && error.message.includes(JSON.stringify(args)))
    assert.equal(readFileSync(log, 'utf8'), 'test\n')
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('a performance turn waits through the requested quiet interval', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-turn-'))
  try {
    const work = join(folder, 'sample.mjs')
    writeFileSync(work, "console.log('sample started')\n")
    const started = performance.now()
    const out = await through(folder, ['node', work], { OYAKATA_TURN_QUIET_MS: '500' })
    assert.match(out, /waiting for 0.5s of low CPU load/)
    assert.match(out, /sample started/)
    assert.ok(performance.now() - started >= 500)
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
