// Waiting for a turn before the checks start, so that runs from several working copies on one
// computer do not pile up and run it out of memory (a run that does fails on its own, and makes
// the others fail too).
//
// Each run of the checks holds a ticket: a small file in `<temp>/oyakata-e2e-turns/`, named for
// its process ID. A run starts when fewer than OYAKATA_E2E_MAX_RUNS runs (2 by default) are
// running or waiting ahead of it, and at least OYAKATA_E2E_MIN_FREE_GB of memory (8 by default)
// is free (a quarter of all the memory, on a computer with less than 32 GB). Until then it
// waits, saying so once a minute, for up to OYAKATA_E2E_WAIT_MIN minutes (60 by default), and
// then gives up. The ticket goes when the run ends, however it ends; the
// ticket of a run that has gone (killed outright) is cleared by the next one that looks.
//
// - OYAKATA_E2E_FIRST=1: this run goes ahead of those waiting without it (not of those running).
//   For the run that has to finish first, as the checks before a release.
// - OYAKATA_E2E_TURN=0: no waiting (a computer that runs nothing else).
//
// `run-all.mjs` takes one turn for all its checks, and its checks run within it. A check run on
// its own (`node e2e/<name>.e2e.mjs`) takes its own turn, through tempFolder (testData.mjs).

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freemem, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'

const DIR = join(tmpdir(), 'oyakata-e2e-turns')
/** Set for the checks a run starts: their turn is that run's. */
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

const ticketFile = (pid) => join(DIR, `${pid}.json`)

/** The tickets of runs still there; those of runs that have gone are removed. */
function tickets() {
  let names = []
  try {
    names = readdirSync(DIR)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const file = join(DIR, name)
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
    out.push(t)
  }
  return out
}

/** Whether ticket a waits ahead of ticket b: those going first, then the earlier, then the lower ID. */
const ahead = (a, b) => (a.first !== b.first ? a.first : a.since !== b.since ? a.since < b.since : a.pid < b.pid)

let mine = null

function write(ticket) {
  mkdirSync(DIR, { recursive: true })
  writeFileSync(ticketFile(ticket.pid), JSON.stringify(ticket))
}

function giveBack() {
  if (mine) rmSync(ticketFile(mine.pid), { force: true })
  mine = null
}

/**
 * Waits until this process may run checks, then holds its turn until it exits. Does nothing in a
 * check started by a run that holds the turn, or when turns are off. `label` says what runs.
 */
export function takeTurn(label) {
  if (mine || process.env[HELD] || process.env.OYAKATA_E2E_TURN === '0') return
  const maxRuns = number('OYAKATA_E2E_MAX_RUNS', 2)
  // 8 GB, or a quarter of the memory on a computer with less than 32 GB.
  const minFree = number('OYAKATA_E2E_MIN_FREE_GB', Math.min(8, totalmem() / 4 / 1024 ** 3)) * 1024 ** 3
  const limit = number('OYAKATA_E2E_WAIT_MIN', 60) * 60_000
  mine = { pid: process.pid, since: Date.now(), first: process.env.OYAKATA_E2E_FIRST === '1', running: false, label }
  write(mine)
  process.on('exit', giveBack)
  const started = Date.now()
  let said = 0
  for (;;) {
    const others = tickets().filter((t) => t.pid !== process.pid)
    const running = others.filter((t) => t.running)
    const waitingAhead = others.filter((t) => !t.running && ahead(t, mine))
    const free = freemem()
    const room = running.length + waitingAhead.length < maxRuns
    if (room && free >= minFree) break
    const waited = Date.now() - started
    if (waited > limit) {
      giveBack()
      console.error(`Gave up waiting for a turn to run the checks after ${Math.round(waited / 60_000)} min (OYAKATA_E2E_WAIT_MIN).`)
      process.exit(3)
    }
    if (waited >= said) {
      const why = []
      if (!room) why.push(`${running.length} running and ${waitingAhead.length} waiting ahead (OYAKATA_E2E_MAX_RUNS=${maxRuns}): ${[...running, ...waitingAhead].map((t) => `${t.pid} ${t.label}`).join(', ')}`)
      if (free < minFree) why.push(`${(free / 1024 ** 3).toFixed(1)} GB of memory free, ${(minFree / 1024 ** 3).toFixed(0)} GB wanted (OYAKATA_E2E_MIN_FREE_GB)`)
      console.log(`Waiting for a turn to run the checks (${Math.round(waited / 60_000)} min so far): ${why.join('; ')}`)
      said += 60_000
    }
    pause(2_000)
  }
  mine.running = true
  write(mine)
  // The checks this run starts run within its turn.
  process.env[HELD] = String(process.pid)
}
