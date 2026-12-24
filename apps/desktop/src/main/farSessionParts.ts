// How farSessionFolder.ts asks a machine: over the same connection its sessions use.

import { hasLaunchOptions } from '@oyakata/core'
import { FarError } from './farParts'
import { farFolders } from './farSession'
import type { FarFolderParts } from './farSessionFolder'
import { agentOn } from './ipc/machinesIpc'
import { machineParts, readyMachine } from './machineReady'
import { startOn } from './machineStart'

export const askedOfMachine: FarFolderParts = {
  reach: async (machine) => {
    try {
      await machineParts(machine, { agreed: false })
    } catch (err) {
      return { problem: err instanceof FarError && err.problem === 'first' ? 'first' : 'other', message: err instanceof Error ? err.message : String(err) }
    }
    const reached = await readyMachine(machine)
    return reached.ok ? null : { problem: reached.replacing ? 'sessions' : 'other', message: reached.error }
  },
  folders: async (machine, path) => farFolders((command) => startOn(machine, command), await machineParts(machine), path),
  // A shell is always there, and a terminal-only agent is not looked for: its terminal says so.
  agent: async (machine, vendor) => (hasLaunchOptions(vendor) ? agentOn(machine, vendor, false) : 'unknown'),
}
