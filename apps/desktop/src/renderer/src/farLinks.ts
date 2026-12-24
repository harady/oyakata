// A link of a session on a machine over SSH to a page served there (`http://localhost:3000`): it is
// opened through a port of this computer that leads there, made at the first one opened (see
// farPorts.ts in the main process). A page to sign in at that sends the browser back to a command on
// that machine is opened once the way back is there (see signInReturns.ts). Any other link is opened
// as it is, at once.

import { addressHere, farPortOf, returnPortOf } from '@oyakata/core'
import { t } from './i18n'
import { sessionsSource } from './terminalState'

const cwdOf = (sessionId: string): string => sessionsSource().find((s) => s.id === sessionId)?.cwd ?? ''

/** The links being opened: clicked twice, one opens once. Another page by the same port waits for that port. */
const asked = new Set<string>()

/** Opens a session's web link with `open`, by the address it has here. */
export function openFromSession(address: string, sessionId: string, open: (address: string) => void): void {
  const back = returnPortOf(address, cwdOf(sessionId))
  if (back) return openSignIn(address, sessionId, back, open)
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

function openSignIn(address: string, sessionId: string, back: { machine: string; port: number }, open: (address: string) => void): void {
  const key = `${back.machine} ${address}`
  if (asked.has(key)) return
  asked.add(key)
  void window.oyakata.signInReturn(sessionId, address)
    .catch((err: unknown) => ({ error: String(err) }))
    .then((way) => {
      asked.delete(key)
      if (way === 'ready' || way === 'none') return open(address)
      if (way === 'in-use') return alert(t('The page was not opened. Signing in returns to port {port} of {machine}, and that port is in use on this computer. Quit the app that uses it, then open the page again.', back))
      alert(t('Port {port} of {machine} could not be opened here: {error}', { ...back, error: t(way.error) }))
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
