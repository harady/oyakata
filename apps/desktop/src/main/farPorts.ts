// A port of this computer that leads to one of a machine reached over SSH, so that a page a session
// serves there opens here. Made only when the person opens such a link (see farPortOf in core).
//
// Each is an `ssh -L` of its own, by the person's own ssh and settings as every connection there. It
// listens on 127.0.0.1 only, so no other computer gets to it, and asks the machine to open nothing.
// (The forwards the person's own settings name for the machine are made with it: see machineArgs.)
//
// It leads to the address the server there answers at, asked first: Windows' SSH server takes
// `localhost` for `::1` alone, and never gets to one that listens at 127.0.0.1 only.
//
// The helper there waits with it until its input ends: this way ssh says when it is through, and it
// goes with the app, even one that crashed. (ssh stays as long as a page is still connected by it.)

import type { Machine } from '@oyakata/core'
import type { PortHere } from '../shared/api'
import { eachLine, FAR_ANSWER } from '../shared/farJobs'
import { machineName } from './farConversations'
import type { Forward, MachineCommand } from './machineStart'
import { canBind, reservePreviewPort } from './projectPreviews'

/** What is done on the machine for a port. */
export interface PortThere {
  /** The address a server answers at there, by that port; null when none does. */
  find(there: number): Promise<string | null>
  /** Starts the helper's `wait` there, with a port here leading to it. */
  lead(forward: Forward): Promise<MachineCommand>
}

interface Way {
  here: number
  /** Whether a server still answers where it leads: started again, one may listen at another address. */
  leads(): Promise<boolean>
  stop(): Promise<unknown>
  /** Its connection ended, by itself or stopped. */
  ended: Promise<unknown>
}

const ways = new Map<string, Promise<Way>>()
/** The port each had last: taken again when it is free, for a page still open at it. */
const before = new Map<string, number>()
/** One lost to another program between the look and ssh's start is looked for anew. */
const TRIES = 3
const START_MS = 40_000
const ASK_MS = 6_000
const SAID_CHARS = 4_000
/** What Windows, or a Unix without rights, does not let a person's program listen at. */
const FIRST_FREE_PORT = 1024

const wayName = (machine: Machine, there: number): string => `${machineName(machine)} ${there}`

/** Where to begin to look for a port here: the same number, so that addresses a page names go on working. */
const wanted = (there: number): number => (there < FIRST_FREE_PORT ? there + 8000 : there)

/** The helper's next answer; null when it ends, or gives none in time. */
function answers(command: MachineCommand): (ms: number) => Promise<unknown> {
  let heard: ((value: unknown) => void) | null = null
  command.output.on('data', eachLine((line) => {
    if (!line.startsWith(FAR_ANSWER)) return
    let value: unknown = null
    try {
      value = JSON.parse(line.slice(FAR_ANSWER.length))
    } catch {
      // Cut short, say: taken for no answer.
    }
    heard?.(value)
  }))
  void command.ended.then(() => heard?.(null))
  return (ms) => new Promise((done) => {
    const timer = setTimeout(() => heard?.(null), ms)
    heard = (value) => {
      heard = null
      clearTimeout(timer)
      done(value)
    }
  })
}

async function make(name: string, there: number, on: PortThere, refused: () => void): Promise<Way> {
  const at = await on.find(there)
  if (!at) throw new Error('No server answers at it there')
  for (let tried = 1; ; tried++) {
    const { port: here, release } = await reservePreviewPort(before.get(name) ?? wanted(there), true)
    try {
      const command = await on.lead({ here, there, at })
      let over = false
      void command.ended.then(() => (over = true))
      command.input.on('error', () => undefined)
      let said = ''
      let told = false
      command.errors.on('data', (piece: Buffer) => {
        said = (said + piece.toString()).slice(-SAID_CHARS)
        // Said at the first page asked for, not at the start: `AllowTcpForwarding no`.
        if (!told && /open failed: administratively prohibited/.test(said)) {
          told = true
          command.stop()
          refused()
        }
      })
      const answer = answers(command)
      if ((await answer(START_MS)) !== true) {
        command.stop()
        const { why } = await Promise.race([command.ended, new Promise<{ why?: string }>((done) => setTimeout(() => done({}), 1_000).unref())])
        throw new Error(why ?? (said.trim() || 'No answer came'))
      }
      // The person's own settings may name forwards too, and one of those may be taken: only ours counts.
      if (!(await canBind(here, '127.0.0.1')) && !new RegExp(`cannot listen to port: ${here}\\b`).test(said)) {
        before.set(name, here)
        return {
          here,
          leads: async () => {
            if (over) return false
            const still = answer(ASK_MS)
            command.input.write('\n')
            return (await still) === true
          },
          stop: () => {
            command.stop()
            return command.ended
          },
          ended: command.ended,
        }
      }
      command.stop()
      if (tried === TRIES) throw new Error(said.trim() || `Port ${here} could not be used`)
      before.delete(name)
    } finally {
      release()
    }
  }
}

/** The port here that leads to `there` on `machine`, made unless there is one that does. `refused`: its SSH server turned out not to let any through. */
export async function portHere(machine: Machine, there: number, on: PortThere, refused: () => void): Promise<PortHere> {
  const name = wayName(machine, there)
  const last = ways.get(name)
  // Asked again while one is made or looked at, it waits for that one.
  const way = (async () => {
    const had = await last?.catch(() => null)
    if (had && (await had.leads())) return had
    await had?.stop()
    return make(name, there, on, refused)
  })()
  ways.set(name, way)
  try {
    return { ok: true, port: (await way).here }
  } catch (err) {
    if (ways.get(name) === way) ways.delete(name)
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/** A port here that leads to one there for one use of its own, which ends it. */
export type OwnPort = Pick<Way, 'here' | 'stop' | 'ended'>

/** Makes one, beside those of portHere and never one of them; throws what there is to say when it cannot. */
export async function ownPort(machine: Machine, there: number, on: PortThere, refused: () => void): Promise<OwnPort> {
  const name = `${wayName(machine, there)} own`
  try {
    return await make(name, there, on, refused)
  } finally {
    before.delete(name)
  }
}

/** Whether a page opened before has the same number here lead to that port. */
export async function leadsAlready(machine: Machine, there: number): Promise<boolean> {
  const way = await ways.get(wayName(machine, there))?.catch(() => null)
  return way?.here === there && (await way.leads())
}

/** Ends those that lead to machines no session is on any more; all of them with none named. */
export function keepPortsTo(machines: ReadonlySet<string> = new Set()): void {
  for (const [name, way] of ways) {
    if (machines.has(name.slice(0, name.lastIndexOf(' ')))) continue
    ways.delete(name)
    void way.then((w) => w.stop(), () => undefined)
  }
}
