// Waiting for a turn before heavy work starts, so that runs from several working copies on one
// computer do not pile up and run it out of memory (a run that does fails on its own, and makes
// the others fail too; enough of them freeze the computer).
//
// There are three kinds of heavy work: a run of some checks (e2e), a run of all of them, and a
// heavy command (typecheck, test, build, through scripts/in-turn.mjs). Each holds a ticket: a
// small file in `<temp>/oyakata-e2e-turns/` (checks) or `<temp>/oyakata-command-turns/`
// (commands), named for its process ID. A run starts when all of these hold, counting those
// running and those waiting ahead of it:
//
// - room within 3 heavy places: a build uses 2, any other run uses 1;
// - for checks, room within 2 runs of checks;
// - for a run of all the checks, no other run of all of them;
// - at least OYAKATA_E2E_MIN_FREE_GB of memory (8 by default) free (a quarter of all the
//   memory, on a computer with less than 32 GB);
// - the processors less than 70 percent busy over the last seconds.
//
// OYAKATA_HEAVY_MAX, OYAKATA_E2E_MAX_RUNS and OYAKATA_CPU_MAX can lower those limits.
// A build runs alone if the heavy limit is one.
// OYAKATA_TURN_QUIET_MS can additionally require that load and free memory stay in range
// for that long before starting a measurement.
//
// Until then it waits, saying why once a minute, for up to OYAKATA_E2E_WAIT_MIN minutes (60 by
// default), and then gives up. Runs of some checks and commands go ahead of a run of all the
// checks until it has waited 20 minutes. The ticket goes when the run ends, however it ends; the
// ticket of a run that has gone (killed outright) is cleared by the next one that looks.
//
// - OYAKATA_E2E_FIRST=1: this run goes ahead of those waiting without it (not of those running).
//   For the run that has to finish first, as the checks before a release.
// - OYAKATA_E2E_TURN=0: no waiting (a computer that runs nothing else).
//
// `run-all.mjs` takes one turn for all its checks, and its checks run within it. A check run on
// its own (`node e2e/<name>.e2e.mjs`) takes its own turn.
// Whatever a run with a turn starts runs within that turn.
// On Windows these processes run at BelowNormal or lower, which their children inherit.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { constants, cpus, freemem, getPriority, setPriority, tmpdir, totalmem } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Memory a new job can have without pushing others out. On macOS, os.freemem() counts only pages
 * nothing uses (a few hundred MB on a busy Mac), not those the system drops at once when asked
 * (inactive, speculative, purgeable), so the gate would wait for ever there. Elsewhere it is
 * already the available memory.
 */
export function availableMemory() {
  if (process.platform !== 'darwin') return freemem()
  const run = spawnSync('vm_stat', [], { encoding: 'utf8', timeout: 5_000 })
  const out = run.stdout ?? ''
  const pageSize = Number(/page size of (\d+) bytes/.exec(out)?.[1])
  const pages = (name) => Number(new RegExp(`^Pages ${name}:\\s+(\\d+)`, 'm').exec(out)?.[1] ?? 0)
  const available = (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * pageSize
  return Number.isFinite(available) && available > 0 ? available : freemem()
}

/**
 * At the entry to a heavy job, a machine may run it through a trusted Node script.
 * OYAKATA_HEAVY_WRAP is its absolute path. It receives the job label, executable and
 * arguments, runs the command and returns its exit status. The child still takes its turn.
 */
export function wrapHeavy(label) {
  const wrapper = process.env.OYAKATA_HEAVY_WRAP
  if (!wrapper) return
  if (!isAbsolute(wrapper)) throw new Error('OYAKATA_HEAVY_WRAP needs an absolute path to a Node script')
  const run = spawnSync(process.execPath, [wrapper, label, process.execPath, ...process.execArgv, ...process.argv.slice(1)], {
    stdio: 'inherit', windowsHide: true, env: { ...process.env, OYAKATA_HEAVY_WRAP: '' },
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}

/** Where the tickets are: those of the checks, and those of commands. */
const DIRS = { checks: join(tmpdir(), 'oyakata-e2e-turns'), command: join(tmpdir(), 'oyakata-command-turns') }
const dirOf = (kind) => (kind === 'command' ? DIRS.command : DIRS.checks)
/** Set for what a run starts: its turn is that run's. */
const HELD = 'OYAKATA_E2E_TURN_HELD'
/** A ticket older than this is taken as left over even if its process ID is in use again. */
const OLDEST_MS = 6 * 60 * 60 * 1000
/** How long a run of all the checks lets shorter runs go ahead of it. */
const ALL_YIELDS_MS = 20 * 60 * 1000
/** Over how many looks the processors' load is taken. */
const LOAD_LOOKS = 5
const { PRIORITY_BELOW_NORMAL, PRIORITY_LOW } = constants.priority
/** A person who touched the keyboard or mouse within this long is at the computer. */
const AT_COMPUTER_S = 60

/**
 * How many seconds since the person last used the keyboard or mouse (Windows); null when it
 * cannot be told. OYAKATA_IDLE_SECONDS fixes the answer (for the gate's own test).
 */
export function secondsSinceInput() {
  const fixed = process.env.OYAKATA_IDLE_SECONDS
  if (fixed !== undefined && fixed !== '') return Number(fixed)
  if (process.platform !== 'win32') return null
  const script =
    "Add-Type -Namespace O -Name I -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct L { public uint s; public uint t; } [DllImport(\"user32.dll\")] public static extern bool GetLastInputInfo(ref L p);';" +
    '$l = New-Object O.I+L; $l.s = [System.Runtime.InteropServices.Marshal]::SizeOf($l); [void][O.I]::GetLastInputInfo([ref]$l);' +
    '[int](([Environment]::TickCount - $l.t) / 1000)'
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 15_000 })
  const seconds = Number.parseInt(run.stdout ?? '', 10)
  return Number.isFinite(seconds) ? seconds : null
}

/** Whether a person is using this computer now (so heavy work must stay out of their way). */
const atComputer = () => {
  const s = secondsSinceInput()
  return s !== null && s < AT_COMPUTER_S
}

/** The limits the brake is told, when OYAKATA_BRAKE_HIGH / _HIGH_SECONDS / _CALM / _MAX_PAUSE name others (for trying it). */
function brakeLimits() {
  const named = { OYAKATA_BRAKE_HIGH: '-HighPercent', OYAKATA_BRAKE_HIGH_SECONDS: '-HighSeconds', OYAKATA_BRAKE_CALM: '-CalmPercent', OYAKATA_BRAKE_MAX_PAUSE: '-MaxPauseSeconds' }
  return Object.entries(named).flatMap(([env, flag]) => (process.env[env] ? [flag, String(Math.floor(number(env, 0)))] : []))
}

/** Starts the brake (e2e/brake.ps1) on this run's processes; it ends with the run. OYAKATA_BRAKE=0 turns it off. */
function startBrake() {
  if (process.platform !== 'win32' || process.env.OYAKATA_BRAKE === '0') return
  const script = join(dirname(fileURLToPath(import.meta.url)), 'brake.ps1')
  const brake = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-RootPid', String(process.pid), ...brakeLimits()], {
    stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
  })
  brake.on('error', () => {})
  brake.unref()
  process.on('exit', () => brake.kill())
}

const number = (name, fallback) => {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? n : fallback
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** The processors' time since the computer started, all of it and the idle part. */
const cpuTimes = () =>
  cpus().reduce(
    (sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + times.user + times.nice + times.sys + times.idle + times.irq }),
    { idle: 0, all: 0 },
  )

const cpuLoad = (before, after) => {
  const elapsed = after.all - before.all
  const idle = after.idle - before.idle
  return elapsed > 0 ? ((elapsed - idle) * 100) / elapsed : 100
}

const ticketFile = (ticket) => join(dirOf(ticket.kind), `${ticket.pid}.json`)

/**
 * What a ticket's file says: null when it has gone, undefined when it cannot be read. Windows may
 * refuse a read for a moment while the file is replaced, so it is tried a few times.
 */
function readTicket(file) {
  for (let tries = 0; ; tries++) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch (err) {
      if (err.code === 'ENOENT') return null
      if (tries >= 10) return undefined
      pause(20)
    }
  }
}

/** The tickets of runs still there, of every kind; those of runs that have gone are removed. */
function tickets() {
  const out = []
  for (const [dirKind, dir] of Object.entries(DIRS)) {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      let t = readTicket(file)
      if (t === null) continue
      // One that cannot be read is counted as running while its process is there, never left out.
      t ??= { pid: Number.parseInt(name, 10), since: Date.now(), first: false, running: true, label: name }
      if (!alive(t.pid) || Date.now() - t.since > OLDEST_MS) {
        // Windows refuses when another run clears the same one at the same moment. It is not
        // counted either way, and whoever looks next clears what is left.
        try {
          rmSync(file, { force: true })
        } catch {}
        continue
      }
      // A ticket that names no kind is an older copy's: a run of the checks, all of them by its label.
      out.push({ ...t, kind: t.kind ?? (dirKind === 'command' ? 'command' : t.label === 'run-all' ? 'all' : 'checks') })
    }
  }
  return out
}

/** Whether a run of all the checks still lets others go ahead. */
const yields = (t) => (t.kind === 'all' && Date.now() - t.since < ALL_YIELDS_MS ? 1 : 0)

/**
 * Whether ticket a waits ahead of ticket b: those going first, then those not letting others
 * ahead, then the earlier, then the lower ID.
 */
const ahead = (a, b) => {
  if (a.first !== b.first) return a.first
  if (yields(a) !== yields(b)) return yields(a) < yields(b)
  return a.since !== b.since ? a.since < b.since : a.pid < b.pid
}

let mine = null

/** Puts a ticket in place all at once, so that one reading it never sees half of it. */
function write(ticket) {
  const file = ticketFile(ticket)
  mkdirSync(dirOf(ticket.kind), { recursive: true })
  const aside = `${file}.tmp`
  writeFileSync(aside, JSON.stringify(ticket))
  // Windows refuses while another process has the file open, for the moment it takes to read it.
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(aside, file)
    } catch (err) {
      if (tries >= 200 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err
      pause(10)
    }
  }
}

function giveBack() {
  if (mine) rmSync(ticketFile(mine), { force: true, recursive: true, maxRetries: 10, retryDelay: 20 })
  mine = null
}

/**
 * Lowers the process priority on Windows, even when no wait is needed. Waits until this process
 * may do its heavy work, holding its turn until it exits. Skips the wait in a process started
 * by one that holds a turn, or when turns are off. `label` says
 * what runs; `kind` is 'checks' (a run of some e2e checks), 'all' (a run of all of them) or
 * 'command' (typecheck, test, build).
 */
export function takeTurn(label, kind = 'checks') {
  if (process.platform === 'win32' && getPriority() < PRIORITY_BELOW_NORMAL) setPriority(PRIORITY_BELOW_NORMAL)
  if (mine || process.env[HELD] || process.env.OYAKATA_E2E_TURN === '0') return
  const maxHeavy = Math.min(3, Math.max(1, Math.floor(number('OYAKATA_HEAVY_MAX', 3))))
  // With a person at the computer, one run of checks at a time (looked at again as it waits).
  let personHere = atComputer()
  let personLooked = Date.now()
  const maxChecksNow = () => (personHere ? 1 : Math.min(2, Math.max(1, Math.floor(number('OYAKATA_E2E_MAX_RUNS', 2)))))
  // 8 GB, or a quarter of the memory on a computer with less than 32 GB.
  const minFree = number('OYAKATA_E2E_MIN_FREE_GB', Math.min(8, totalmem() / 4 / 1024 ** 3)) * 1024 ** 3
  const maxCpu = Math.min(70, number('OYAKATA_CPU_MAX', 70))
  const quietMs = number('OYAKATA_TURN_QUIET_MS', 0)
  // The label is also in tickets from older working copies, so their builds count too.
  const places = (t) => t.kind === 'command' && t.label === 'build' ? Math.min(2, maxHeavy) : 1
  const occupied = (taken) => taken.reduce((used, t) => used + places(t), 0)
  const limit = number('OYAKATA_E2E_WAIT_MIN', 60) * 60_000
  // How often it looks again (shorter only for this gate's own test).
  const lookMs = number('OYAKATA_TURN_LOOK_MS', 2_000)
  const what = kind === 'command' ? label : 'the checks'
  mine = { pid: process.pid, since: Date.now(), first: process.env.OYAKATA_E2E_FIRST === '1', running: false, label, kind }
  write(mine)
  process.on('exit', giveBack)
  const started = Date.now()
  let said = 0
  const samples = [cpuTimes()]
  let lookedAt = Date.now()
  let quietFor = 0
  for (;;) {
    pause(lookMs)
    if (Date.now() - personLooked > 10_000) {
      personHere = atComputer()
      personLooked = Date.now()
    }
    const now = cpuTimes()
    const sampleLoad = cpuLoad(samples.at(-1), now)
    samples.push(now)
    if (samples.length > LOAD_LOOKS + 1) samples.shift()
    const load = cpuLoad(samples[0], now)
    const free = availableMemory()
    const checkedAt = Date.now()
    quietFor = free >= minFree && sampleLoad < maxCpu ? quietFor + checkedAt - lookedAt : 0
    lookedAt = checkedAt
    const others = tickets().filter((t) => t.pid !== process.pid)
    /** Whether there is room for a run beside those that have places. */
    const fits = (t, taken) =>
      occupied(taken) + places(t) <= maxHeavy &&
      (t.kind === 'command' || taken.filter((o) => o.kind !== 'command').length < maxChecksNow()) &&
      (t.kind !== 'all' || !taken.some((o) => o.kind === 'all'))
    // Those running, then those waiting ahead that there is room for, take their places.
    const taken = others.filter((t) => t.running)
    for (const t of others.filter((t) => !t.running && ahead(t, mine)).sort((a, b) => (ahead(a, b) ? -1 : 1))) {
      if (fits(t, taken)) taken.push(t)
    }
    const room = fits(mine, taken)
    if (room && free >= minFree && load < maxCpu && quietFor >= quietMs) {
      mine.running = true
      write(mine)
      // Another that looked at the same moment may have taken the same room. Each says it runs
      // before it looks again, so at least one of the two sees the other, and steps back.
      if (fits(mine, tickets().filter((t) => t.running && t.pid !== process.pid))) break
      mine.running = false
      write(mine)
      pause(Math.random() * lookMs)
      continue
    }
    const waited = Date.now() - started
    if (waited > limit) {
      giveBack()
      console.error(`Gave up waiting for a turn to run ${what} after ${Math.round(waited / 60_000)} min (OYAKATA_E2E_WAIT_MIN).`)
      process.exit(3)
    }
    if (waited >= said) {
      const why = []
      if (!room) why.push(`${occupied(taken)} of ${maxHeavy} heavy places in use or ahead (builds use ${Math.min(2, maxHeavy)}, at most ${maxChecksNow()} runs of checks, 1 of all of them): ${taken.map((t) => `${t.pid} ${t.label}`).join(', ')}`)
      if (free < minFree) why.push(`${(free / 1024 ** 3).toFixed(1)} GB of memory free, ${(minFree / 1024 ** 3).toFixed(0)} GB wanted (OYAKATA_E2E_MIN_FREE_GB)`)
      if (load >= maxCpu) why.push(`the processors are ${Math.round(load)}% busy (OYAKATA_CPU_MAX=${maxCpu})`)
      if (quietFor < quietMs) why.push(`waiting for ${quietMs / 1_000}s of low CPU load and enough free memory`)
      console.log(`Waiting for a turn to run ${what} (${Math.round(waited / 60_000)} min so far): ${why.join('; ')}`)
      said += 60_000
    }
  }
  // With a person at the computer, the run goes at the lowest priority (its children inherit it),
  // and its app draws in software, so the graphics card stays the person's.
  if (process.platform === 'win32' && atComputer()) {
    setPriority(PRIORITY_LOW)
    process.env.OYAKATA_NO_GPU ??= '1'
  }
  startBrake()
  // What this run starts runs within its turn.
  process.env[HELD] = String(process.pid)
}
