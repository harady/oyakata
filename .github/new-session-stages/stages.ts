// For a measurement only: notes how long each step the main process may stand still in took, with
// when it began (milliseconds of the clock), and each time its loop stood still.

import childProcess from 'node:child_process'
import fs from 'node:fs'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { ipcMain } from 'electron'

/** `[step, began, took]`. The loop standing still is `stood`, with the CPU time used meanwhile; a call that only waits ends in ` (waited)`. */
type Stage = [string, number, number]
const stages: Stage[] = []
;(globalThis as unknown as { stages: Stage[] }).stages = stages
const note = (step: string, began: number, took = performance.now() - began): void => {
  if (stages.length < 20_000) stages.push([step, Math.round(performance.timeOrigin + began), Math.round(took)])
}

type Fn = (this: unknown, ...args: never[]) => unknown
/** Times each call of a function, and notes those that took `least` or more. */
function time(of: object, name: string, least: number): void {
  const held = of as Record<string, Fn>
  const was = held[name]!
  const timed = function (this: unknown, ...args: never[]): unknown {
    const began = performance.now()
    try {
      return was.apply(this, args)
    } finally {
      if (performance.now() - began >= least) note(`${name} ${String(args[0]).split(/[\\/]/).at(-1)?.slice(0, 40) ?? ''}`, began)
    }
  }
  // With what the function carries, hidden properties included (promisify goes by one).
  const { prototype: _, ...carried } = Object.getOwnPropertyDescriptors(was)
  held[name] = Object.defineProperties(timed, carried)
}
for (const name of ['spawn', 'fork', 'execFile', 'spawnSync', 'execFileSync']) time(childProcess, name, 0)
for (const name of ['openSync', 'readFileSync', 'writeFileSync', 'appendFileSync', 'renameSync', 'copyFileSync', 'rmSync', 'unlinkSync', 'mkdirSync', 'readdirSync', 'statSync', 'existsSync', 'realpathSync']) time(fs, name, 10)

const ASKED = new Set(['agent:missing', 'agent:check', 'agent:default-permission', 'terminal:trust', 'worktree:of', 'pty:spawn', 'host:adoptable'])
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) =>
  handle(channel, async (event, ...args) => {
    const began = performance.now()
    try {
      return await listener(event, ...args)
    } finally {
      if (ASKED.has(channel) || performance.now() - began > 200) note(`${channel} (waited)`, began)
    }
  })

new PerformanceObserver((list) => {
  for (const e of list.getEntries()) if (e.duration >= 10) note('gc', e.startTime, e.duration)
}).observe({ entryTypes: ['gc'] })

let last = performance.now()
let cpu = process.cpuUsage()
setInterval(() => {
  const used = process.cpuUsage(cpu)
  if (performance.now() - last > 50) note(`stood cpu=${Math.round((used.user + used.system) / 1000)}`, last)
  last = performance.now()
  cpu = process.cpuUsage()
}, 10).unref()
