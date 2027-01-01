import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { BUSY_PERCENT, watchOtherLoad } from './other-load.mjs'
import { comparisonRow, hungStartsRow, startsReport } from './perf-comparison.mjs'
import { wrapHeavy } from './turn.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const project = resolve(here, '../../..')
const inTurn = join(project, 'scripts', 'in-turn.mjs')
const QUIET_MS = 30_000
const MAX_CPU = 35
/** A run measured while other programs were busy is measured again, at most this often in all. */
const ATTEMPTS = 3
/** The longest wait for other programs before one run, and before all of them together. */
const WAIT_ONE_MS = 15 * 60_000
const WAIT_ALL_MS = 45 * 60_000
const MAIN_SAMPLE = 'PERF-SAMPLE\t'
const LOAD_SAMPLE = 'PERF-LOAD-SAMPLE\t'
const HUNG_START = 'PERF-HUNG-START\t'
const METRICS = [
  ['startMs', 'First startup of a data folder', 'ms'],
  ['laterStartMs', 'Later startup', 'ms'],
  ['memoryMb', 'App memory', 'MB'],
  ['idleCpu', 'Idle CPU (whole computer)', '%'],
  ['openLongMs', 'Open the long conversation', 'ms'],
  ['keyMs', 'Typed key to display', 'ms'],
  ['scrollFrameMs', 'Scroll frame (90th percentile)', 'ms'],
  ['resizeFrameMs', 'Resize frame (90th percentile)', 'ms'],
  ['historyOpenMs', 'Open History', 'ms'],
  ['historyStallMs', 'Longest stall while opening History', 'ms'],
  ['newSessionMs', 'Start a new session', 'ms'],
  ['switchTabMs', 'Switch to a loaded tab', 'ms'],
  ['growingCpu', 'Growing conversations CPU (one core)', '%'],
  ['growingMemoryMb', 'Growing conversations memory', 'MB'],
]

const usage = `Compare two Oyakata builds using the same performance fixtures.

  pnpm perf:compare --previous <git-ref> [--candidate <git-ref>] [--runs <count>]
  pnpm perf:compare --previous-exe <unpacked.exe> --candidate-exe <unpacked.exe> [--runs <count>]

  --starts            measure starts alone: 18 of each build in a run, 6 of them in a new data folder
  --candidate-first   start each pair of runs with the candidate
  --out <file>        with --starts, also write every start to this file

Git refs are built with their locked dependencies in temporary working trees; the candidate
defaults to HEAD. The executable form uses two unpacked Windows distributions, both packed
with -c.electronFuses.enableNodeCliInspectArguments=true (a release build opens no debugger).
The default is two runs per build, alternating previous and candidate. Before each run
the turn gate waits for at least 30 seconds below 35% CPU with enough free memory.
Idle CPU is marked Heavier if its median exceeds 0.2% or, with at least five runs per build,
every candidate reading exceeds the previous maximum. Other metrics mark changes over 20%.
Startup is the middle of several starts in each run. Baseline files are left as they are.
A start whose sessions are not there after 60 seconds is said, with what its window showed, and
its data folder measured again, once: the table counts them for each build.

On Windows it also records how much of the processors other programs used during each run.
A run where they used more than ${BUSY_PERCENT}% for over a quarter of the time is measured again once they
are quiet, up to ${ATTEMPTS} times; if it never gets a quiet run, the comparison is marked unreliable.`

function run(command, args, cwd, capture = false) {
  const child = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', windowsHide: true })
  if (child.error) throw child.error
  if (child.status !== 0) throw new Error(`${command} ${args[0]} failed (${child.signal ?? child.status}).`)
  return child.stdout?.trim()
}

function unpackedExe(input) {
  if (process.platform !== 'win32') throw new Error('Unpacked executable comparison supports Windows.')
  const path = realpathSync(input)
  if (!/\.exe$/i.test(path) || !statSync(path).isFile() || !existsSync(join(dirname(path), 'resources', 'app.asar'))) {
    throw new Error('Choose an executable in an unpacked distribution, such as dist/win-unpacked/Oyakata.exe.')
  }
  if (process.env.LOCALAPPDATA) {
    const installed = join(realpathSync(process.env.LOCALAPPDATA), 'Programs', 'oyakata')
    const installedPath = existsSync(installed) ? realpathSync(installed) : installed
    if (path.toLowerCase().startsWith(installedPath.toLowerCase() + '\\')) {
      throw new Error('Choose an unpacked distribution outside the installed app folder.')
    }
  }
  return { label: path, env: { OYAKATA_PERF_UNPACKED_EXE: path } }
}

function buildTargets(previous, candidate) {
  const git = (args, capture) => run('git', args, project, capture)
  const repo = git(['rev-parse', '--show-toplevel'], true)
  const prefix = relative(repo, project)
  const refs = [previous, candidate].map((ref) => ({
    ref,
    commit: git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], true),
  }))
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-perf-compare-')))
  const worktrees = []
  process.on('exit', () => {
    for (const { folder, registered } of worktrees) {
      try {
        if (existsSync(folder)) {
          if (realpathSync(folder) !== folder) throw new Error(`The temporary working tree moved: ${folder}`)
          // On Windows Git can leave pnpm's deeply nested dependency directories behind.
          rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        }
        if (registered) git(['worktree', 'remove', '--force', '--', folder])
      } catch (error) {
        console.error(error.message)
        process.exitCode ||= 1
      }
    }
    try {
      rmdirSync(scratch)
    } catch (error) {
      console.error(`Could not remove the comparison directory ${scratch}: ${error.message}`)
      process.exitCode ||= 1
    }
  })

  return refs.map(({ ref, commit }, idx) => {
    const folder = join(scratch, idx === 0 ? 'previous' : 'candidate')
    const checkout = join(folder, prefix)
    const worktree = { folder, registered: false }
    worktrees.push(worktree)
    console.log(`Preparing ${ref} (${commit.slice(0, 8)})`)
    git(['worktree', 'add', '--detach', '--', folder, commit])
    worktree.registered = true
    for (const [label, ...args] of [['install', 'install', '--frozen-lockfile'], ['build', 'build']]) {
      run(process.execPath, [inTurn, label, 'pnpm', ...args], checkout)
    }
    return { label: `${ref} (${commit.slice(0, 8)})`, env: { OYAKATA_PERF_APP_DIR: join(checkout, 'apps', 'desktop') } }
  })
}

async function measure(target, name) {
  const configuredCpu = Number(process.env.OYAKATA_CPU_MAX)
  const cpuLimit = configuredCpu > 0 && configuredCpu < MAX_CPU ? configuredCpu : MAX_CPU
  const child = spawn(process.execPath, [join(here, 'perf.mjs'), '--sample', ...(target.startsAlone ? ['--starts'] : [])], {
    env: {
      ...process.env,
      OYAKATA_PERF_APP_DIR: '',
      OYAKATA_PERF_UNPACKED_EXE: '',
      ...target.env,
      OYAKATA_CPU_MAX: String(cpuLimit),
      OYAKATA_TURN_QUIET_MS: String(QUIET_MS),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  })
  let spawnError
  const finished = new Promise((done) => {
    child.on('error', (error) => { spawnError = error })
    child.on('close', (status, signal) => done({ status, signal }))
  })
  let main
  let load
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith(MAIN_SAMPLE)) main = line.slice(MAIN_SAMPLE.length)
    else if (line.startsWith(LOAD_SAMPLE)) load = line.slice(LOAD_SAMPLE.length)
    else if (line.startsWith(HUNG_START)) {
      target.hungStarts.push(JSON.parse(line.slice(HUNG_START.length)))
      console.log(`${name}: a start hung: ${line.slice(HUNG_START.length)}`)
    }
    else console.log(line)
  }
  const { status, signal } = await finished
  if (spawnError) throw spawnError
  if (status !== 0) throw new Error(`Measuring ${target.label} failed (${signal ?? status}).`)
  if (!main || !(load || target.startsAlone)) throw new Error(`Incomplete sample from ${target.label}.`)
  if (target.startsAlone) {
    const starts = JSON.parse(main)
    if (![starts.first, starts.later].every((times) => times?.length && times.every((ms) => ms > 0))) throw new Error(`Invalid starts from ${target.label}.`)
    console.log(`${name}: starts ${JSON.stringify(starts)}`)
    return starts
  }
  const { growingCpu, memoryMb: growingMemoryMb } = JSON.parse(load)
  const sample = { ...JSON.parse(main), growingCpu, growingMemoryMb }
  const missing = METRICS.find(([key]) => !Number.isFinite(sample[key]) || sample[key] < 0)
  if (missing) throw new Error(`Invalid ${missing[1]} sample from ${target.label}.`)
  return sample
}

function report({ samples: previous, hungStarts: previousHung }, { samples: candidate, hungStarts: candidateHung }) {
  console.log('\n| Metric | Previous median | Candidate median | Change | Result |')
  console.log('| --- | ---: | ---: | ---: | --- |')
  for (const metric of METRICS) console.log(comparisonRow(metric, previous, candidate))
  console.log(hungStartsRow(previousHung, candidateHung))
}

/**
 * One run of a build, measured again while other programs make it unreliable. Each attempt is
 * added to `loads`. Waiting stops when the time kept for it in `budget` is used up.
 */
async function measureQuietly(target, name, monitor, budget, loads) {
  for (let attempt = 1; ; attempt++) {
    if (monitor) {
      const from = Date.now()
      const quiet = await monitor.quiet(Math.min(WAIT_ONE_MS, budget.left))
      budget.left = Math.max(0, budget.left - (Date.now() - from))
      if (!quiet) console.log(`${name}: measuring without a quiet moment from other programs`)
    }
    const stop = monitor?.record()
    const sample = await measure(target, name)
    const load = stop?.() ?? null
    const again = load?.busy && attempt < ATTEMPTS
    loads.push({ name, load, again })
    if (!again) return sample
    console.log(`${name}: other programs used ${load.other.toFixed(0)}% of the processors (${load.top.name}); measuring again`)
  }
}

function reportLoad(loads) {
  console.log('\n| Run | Whole computer CPU | Other programs (middle) | Other programs (most) | Busiest other program | Reliable |')
  console.log('| --- | ---: | ---: | ---: | --- | --- |')
  const percent = (value) => `${value.toFixed(0)}%`
  for (const { name, load, again } of loads) {
    if (!load) console.log(`| ${name} | — | — | — | — | Not recorded |`)
    else {
      const verdict = !load.busy ? 'Yes' : again ? 'No, measured again' : 'No, kept'
      console.log(`| ${name} | ${percent(load.whole)} | ${percent(load.other)} | ${percent(load.max)} | ${load.top.name} ${percent(load.top.percent)} | ${verdict} |`)
    }
  }
  const kept = loads.filter(({ load, again }) => load?.busy && !again)
  if (kept.length) {
    console.log(`\nUnreliable: ${kept.map(({ name }) => name).join(', ')} measured while other programs used more than ${BUSY_PERCENT}% of the processors. Compare again when the computer is free.`)
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      previous: { type: 'string' },
      candidate: { type: 'string' },
      'previous-exe': { type: 'string' },
      'candidate-exe': { type: 'string' },
      runs: { type: 'string', default: '2' },
      starts: { type: 'boolean', default: false },
      'candidate-first': { type: 'boolean', default: false },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(usage)
  wrapHeavy('perf-compare')
  const runs = Number(values.runs)
  if (!/^[0-9]+$/.test(values.runs) || !Number.isSafeInteger(runs) || runs < 1) {
    throw new Error('--runs must be a positive integer.')
  }
  if (values.out && !values.starts) throw new Error('--out goes with --starts.')
  const useExe = values['previous-exe'] !== undefined || values['candidate-exe'] !== undefined
  if (useExe ? values.previous !== undefined || values.candidate !== undefined || !values['previous-exe'] || !values['candidate-exe'] : !values.previous) {
    throw new Error('Give --previous with an optional --candidate, or give both unpacked executables.')
  }
  const targets = useExe
    ? [unpackedExe(values['previous-exe']), unpackedExe(values['candidate-exe'])]
    : buildTargets(values.previous, values.candidate ?? 'HEAD')
  const measurements = targets.map((target, index) => ({ ...target, side: index === 0 ? 'Previous' : 'Candidate', samples: [], hungStarts: [], startsAlone: values.starts }))
  const monitor = watchOtherLoad()
  const budget = { left: WAIT_ALL_MS }
  const loads = []
  try {
    for (let round = 1; round <= runs; round++) {
      for (const target of values['candidate-first'] ? measurements.toReversed() : measurements) {
        const name = `${target.side} ${round}/${runs}`
        console.log(`\n${name}: ${target.label}`)
        target.samples.push(await measureQuietly(target, name, monitor, budget, loads))
      }
    }
  } finally {
    monitor?.stop()
  }
  console.log(`\nPrevious: ${targets[0].label}\nCandidate: ${targets[1].label}`)
  if (values.starts) {
    const [previous, candidate] = measurements.map(({ samples, hungStarts }) => ({
      first: samples.flatMap((sample) => sample.first), later: samples.flatMap((sample) => sample.later), hung: hungStarts,
    }))
    const readings = { candidateFirst: values['candidate-first'], previous, candidate }
    if (values.out) writeFileSync(values.out, JSON.stringify(readings))
    console.log(`\n${startsReport([readings])}`)
  } else report(measurements[0], measurements[1])
  reportLoad(loads)
}

process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))
main().catch((error) => {
  console.error(`${basename(process.argv[1])}: ${error.message}`)
  process.exitCode = 1
})
