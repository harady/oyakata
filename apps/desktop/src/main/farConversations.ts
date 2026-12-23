// Which machine a conversation is on, by its ID: the folder of its session says so (see core's
// place.ts). One not named here is on this computer, as every conversation was before.

import { machineKey, parsePlace, type Machine } from '@oyakata/core'

export type { Machine }

/** A machine as the app's own tables name it: `wsl:<name>` or `ssh:<name>`, as machineKey says of a place on it. */
export const machineName = (machine: Machine): string => `${machine.kind}:${machine.name}`

/** The machines the sessions are on, by those names. */
export function machinesOf(sessions: readonly { cwd?: unknown }[]): Set<string> {
  const machines = sessions.flatMap((s) => (typeof s?.cwd === 'string' && parsePlace(s.cwd)?.machine) || [])
  return new Set(machines.map(machineName))
}

let conversations = new Map<string, Machine>()

/** The conversations of other machines' sessions, from the state. */
export function noteFarConversations(sessions: readonly { cwd?: unknown; vendorSessionId?: unknown }[]): void {
  const next = new Map<string, Machine>()
  for (const s of sessions) {
    const machine = typeof s?.vendorSessionId === 'string' && typeof s.cwd === 'string' ? parsePlace(s.cwd)?.machine : null
    if (machine) next.set(s.vendorSessionId as string, machine)
  }
  conversations = next
}

/** The machine a conversation is on; null for this computer. `folder`: its session's, when known, which says it first. */
export function machineOfConversation(vendorSessionId: string, folder?: string): Machine | null {
  if (folder && machineKey(folder) !== 'local') return parsePlace(folder)?.machine ?? null
  return conversations.get(vendorSessionId) ?? null
}
