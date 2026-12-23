// Another machine made ready for sessions: what its host needs sent there (see farParts.ts), then
// the host there reached (see connectToMachine in sessionHost.ts). Once for each machine while the
// app runs: what was sent stays there, and a connection lost is made again with the same command.

import { app, net } from 'electron'
import { join } from 'node:path'
import { FarError, farId, prepareFar, type FarReady } from './farParts'
import { startOn, type Machine } from './machineStart'
import { connectToMachine, type MachineReached } from './sessionHost'

const ready = new Map<string, Promise<FarReady>>()

/** Sent once; asked again after it failed. */
function prepared(machine: Machine): Promise<FarReady> {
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
  })
  ready.set(key, asked)
  asked.catch(() => {
    if (ready.get(key) === asked) ready.delete(key)
  })
  return asked
}

/**
 * The host on `machine`, made ready and reached. `replace`: a host there of an earlier version, with
 * sessions running, is replaced all the same (they end with it); else the answer says why and how many.
 */
export async function readyMachine(machine: Machine, replace = false): Promise<MachineReached> {
  let far: FarReady
  try {
    far = await prepared(machine)
  } catch (e) {
    return { ok: false, error: e instanceof FarError || e instanceof Error ? e.message : String(e) }
  }
  return connectToMachine(machine, far.connect, { fingerprint: far.fingerprint, replace })
}
