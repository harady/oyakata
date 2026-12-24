// How farSessionFolder.ts asks a machine: over the same connection its sessions use.

import { hasLaunchOptions, parseState, whyUnreachedLine } from '@oyakata/core'
import { appState } from './appState'
import { FarError } from './farParts'
import { farFolders } from './farSession'
import { workedOnMachine, type FarFolderParts } from './farSessionFolder'
import { agentOn } from './ipc/machinesIpc'
import { machineName } from './farConversations'
import { timesReplaced, workedOnNow } from './machineIdentity'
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
    if (!reached.ok) return { problem: reached.replacing ? 'sessions' : 'other', message: reached.error }
    // Another may have taken the name: what is read of it below is of the one that answers now.
    return (await machineSaidWho(machineName(machine))) ? null : { problem: 'other', message: 'it did not say which machine it is' }
  },
  folders: async (machine, path) => farFolders((command) => startOn(machine, command), await machineParts(machine), path),
  // A shell is always there, and a terminal-only agent is not looked for: its terminal says so.
  agent: async (machine, vendor) => (hasLaunchOptions(vendor) ? agentOn(machine, vendor, false) : 'unknown'),
  known: (place) => {
    const state = parseState(appState())
    return !!state && workedOnMachine(state, place, workedOnNow)
  },
  replaced: (machine) => timesReplaced(machineName(machine)),
}

/**
 * The same for a run nobody is there for: the person trusts the folder on that machine, before
 * anything there is read. What ssh said is cut to one line, as it is kept in a history.
 */
export const askedForRun = (trusts: (folder: string) => boolean): FarFolderParts => ({
  ...askedOfMachine,
  reach: async (machine) => {
    const no = await askedOfMachine.reach(machine)
    return no && { ...no, message: whyUnreachedLine(no.message) }
  },
  trusts,
})
