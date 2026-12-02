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
// - fewer than OYAKATA_HEAVY_MAX runs of any kind (4 by default);
// - for checks, fewer than OYAKATA_E2E_MAX_RUNS runs of checks: by default 3 with at least
//   twice the free memory wanted (16 GB), else 2;
// - for a run of all the checks, no other run of all of them;
// - at least OYAKATA_E2E_MIN_FREE_GB of memory (8 by default) free (a quarter of all the
//   memory, on a computer with less than 32 GB);
// - the processors less than OYAKATA_CPU_MAX percent busy (85 by default) over the last seconds.
//   OYAKATA_TURN_QUIET_MS can additionally require that load and free memory stay in range
//   for that long before starting a measurement.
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
// its own (`node e2e/<name>.e2e.mjs`) takes its own turn, through tempFolder (testData.mjs).
// Whatever a run with a turn starts runs within that turn.

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, freemem, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'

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
        rmSync(file, { force: true })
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
 * Waits until this process may do its heavy work, then holds its turn until it exits. Does
 * nothing in a process started by one that holds a turn, or when turns are off. `label` says
 * what runs; `kind` is 'checks' (a run of some e2e checks), 'all' (a run of all of them) or
 * 'command' (typecheck, test, build).
 */
export function takeTurn(label, kind = 'checks') {
  if (mine || process.env[HELD] || process.env.OYAKATA_E2E_TURN === '0') return
  const maxHeavy = number('OYAKATA_HEAVY_MAX', 4)
  // 8 GB, or a quarter of the memory on a computer with less than 32 GB.
  const minFree = number('OYAKATA_E2E_MIN_FREE_GB', Math.min(8, totalmem() / 4 / 1024 ** 3)) * 1024 ** 3
  const maxCpu = number('OYAKATA_CPU_MAX', 85) / 100
  const quietMs = number('OYAKATA_TURN_QUIET_MS', 0)
  const limit = number('OYAKATA_E2E_WAIT_MIN', 60) * 60_000
  // How often it looks again (shorter only for this gate's own test).
  const lookMs = number('OYAKATA_TURN_LOOK_MS', 2_000)
  const what = kind === 'command' ? label : 'the checks'
  mine = { pid: process.pid, since: Date.now(), first: process.env.OYAKATA_E2E_FIRST === '1', running: false, label, kind }
  write(mine)
  process.on('exit', giveBack)
  const started = Date.now()
  let said = 0
  let times = cpuTimes()
  let lookedAt = Date.now()
  let quietFor = 0
  const loads = []
  for (;;) {
    pause(lookMs)
    const now = cpuTimes()
    const sampleLoad = 1 - (now.idle - times.idle) / Math.max(1, now.all - times.all)
    loads.push(sampleLoad)
    times = now
    if (loads.length > LOAD_LOOKS) loads.shift()
    const load = loads.reduce((a, b) => a + b, 0) / loads.length
    const free = freemem()
    const checkedAt = Date.now()
    quietFor = free >= minFree && sampleLoad < maxCpu ? quietFor + checkedAt - lookedAt : 0
    lookedAt = checkedAt
    const maxChecks = number('OYAKATA_E2E_MAX_RUNS', free >= 2 * minFree ? 3 : 2)
    const others = tickets().filter((t) => t.pid !== process.pid)
    /** Whether there is room for a run beside those that have places. */
    const fits = (t, taken) =>
      taken.length < maxHeavy &&
      (t.kind === 'command' || taken.filter((o) => o.kind !== 'command').length < maxChecks) &&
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
      if (!room) why.push(`${taken.length} running or ahead (at most ${maxHeavy} heavy runs, ${maxChecks} of the checks, 1 of all of them): ${taken.map((t) => `${t.pid} ${t.label}`).join(', ')}`)
      if (free < minFree) why.push(`${(free / 1024 ** 3).toFixed(1)} GB of memory free, ${(minFree / 1024 ** 3).toFixed(0)} GB wanted (OYAKATA_E2E_MIN_FREE_GB)`)
      if (load >= maxCpu) why.push(`the processors are ${Math.round(load * 100)}% busy (OYAKATA_CPU_MAX=${Math.round(maxCpu * 100)})`)
      if (quietFor < quietMs) why.push(`waiting for ${quietMs / 1_000}s of low CPU load and enough free memory`)
      console.log(`Waiting for a turn to run ${what} (${Math.round(waited / 60_000)} min so far): ${why.join('; ')}`)
      said += 60_000
    }
  }
  // What this run starts runs within its turn.
  process.env[HELD] = String(process.pid)
}
