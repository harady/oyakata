// A link of a session on a machine over SSH to a page served there (`http://localhost:3000`): it is
// opened through a port of this computer that leads there, made at the first one opened (see
// farPorts.ts in the main process). Any other link is opened as it is, at once.

import { addressHere, farPortOf } from '@oyakata/core'
import { t } from './i18n'
import { sessionsSource } from './terminalState'

const cwdOf = (sessionId: string): string => sessionsSource().find((s) => s.id === sessionId)?.cwd ?? ''

/** The links being opened: clicked twice, one opens once. Another page by the same port waits for that port. */
const asked = new Set<string>()

/** Opens a session's web link with `open`, by the address it has here. */
export function openFromSession(address: string, sessionId: string, open: (address: string) => void): void {
  const far = farPortOf(address, cwdOf(sessionId))
  if (!far) return open(address)
  const key = `${far.machine} ${address}`
  if (asked.has(key)) return
  asked.add(key)
  void window.oyakata.machinePort(sessionId, address)
    .catch((err: unknown) => ({ ok: false as const, message: String(err) }))
    .then((way) => {
      asked.delete(key)
      if (way.ok) return open(addressHere(address, way.port))
      alert(t('Port {port} of {machine} could not be opened here: {error}', { port: far.port, machine: far.machine, error: t(way.message) }))
    })
}

/** What a link to a page served on another machine leads to, in words; null for any other link. */
export function farLinkText(address: string, sessionId: string): string | null {
  const far = farPortOf(address, cwdOf(sessionId))
  return far && t('Port {port} of {machine}', { port: far.port, machine: far.machine })
}

/**
 * Says when a machine lets a port through no more; answers how to stop. Asked for by the app's window as it
 * starts, not as this is loaded: the phone's page loads it too, before it has a `window.oyakata`.
 */
export const tellRefusedPorts = (): (() => void) =>
  window.oyakata.onMachinePortRefused(({ machine, port }) =>
    alert(t('The SSH server of {machine} does not let port {port} through (AllowTcpForwarding).', { machine, port })))
