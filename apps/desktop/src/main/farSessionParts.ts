// How farSessionFolder.ts asks a machine: over the same connection its sessions use.

import { hasLaunchOptions, whyUnreachedLine } from '@oyakata/core'
import { FarError } from './farParts'
import { farFolders } from './farSession'
import type { FarFolderParts } from './farSessionFolder'
import { agentOn } from './ipc/machinesIpc'
import { machineName } from './farConversations'
import { machineParts, machineSaidWho, readyMachine } from './machineReady'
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

/**
 * The same for a run nobody is there for: the machine has said which one it is, and the person trusts the
 * folder on it, before anything there is read. What ssh said is cut to one line, as it is kept in a history.
 */
export const askedForRun = (trusts: (folder: string) => boolean): FarFolderParts => ({
  ...askedOfMachine,
  reach: async (machine) => {
    const no = await askedOfMachine.reach(machine)
    if (no) return { ...no, message: whyUnreachedLine(no.message) }
    return (await machineSaidWho(machineName(machine))) ? null : { problem: 'other', message: 'it did not say which machine it is' }
  },
  trusts,
})
