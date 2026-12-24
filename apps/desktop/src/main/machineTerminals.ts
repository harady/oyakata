// Which of the terminals another machine's host says it runs are taken up here.

import { isOnMachine, machineKey, type Session } from '@oyakata/core'
import type { HostTerminal } from '../shared/hostProtocol'

/**
 * Those of `machine` (its machineKey), but for the ones of a session this app has somewhere else: moved
 * away from there, or never there. One the app does not know stays, to be ended there (see keepOnlyOnMachine).
 */
export function terminalsOn(machine: string, terminals: readonly HostTerminal[], sessions: readonly Pick<Session, 'id' | 'cwd'>[]): HostTerminal[] {
  const elsewhere = new Set(sessions.flatMap(({ id, cwd }) => (machineKey(cwd) && !isOnMachine(cwd, machine) ? [id] : [])))
  return terminals.filter((t) => !elsewhere.has(t?.id))
}
