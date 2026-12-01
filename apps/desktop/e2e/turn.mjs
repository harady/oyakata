// Waiting for a turn before heavy work starts, so that runs from several working copies on one
// computer do not pile up and run it out of memory (a run that does fails on its own, and makes
// the others fail too; enough of them freeze the computer).
//
// There are two kinds of heavy work: runs of the checks (e2e), and the heavy commands
// (typecheck, test, build, through scripts/in-turn.mjs). Each holds a ticket: a small file in
// `<temp>/oyakata-e2e-turns/` (checks) or `<temp>/oyakata-command-turns/` (commands), named for
// its process ID. A run starts when fewer than OYAKATA_HEAVY_MAX of either kind (3 by default)
// are running or waiting ahead of it, and at least OYAKATA_E2E_MIN_FREE_GB of memory (8 by
// default) is free (a quarter of all the memory, on a computer with less than 32 GB). Runs of
// the checks are also limited to OYAKATA_E2E_MAX_RUNS (2 by default) among themselves. Until
// then it waits, saying so once a minute, for up to OYAKATA_E2E_WAIT_MIN minutes (60 by
// default), and then gives up. The ticket goes when the run ends, however it ends; the ticket
// of a run that has gone (killed outright) is cleared by the next one that looks.
//
// - OYAKATA_E2E_FIRST=1: this run goes ahead of those waiting without it (not of those running).
//   For the run that has to finish first, as the checks before a release.
// - OYAKATA_E2E_TURN=0: no waiting (a computer that runs nothing else).
//
// `run-all.mjs` takes one turn for all its checks, and its checks run within it. A check run on
// its own (`node e2e/<name>.e2e.mjs`) takes its own turn, through tempFolder (testData.mjs).
// Whatever a run with a turn starts runs within that turn.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freemem, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'

/** Where each kind keeps its tickets. */
const DIRS = { checks: join(tmpdir(), 'oyakata-e2e-turns'), command: join(tmpdir(), 'oyakata-command-turns') }
/** Set for what a run starts: its turn is that run's. */
const HELD = 'OYAKATA_E2E_TURN_HELD'
/** A ticket older than this is taken as left over even if its process ID is in use again. */
const OLDEST_MS = 6 * 60 * 60 * 1000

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

const ticketFile = (ticket) => join(DIRS[ticket.kind], `${ticket.pid}.json`)

/** The tickets of runs still there, of both kinds; those of runs that have gone are removed. */
function tickets() {
  const out = []
  for (const [kind, dir] of Object.entries(DIRS)) {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      let t
      try {
        t = JSON.parse(readFileSync(file, 'utf8'))
      } catch {
        // Being written, or not one of ours: looked at again next time.
        continue
      }
      if (!alive(t.pid) || Date.now() - t.since > OLDEST_MS) {
        rmSync(file, { force: true })
        continue
      }
      out.push({ ...t, kind })
    }
  }
  return out
}

/** Whether ticket a waits ahead of ticket b: those going first, then the earlier, then the lower ID. */
const ahead = (a, b) => (a.first !== b.first ? a.first : a.since !== b.since ? a.since < b.since : a.pid < b.pid)

let mine = null

function write(ticket) {
  mkdirSync(DIRS[ticket.kind], { recursive: true })
  writeFileSync(ticketFile(ticket), JSON.stringify(ticket))
}

function giveBack() {
  if (mine) rmSync(ticketFile(mine), { force: true })
  mine = null
}

/**
 * Waits until this process may do its heavy work, then holds its turn until it exits. Does
 * nothing in a process started by one that holds a turn, or when turns are off. `label` says
 * what runs; `kind` is 'checks' (a run of the e2e checks) or 'command' (typecheck, test, build).
 */
export function takeTurn(label, kind = 'checks') {
  if (mine || process.env[HELD] || process.env.OYAKATA_E2E_TURN === '0') return
  const maxHeavy = number('OYAKATA_HEAVY_MAX', 3)
  const maxChecks = number('OYAKATA_E2E_MAX_RUNS', 2)
  // 8 GB, or a quarter of the memory on a computer with less than 32 GB.
  const minFree = number('OYAKATA_E2E_MIN_FREE_GB', Math.min(8, totalmem() / 4 / 1024 ** 3)) * 1024 ** 3
  const limit = number('OYAKATA_E2E_WAIT_MIN', 60) * 60_000
  const what = kind === 'checks' ? 'the checks' : label
  mine = { pid: process.pid, since: Date.now(), first: process.env.OYAKATA_E2E_FIRST === '1', running: false, label, kind }
  write(mine)
  process.on('exit', giveBack)
  const started = Date.now()
  let said = 0
  for (;;) {
    const others = tickets().filter((t) => t.pid !== process.pid)
    // Those running, then those waiting ahead that there is room for, take their places.
    const taken = others.filter((t) => t.running)
    const fits = (t) => taken.length < maxHeavy && (t.kind !== 'checks' || taken.filter((o) => o.kind === 'checks').length < maxChecks)
    for (const t of others.filter((t) => !t.running && ahead(t, mine)).sort((a, b) => (ahead(a, b) ? -1 : 1))) {
      if (fits(t)) taken.push(t)
    }
    const room = fits(mine)
    const free = freemem()
    if (room && free >= minFree) break
    const waited = Date.now() - started
    if (waited > limit) {
      giveBack()
      console.error(`Gave up waiting for a turn to run ${what} after ${Math.round(waited / 60_000)} min (OYAKATA_E2E_WAIT_MIN).`)
      process.exit(3)
    }
    if (waited >= said) {
      const why = []
      if (!room) why.push(`${taken.length} running or ahead (OYAKATA_HEAVY_MAX=${maxHeavy}, of which checks OYAKATA_E2E_MAX_RUNS=${maxChecks}): ${taken.map((t) => `${t.pid} ${t.label}`).join(', ')}`)
      if (free < minFree) why.push(`${(free / 1024 ** 3).toFixed(1)} GB of memory free, ${(minFree / 1024 ** 3).toFixed(0)} GB wanted (OYAKATA_E2E_MIN_FREE_GB)`)
      console.log(`Waiting for a turn to run ${what} (${Math.round(waited / 60_000)} min so far): ${why.join('; ')}`)
      said += 60_000
    }
    pause(2_000)
  }
  mine.running = true
  write(mine)
  // What this run starts runs within its turn.
  process.env[HELD] = String(process.pid)
}
