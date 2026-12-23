// Which machine a conversation is on, by its ID: the folder of its session says so (see core's
// place.ts). One not named here is on this computer, as every conversation was before.

import { isCarriedRecord, machineKey, parsePlace, type Machine } from '@oyakata/core'

export type { Machine }

/** A machine as the app's own tables name it: `wsl:<name>` or `ssh:<name>`, as machineKey says of a place on it. */
export const machineName = (machine: Machine): string => `${machine.kind}:${machine.name}`

/** The machines the sessions are on, by those names. */
export function machinesOf(sessions: readonly { cwd?: unknown }[]): Set<string> {
  const machines = sessions.flatMap((s) => (typeof s?.cwd === 'string' && parsePlace(s.cwd)?.machine) || [])
  return new Set(machines.map(machineName))
}

let conversations = new Map<string, Machine>()
/** By machineName: the file each conversation carried there is in, by its ID (see Session.carried in core). */
let carried: Record<string, Record<string, string>> = {}
const listeners: (() => void)[] = []

export const carriedOn = (machine: Machine): Record<string, string> => carried[machineName(machine)] ?? {}
export function onCarried(listener: () => void): void {
  listeners.push(listener)
}

/** The conversations of other machines' sessions, from the state. */
export function noteFarConversations(sessions: readonly { cwd?: unknown; vendorSessionId?: unknown; carried?: unknown }[]): void {
  const next = new Map<string, Machine>()
  const records: typeof carried = {}
  for (const s of sessions) {
    const machine = typeof s?.vendorSessionId === 'string' && typeof s.cwd === 'string' ? parsePlace(s.cwd)?.machine : null
    if (!machine) continue
    next.set(s.vendorSessionId as string, machine)
    if (isCarriedRecord(s.carried)) (records[machineName(machine)] ??= {})[s.vendorSessionId as string] = s.carried
  }
  conversations = next
  if (JSON.stringify(records) === JSON.stringify(carried)) return
  carried = records
  for (const listener of listeners) listener()
}

/** The machine a conversation is on; null for this computer. `folder`: its session's, when known, which says it first. */
export function machineOfConversation(vendorSessionId: string, folder?: string): Machine | null {
  if (folder && machineKey(folder) !== 'local') return parsePlace(folder)?.machine ?? null
  return conversations.get(vendorSessionId) ?? null
}
