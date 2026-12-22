// Another machine made ready for sessions: what its host needs sent there (see farParts.ts), then
// the host there reached (see connectToMachine in sessionHost.ts). Once for each machine while the
// app runs: what was sent stays there, and a connection lost is made again with the same command.

import { app, net } from 'electron'
import { join } from 'node:path'
import { FarError, farId, prepareFar, type FarProgress, type FarReady } from './farParts'
import { startOn, type Machine } from './machineStart'
import { connectToMachine, type MachineReached } from './sessionHost'

const ready = new Map<string, Promise<FarReady>>()
/** Those that have all they need, as far as this run of the app knows. */
const have = new Set<string>()

/** Whether a machine was made ready since the app started: what is asked of it then connects to no new one. */
export const partsReady = (machine: Machine): boolean => have.has(`${machine.kind}:${machine.name}`)

/**
 * Its parts, sent once; asked again after it failed. `agreed` false: nothing is put on one that has
 * none yet (see prepareFar). `progress` tells of this sending only, not of one that runs already.
 */
export function machineParts(machine: Machine, o: { agreed?: boolean; progress?: FarProgress } = {}): Promise<FarReady> {
  const key = `${machine.kind}:${machine.name}`
  const known = ready.get(key)
  if (known) return known
  const asked = prepareFar({
    start: (command) => startOn(machine, command),
    scripts: __dirname,
    ptyDir: join(__dirname, 'far', 'node-pty'),
    cache: join(app.getPath('userData'), 'far-node'),
    get: (url, signal) => net.fetch(url, { signal }),
    id: farId(app.getPath('userData')),
    ...o,
  })
  ready.set(key, asked)
  asked.then(
    () => have.add(key),
    () => ready.get(key) === asked && ready.delete(key),
  )
  return asked
}

/**
 * The host on `machine`, made ready and reached. `replace`: a host there of an earlier version, with
 * sessions running, is replaced all the same (they end with it); else the answer says why and how many.
 */
export async function readyMachine(machine: Machine, replace = false): Promise<MachineReached> {
  let far: FarReady
  try {
    far = await machineParts(machine)
  } catch (e) {
    return { ok: false, error: e instanceof FarError || e instanceof Error ? e.message : String(e) }
  }
  return connectToMachine(machine, far.connect, { fingerprint: far.fingerprint, replace })
}
