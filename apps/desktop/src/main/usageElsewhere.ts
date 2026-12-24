// What the conversations on other machines used, for the usage breakdown. Their records are read
// there, by the worker that reads those here (usageWorker.ts), started by the helper sent with the
// host (its `usage` job in src/host/far.ts); only what was counted comes back: each conversation's ID
// and folder, and its tokens by model and hour. It is counted while the breakdown is open, on the
// machines connected by then: opening it connects to none.
//
// What each machine counted last is kept here with its time, and stands for that machine while it is
// not connected. It goes when no session here is on that machine any more, or when another machine
// answers to its name.

import { readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { parsePlace, type Machine, type UsageMachine } from '@oyakata/core'
import { eachLine, FAR_ANSWER, FAR_CHAT_HOMES, type FarUsageJob } from '../shared/farJobs'
import { machineName } from './farConversations'
import type { FarProgram, FarReady, StartFar } from './farParts'
import type { UsageWorkerReply, UsageWorkerRequest } from './usageBreakdown'
import { conversationsUsed, withoutOldUse, type ConversationUse } from './usageReader'

/** What a machine counted, and when. */
interface Counted {
  at: number
  used: ConversationUse[]
}

/** How long a machine whose breakdown closed has to write down what it counted. */
const STOP_WAIT_MS = 5_000

/** Starts the usage worker on a machine made ready, with the person's environment there. Days start there as they do here. */
export function startFarUsage(start: StartFar, far: Pick<FarReady, 'helper' | 'data'>, env: Record<string, string>): FarProgram {
  const homes = Object.fromEntries(FAR_CHAT_HOMES.flatMap((name) => (env[name] ? [[name, env[name]]] : [])))
  const program = start([...far.helper, 'usage'])
  program.input.on('error', () => {})
  const tell = (line: FarUsageJob | UsageWorkerRequest): void => void program.input.write(`${JSON.stringify(line)}\n`)
  tell({ homes, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  tell({ type: 'read', homes: { claude: [], codex: [], conversations: {} }, file: `${far.data}/usage-by-session.json` })
  tell({ type: 'counted' })
  return program
}

/** Starts it, or null while that machine is not connected. Given by what reaches machines (machineReady.ts). */
let startWorker: (machine: Machine) => FarProgram | null = () => null
export function setStartFarUsage(start: typeof startWorker): void {
  startWorker = start
}

let file = ''
/** By machineName; null until it is first asked for. */
let kept: Map<string, Counted> | null = null
/** The machines the sessions here are on, by those names. */
let machines = new Map<string, Machine>()
/** Those asked since the breakdown opened: the program counting there, or null once it has ended. */
const asked = new Map<string, FarProgram | null>()

export function startUsageElsewhere(at: string): void {
  file = at
  kept = null
}

function counted(): Map<string, Counted> {
  if (kept) return kept
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown; machines?: Record<string, { at?: unknown; used?: unknown }> }
    const known = raw?.version === 1 && raw.machines && typeof raw.machines === 'object' ? Object.entries(raw.machines) : []
    let old = false
    kept = new Map(known.flatMap(([name, c]) => {
      if (typeof c?.at !== 'number') return []
      const all = conversationsUsed(c.used)
      const used = withoutOldUse(all, Date.now())
      old ||= used !== all
      return [[name, { at: c.at, used }] as const]
    }))
    // A machine not connected for long does not count again: what is too old by now goes here.
    if (old) write()
  } catch {
    // None yet, or not readable: counted again.
    kept = new Map()
  }
  return kept
}

/** One write after the other, each of what is kept by then. */
let writing: Promise<void> = Promise.resolve()
function write(): void {
  writing = writing.then(async () => {
    const all = counted()
    if (!all.size) return rm(file, { force: true })
    // For the person's account alone, as what is counted here.
    await writeFile(`${file}.part`, JSON.stringify({ version: 1, machines: Object.fromEntries(all) }), { mode: 0o600 })
    await rename(`${file}.part`, file)
  }).catch((err: unknown) => console.warn('What other machines used was not written down:', err instanceof Error ? err.message : err))
}

function forget(is: (name: string) => boolean): void {
  const gone = [...counted().keys()].filter(is)
  for (const name of gone) counted().delete(name)
  if (gone.length) write()
}

/** The sessions, from the state: what a machine none of them is on had counted goes. */
export function noteUsageMachines(sessions: readonly { cwd?: unknown }[]): void {
  const now = new Map(sessions.flatMap((s) => {
    const machine = typeof s?.cwd === 'string' ? parsePlace(s.cwd)?.machine : null
    return machine ? [[machineName(machine), machine] as const] : []
  }))
  const same = kept && now.size === machines.size && [...now.keys()].every((name) => machines.has(name))
  machines = now
  if (!same) forget((name) => !now.has(name))
}

/** Another machine answers to the name of this one (see machineIdentity.ts). */
export function forgetUsageOn(name: string): void {
  asked.get(name)?.stop()
  asked.delete(name)
  forget((known) => known === name)
}

function countOn(name: string, machine: Machine, done: () => void): void {
  const program = startWorker(machine)
  // Not connected: asked again while the breakdown is open.
  if (!program) return
  asked.set(name, program)
  let wrong = ''
  const end = (why?: string): void => {
    if (asked.get(name) !== program) return
    asked.set(name, null)
    program.stop()
    if (why) console.warn(`What sessions on another machine (${machine.kind}) used was not counted: ${why}`)
  }
  const read = eachLine((line) => {
    // A sign-in script may print words of its own first.
    if (!line.startsWith(FAR_ANSWER) || asked.get(name) !== program) return
    const said = JSON.parse(line.slice(FAR_ANSWER.length)) as UsageWorkerReply
    if (said.type !== 'counted') return
    counted().set(name, { at: Date.now(), used: conversationsUsed(said.used) })
    write()
    end()
    done()
  })
  program.output.on('data', (chunk: Buffer) => {
    try {
      read(chunk)
    } catch (err) {
      end(err instanceof Error ? err.message : String(err))
    }
  })
  program.errors.setEncoding('utf8').on('data', (text: string) => (wrong = (wrong + text).slice(-1000)))
  // For the log: the helper's own words only, as what `ssh` says names the person's machine.
  void program.ended.then(({ code }) => end(/^oyakata: (.*)$/m.exec(wrong)?.[1] ?? `exit code ${code}`))
}

/** The breakdown is open: counts on the machines connected that were not asked since it opened. `done`: one of them has counted. */
export function countUsageElsewhere(done: () => void): void {
  for (const [name, machine] of machines) if (!asked.has(name)) countOn(name, machine, done)
}

/** The breakdown closed: those still counting write down how far they got, and end. */
export function stopUsageElsewhere(): void {
  for (const program of asked.values()) {
    if (!program) continue
    const end = setTimeout(() => program.stop(), STOP_WAIT_MS)
    end.unref()
    program.output.on('data', eachLine((line) => {
      if (!line.startsWith(FAR_ANSWER) || !line.includes('"stopped"')) return
      clearTimeout(end)
      program.stop()
    }))
    program.input.write(`${JSON.stringify({ type: 'stop' } satisfies UsageWorkerRequest)}\n`)
  }
  asked.clear()
}

/** What each machine counted last, by its name. */
export const usedElsewhere = (): Record<string, ConversationUse[]> => Object.fromEntries([...counted()].map(([name, c]) => [name, c.used]))

/** The machines the sessions here are on, and when each counted last: never, for one not connected since. */
export const usageMachines = (): UsageMachine[] =>
  [...machines].map(([name, machine]) => ({ machine, ...(asked.get(name) ? { counting: true as const } : {}), ...(counted().has(name) ? { countedAt: counted().get(name)!.at } : {}) }))

/** The machine `name` is of; it is one the sessions here are on. */
export const usageMachine = (name: string | undefined): Machine | null => (name === undefined ? null : (machines.get(name) ?? null))
