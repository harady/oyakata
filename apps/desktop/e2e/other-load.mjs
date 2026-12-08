// How busy the rest of the computer is while the app's weight is measured. A comparison made
// while something else works hard (rendering a video, another check run) says little about the
// two builds, and nothing in the numbers shows it, so perf-compare.mjs records it beside them.
//
// "Other programs" are all processes but this one and what it starts. Windows only: one
// PowerShell stays running and lists every process with the processor time it has used, which
// it can read for other users' processes too.

import { spawn } from 'node:child_process'
import { cpus } from 'node:os'
import { createInterface } from 'node:readline'

/** Other programs using more of the whole computer than this make it busy. */
export const BUSY_PERCENT = 20
/** A run is unreliable when it was busy in more than this share of its samples. */
const BUSY_SHARE = 0.25
const SAMPLE_SECONDS = 5
/** This many quiet samples in a row (30 s) before a run starts. */
const QUIET_SAMPLES = 6
/** No sample for this long: the monitor has stopped working, and nothing waits for it. */
const SILENT_MS = 60_000
/** The service that answers the monitor's own question. */
const OWN_ELSEWHERE = new Set(['wmiprvse.exe'])

const script = (parent) => `
$ErrorActionPreference = 'Stop'
while (Get-Process -Id ${parent} -ErrorAction SilentlyContinue) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,KernelModeTime,UserModeTime
  $rows = foreach ($p in $all) { "$($p.ProcessId),$($p.ParentProcessId),$($p.KernelModeTime + $p.UserModeTime),$($p.Name)" }
  [Console]::Out.WriteLine("$([DateTime]::UtcNow.Ticks)|" + ($rows -join '|'))
  Start-Sleep -Seconds ${SAMPLE_SECONDS}
}`

/** A line of the monitor: the time, then each process (times in units of 100 ns). */
export function parseSnapshot(line) {
  const [at, ...rows] = line.trim().split('|')
  const processes = rows.map((row) => {
    const [pid, ppid, cpu, ...name] = row.split(',')
    return { pid: Number(pid), ppid: Number(ppid), cpu: Number(cpu), name: name.join(',') }
  })
  return { at: Number(at), processes }
}

/**
 * The share of the whole computer that other programs used between two snapshots, and the one
 * that used most. `ours` holds the IDs of this program's processes and grows with those they
 * start. A process that ended between the two is not counted.
 */
export function otherUse(before, after, ours, cores) {
  for (let found = true; found; ) {
    found = false
    for (const { pid, ppid } of after.processes) {
      if (!ours.has(pid) && ours.has(ppid)) {
        ours.add(pid)
        found = true
      }
    }
  }
  const elapsed = (after.at - before.at) * cores
  const earlier = new Map(before.processes.map((p) => [p.pid, p]))
  const byName = new Map()
  let used = 0
  for (const { pid, name, cpu } of after.processes) {
    // Process 0 is the idle time.
    if (pid === 0 || ours.has(pid) || OWN_ELSEWHERE.has(name.toLowerCase())) continue
    const was = earlier.get(pid)
    // The same ID with another name, or less time than before, is a new process.
    const spent = was && was.name === name && cpu >= was.cpu ? cpu - was.cpu : cpu
    used += spent
    byName.set(name, (byName.get(name) ?? 0) + spent)
  }
  const share = (time) => (elapsed > 0 ? (time * 100) / elapsed : 0)
  const [name, time] = [...byName].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return { other: share(used), top: { name, percent: share(time) } }
}

/** What a run's samples say; null when there are none. */
export function summarizeLoad(samples) {
  if (!samples.length) return null
  const sorted = samples.map((s) => s.other).sort((a, b) => a - b)
  const middle = (xs) => (xs[Math.floor((xs.length - 1) / 2)] + xs[Math.floor(xs.length / 2)]) / 2
  const top = samples.reduce((most, s) => (s.top.percent > most.percent ? s.top : most), { name: '', percent: 0 })
  return {
    whole: middle(samples.map((s) => s.whole).sort((a, b) => a - b)),
    other: middle(sorted),
    max: sorted.at(-1),
    top,
    busy: sorted.filter((value) => value > BUSY_PERCENT).length > samples.length * BUSY_SHARE,
  }
}

const processorTimes = () =>
  cpus().reduce(
    (sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + times.user + times.nice + times.sys + times.idle + times.irq }),
    { idle: 0, all: 0 },
  )

/** Starts watching; null where it cannot. `stop` ends it. */
export function watchOtherLoad() {
  if (process.platform !== 'win32') return null
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script(process.pid)], {
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  })
  const ours = new Set([process.pid])
  const listeners = new Set()
  let gone = false
  let previous
  let times = processorTimes()
  const lose = () => {
    gone = true
    for (const listener of listeners) listener(null)
  }
  child.on('error', lose)
  child.on('close', lose)
  createInterface({ input: child.stdout }).on('line', (line) => {
    const snapshot = parseSnapshot(line)
    const now = processorTimes()
    const all = now.all - times.all
    const whole = all > 0 ? ((all - (now.idle - times.idle)) * 100) / all : 0
    times = now
    if (previous) {
      const sample = { whole, ...otherUse(previous, snapshot, ours, cpus().length) }
      for (const listener of listeners) listener(sample)
    }
    previous = snapshot
  })
  process.on('exit', () => child.kill())

  return {
    /** Collects the samples from now until the returned function is called, which sums them up. */
    record() {
      const samples = []
      const listener = (sample) => sample && samples.push(sample)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        return summarizeLoad(samples)
      }
    },
    /** Waits for other programs to be quiet, for at most `ms`. True if they became so. */
    quiet(ms) {
      if (gone) return Promise.resolve(false)
      return new Promise((done) => {
        let calm = 0
        let silence
        const end = (result) => {
          listeners.delete(listener)
          clearTimeout(limit)
          clearTimeout(silence)
          done(result)
        }
        const awaitNext = () => {
          clearTimeout(silence)
          silence = setTimeout(() => end(false), SILENT_MS)
        }
        const listener = (sample) => {
          if (!sample) return end(false)
          awaitNext()
          calm = sample.other <= BUSY_PERCENT ? calm + 1 : 0
          if (calm >= QUIET_SAMPLES) end(true)
        }
        const limit = setTimeout(() => end(false), ms)
        listeners.add(listener)
        awaitNext()
      })
    },
    stop() {
      child.kill()
    },
  }
}
