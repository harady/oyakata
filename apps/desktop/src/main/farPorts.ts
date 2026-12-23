// A port of this computer that leads to one of a machine reached over SSH, so that a page a session
// serves there opens here. Made only when the person opens such a link (see farPortOf in core).
//
// Each is an `ssh -L` of its own, by the person's own ssh and settings as every connection there. It
// listens on 127.0.0.1 only, so no other computer gets to it, and asks the machine to open nothing.
// (The forwards the person's own settings name for the machine are made with it: see machineArgs.)
// The helper there waits with it until its input ends: this way ssh says when it is through, and
// goes, with all of it there, when the app does, even one that crashed.

import type { Machine } from '@oyakata/core'
import type { PortHere } from '../shared/api'
import { eachLine, FAR_ANSWER } from '../shared/farJobs'
import { machineName } from './farConversations'
import type { MachineCommand } from './machineStart'
import { canBind, reservePreviewPort } from './projectPreviews'

/** Starts the helper's wait there, with this port here leading to that one there. */
export type StartPort = (forward: { here: number; there: number }) => Promise<MachineCommand>

interface Way {
  here: number
  stop: () => void
}

const ways = new Map<string, Promise<Way>>()
/** The port each had last: taken again when it is free, for a page still open at it. */
const before = new Map<string, number>()
/** One lost to another program between the look and ssh's start is looked for anew. */
const TRIES = 3
const START_MS = 40_000
const SAID_CHARS = 4_000
/** What Windows, or a Unix without rights, does not let a person's program listen at. */
const FIRST_FREE_PORT = 1024

const wayName = (machine: Machine, there: number): string => `${machineName(machine)} ${there}`

/** Where to begin to look for a port here: the same number, so that addresses a page names go on working. */
const wanted = (there: number): number => (there < FIRST_FREE_PORT ? there + 8000 : there)

async function make(name: string, there: number, start: StartPort, refused: () => void): Promise<Way> {
  for (let tried = 1; ; tried++) {
    const { port: here, release } = await reservePreviewPort(before.get(name) ?? wanted(there), true)
    try {
      const command = await start({ here, there })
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
      const through = new Promise<boolean>((done) => {
        command.output.on('data', eachLine((line) => line.startsWith(FAR_ANSWER) && done(true)))
        void command.ended.then(() => done(false))
        setTimeout(() => done(false), START_MS).unref()
      })
      if (!(await through)) {
        command.stop()
        const { why } = await Promise.race([command.ended, new Promise<{ why?: string }>((done) => setTimeout(() => done({}), 1_000).unref())])
        throw new Error(why ?? (said.trim() || 'No answer came'))
      }
      // The person's own settings may name forwards too, and one of those may be taken: only ours counts.
      if (!(await canBind(here, '127.0.0.1')) && !new RegExp(`cannot listen to port: ${here}\\b`).test(said)) {
        before.set(name, here)
        void command.ended.then(() => ways.delete(name))
        return { here, stop: () => command.stop() }
      }
      command.stop()
      if (tried === TRIES) throw new Error(said.trim() || `Port ${here} could not be used`)
      before.delete(name)
    } finally {
      release()
    }
  }
}

/** The port here that leads to `there` on `machine`, made unless there is one. `refused`: its SSH server turned out not to let any through. */
export async function portHere(machine: Machine, there: number, start: StartPort, refused: () => void): Promise<PortHere> {
  const name = wayName(machine, there)
  let way = ways.get(name)
  if (!way) {
    way = make(name, there, start, refused)
    ways.set(name, way)
    way.catch(() => ways.get(name) === way && ways.delete(name))
  }
  try {
    return { ok: true, port: (await way).here }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/** Ends those that lead to machines no session is on any more; all of them with none named. */
export function keepPortsTo(machines: ReadonlySet<string> = new Set()): void {
  for (const [name, way] of ways) {
    if (machines.has(name.slice(0, name.lastIndexOf(' ')))) continue
    ways.delete(name)
    void way.then((w) => w.stop(), () => undefined)
  }
}
