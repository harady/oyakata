// How much work at the usual priority (the person's) is held up while agents keep every processor
// busy, for each way the settings let agents share the computer: below normal priority or not, on
// three quarters of the processors or on all of them (see src/shared/sessionPriority.ts). It needs
// no app: programs stand in for the agents' builds, and one more for what the person does.
//
//   node e2e/perf-cpu-share.mjs [--seconds 60] [--rounds 2] [--pairs 4] [--agents N] [--out <folder>]
//
// - The agents' work: one program a processor (`--agents` fewer, only to try this out), below
//   normal or at the usual priority, kept to three quarters of the processors or not. Half only
//   compute, half also walk through memory, as builds do. Each counts what it gets done.
// - The person's work: a program at the usual priority, on every processor, with a few pairs of
//   threads at once (a screen, its input and its drawing are several). In each pair one asks, as
//   input arrives, and the other wakes and answers with a fixed piece of work. It says how long from
//   the asking until the answering thread woke, and until it was done.
// - Each way is measured for `--seconds`, in rounds, the order reversed each round (a computer
//   working hard warms up and slows down; reversing evens that out), after a time with nothing.
// - Windows only: elsewhere processors are not kept, and priorities are told apart in the tests.
//
// It writes report.md and results.json to `--out`.

import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { availableParallelism, constants, setPriority } from 'node:os'
import { join, resolve } from 'node:path'

const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : fallback
}
const SECONDS = Number(option('seconds', '60'))
const ROUNDS = Number(option('rounds', '2'))
const PAIRS = Number(option('pairs', '4'))
// The fixed piece of work, in square roots: a few ms on a computer of today.
const WORK = 1_500_000
const AGENTS = Number(option('agents', '0')) || availableParallelism()
const out = resolve(option('out', '.scratch/cpu-share'))
mkdirSync(out, { recursive: true })

if (process.platform !== 'win32') {
  console.log('Windows only: elsewhere processors are not kept.')
  process.exit(0)
}

const processors = availableParallelism()
const use = Math.max(1, Math.floor((processors * 3) / 4))
const masks = { every: (1n << BigInt(processors)) - 1n, kept: (1n << BigInt(use)) - 1n }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Sets the processors of the processes given (PowerShell: Node has no way to), and reads them back:
 * a runner that keeps its programs to fewer processors would make every way measure the same.
 */
function setCores(pids, mask) {
  const script = `foreach ($id in @(${pids.join(',')})) { $p = Get-Process -Id $id; $p.ProcessorAffinity = [IntPtr]${mask}; $p.Refresh(); [string][int64]$p.ProcessorAffinity }`
  const got = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 60_000, encoding: 'utf8' })
  const wrong = got.split(/\r?\n/).filter(Boolean).filter((line) => BigInt(line) !== mask)
  if (wrong.length) throw new Error(`Processors not set: wanted ${mask}, got ${wrong.join(', ')}`)
}

const BURNER = `
const memory = process.argv[1] === 'memory'
const buf = memory ? new Float64Array(8 * 1024 * 1024) : null
let done = 0
let last = Date.now()
for (;;) {
  if (memory) { for (let i = 0; i < buf.length; i += 16) buf[i] += 1 }
  else { let x = 0; for (let i = 0; i < 2e6; i++) x += Math.sqrt(i); if (x < 0) console.log(x) }
  done++
  const now = Date.now()
  if (now - last >= 1000) { process.stdout.write(done + '\\n'); done = 0; last = now }
}`

// Pairs of threads: one asks about every 16 ms, as input arrives; the other, waiting, wakes, does
// a fixed piece of work (a few ms, as a screen does to answer) and is done. The times run from the
// asking, on one clock for both threads, so the timer's coarse steps on Windows (about 15 ms) do not
// count: a sleep of 2 ms would measure those steps, not the agents.
const PROBE = `
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
if (isMainThread) {
  const pairs = Number(process.argv[1])
  const ms = Number(process.argv[2])
  const source = process.argv[3]
  const results = []
  let left = pairs
  for (let i = 0; i < pairs; i++) {
    const shared = new SharedArrayBuffer(16)
    const answer = new Worker(source, { eval: true, workerData: { role: 'answer', shared, ms } })
    new Worker(source, { eval: true, workerData: { role: 'ask', shared, ms } })
    answer.on('message', (r) => { results.push(r); if (--left === 0) { process.stdout.write(JSON.stringify(results)); process.exit(0) } })
  }
} else {
  const { role, shared, ms } = workerData
  const flags = new Int32Array(shared, 0, 2)
  const askedAt = new BigInt64Array(shared, 8, 1)
  const end = process.hrtime.bigint() + BigInt(ms) * 1000000n
  if (role === 'ask') {
    const tick = new Int32Array(new SharedArrayBuffer(4))
    while (process.hrtime.bigint() < end && Atomics.load(flags, 1) === 0) {
      Atomics.wait(tick, 0, 0, 16)
      if (Atomics.load(flags, 0) !== 0) continue
      askedAt[0] = process.hrtime.bigint()
      Atomics.store(flags, 0, 1)
      Atomics.notify(flags, 0)
    }
  } else {
    const woke = []
    const answered = []
    for (;;) {
      const left = Number(end - process.hrtime.bigint()) / 1e6
      if (left <= 0) break
      if (Atomics.wait(flags, 0, 0, left) === 'timed-out') break
      woke.push(Number(process.hrtime.bigint() - askedAt[0]) / 1e6)
      let x = 0
      for (let i = 0; i < ${WORK}; i++) x += Math.sqrt(i)
      if (x < 0) console.log(x)
      answered.push(Number(process.hrtime.bigint() - askedAt[0]) / 1e6)
      Atomics.store(flags, 0, 0)
    }
    Atomics.store(flags, 1, 1)
    parentPort.postMessage({ woke, answered })
  }
}`

/** One way of sharing, measured: the person's work while the agents' work runs. */
async function measure(way) {
  const burners = []
  const counts = []
  if (way.load) {
    for (let i = 0; i < AGENTS; i++) {
      const child = spawn(process.execPath, ['-e', BURNER, i % 2 ? 'memory' : 'compute'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      const mine = []
      counts.push(mine)
      let rest = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (d) => {
        const lines = (rest + d).split('\n')
        rest = lines.pop()
        for (const line of lines) if (line) mine.push(Number(line))
      })
      burners.push(child)
    }
    await wait(500)
    const pids = burners.map((b) => b.pid)
    for (const pid of pids) setPriority(pid, way.belowNormal ? constants.priority.PRIORITY_BELOW_NORMAL : constants.priority.PRIORITY_NORMAL)
    setCores(pids, way.keep ? masks.kept : masks.every)
    // Settled, and the counts so far left out.
    await wait(3000)
    for (const c of counts) c.length = 0
  }
  const probe = spawn(process.execPath, ['-e', PROBE, String(PAIRS), String(SECONDS * 1000), PROBE], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  setPriority(probe.pid, constants.priority.PRIORITY_NORMAL)
  setCores([probe.pid], masks.every)
  let text = ''
  probe.stdout.setEncoding('utf8')
  probe.stdout.on('data', (d) => (text += d))
  await new Promise((r) => probe.once('exit', r))
  for (const b of burners) b.kill()
  await wait(2000)
  const threads = JSON.parse(text || '[]')
  const woke = threads.flatMap((t) => t.woke).sort((a, b) => a - b)
  const answered = threads.flatMap((t) => t.answered).sort((a, b) => a - b)
  const at = (list, p) => list[Math.min(list.length - 1, Math.floor(list.length * p))] ?? null
  // What the agents' programs got done each second, together, after the first seconds.
  const perSecond = counts.length ? counts.reduce((n, c) => n + (c.length ? c.reduce((a, b) => a + b, 0) / c.length : 0), 0) : null
  return {
    way: way.name,
    wokeMs: { middle: at(woke, 0.5), p99: at(woke, 0.99), slowest: woke.at(-1) ?? null, samples: woke.length },
    answeredMs: { middle: at(answered, 0.5), p99: at(answered, 0.99), slowest: answered.at(-1) ?? null, samples: answered.length },
    agentsPerSecond: perSecond,
  }
}

const WAYS = [
  { name: 'nothing else running', load: false },
  { name: 'agents at the usual priority, every processor (both off)', load: true, belowNormal: false, keep: false },
  { name: 'agents below normal, every processor (priority only)', load: true, belowNormal: true, keep: false },
  { name: 'agents at the usual priority, three quarters (processors only)', load: true, belowNormal: false, keep: true },
  { name: 'agents below normal, three quarters (both on)', load: true, belowNormal: true, keep: true },
]

// This program at the usual priority, on every processor, whatever it was started with.
setPriority(process.pid, constants.priority.PRIORITY_NORMAL)
setCores([process.pid], masks.every)
console.log(`${processors} processors, three quarters is ${use}; ${SECONDS} s a way, ${ROUNDS} rounds, ${PAIRS} pairs of the person's threads`)
const results = []
for (let round = 0; round < ROUNDS; round++) {
  const order = round % 2 === 0 ? WAYS : [WAYS[0], ...WAYS.slice(1).reverse()]
  for (const way of order) {
    const r = await measure(way)
    results.push({ round, ...r })
    const ms = (n) => (typeof n === 'number' ? n.toFixed(2) : '-')
    console.log(`round ${round + 1}: ${way.name}: woke ${ms(r.wokeMs.middle)} / ${ms(r.wokeMs.p99)} / ${ms(r.wokeMs.slowest)} ms, answered ${ms(r.answeredMs.middle)} / ${ms(r.answeredMs.p99)} / ${ms(r.answeredMs.slowest)} ms (${r.answeredMs.samples}), agents ${r.agentsPerSecond?.toFixed(0) ?? '-'} a second`)
  }
}
writeFileSync(join(out, 'results.json'), JSON.stringify({ processors, use, seconds: SECONDS, rounds: ROUNDS, pairs: PAIRS, work: WORK, results }, null, 2))

// The middle of the rounds, for each way.
const middleOf = (values) => {
  const v = values.filter((x) => typeof x === 'number').sort((a, b) => a - b)
  return v.length ? v[Math.floor(v.length / 2)] : null
}
const fullLoad = middleOf(results.filter((r) => r.way === WAYS[1].name).map((r) => r.agentsPerSecond))
const rows = WAYS.map((way) => {
  const mine = results.filter((r) => r.way === way.name)
  const f = (n) => (typeof n === 'number' ? n.toFixed(2) : '-')
  const agents = middleOf(mine.map((r) => r.agentsPerSecond))
  const of = (pick) => f(middleOf(mine.map(pick)))
  return `| ${way.name} | ${of((r) => r.wokeMs.middle)} | ${of((r) => r.wokeMs.p99)} | ${of((r) => r.wokeMs.slowest)} | ${of((r) => r.answeredMs.middle)} | ${of((r) => r.answeredMs.p99)} | ${of((r) => r.answeredMs.slowest)} | ${agents && fullLoad ? `${Math.round((agents / fullLoad) * 100)}%` : '-'} |`
})
const report = [
  `# The person's work while agents keep the processors busy`,
  '',
  `${processors} processors (three quarters: ${use}). ${SECONDS} s a way, ${ROUNDS} rounds (the middle shown), ${PAIRS} pairs of the person's threads at the usual priority.`,
  '',
  `| Way | Woke, middle ms | 99th ms | Slowest ms | Answered, middle ms | 99th ms | Slowest ms | Agents' work done |`,
  `| --- | --- | --- | --- | --- | --- | --- | --- |`,
  ...rows,
  '',
  `Woke and answered run from the asking: until the answering thread woke, and until its fixed piece of work was done. Agents' work done is against both off (every processor, the usual priority).`,
].join('\n')
writeFileSync(join(out, 'report.md'), report + '\n')
console.log(report)
