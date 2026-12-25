// The sessions whose connection to their machine went, and whether it is being made again (see the main process's
// machineBack.ts), as the app says, or the computer to a phone. One being reconnected has not ended.

import { useSyncExternalStore } from 'react'
import type { CutSession, NotReconnected } from '../../shared/api'
import { t } from './i18n'
import { createListeners } from './listeners'

let cut: Readonly<Record<string, CutSession>> = {}
const { subscribe, tell } = createListeners()

export function setReconnecting(sessions: Readonly<Record<string, CutSession>>): void {
  if (JSON.stringify(sessions) === JSON.stringify(cut)) return
  cut = sessions
  tell()
}

/** The machine a session is being reconnected to, if it is. */
export const reconnectingTo = (sessionId: string): string | undefined => (cut[sessionId]?.left ? undefined : cut[sessionId]?.machine)

export const reconnectingIds = (): string[] => Object.keys(cut).filter((id) => !cut[id]?.left)

/** Why a session's connection is not made again by itself, where that is known. */
export const notReconnectedWhy = (sessionId: string): NotReconnected | undefined => cut[sessionId]?.left

/** Sessions of an earlier run of the app whose machine is being connected to for a while already. Nothing of theirs was cut: only said. */
const awaited = new Set<string>()

export function setAwaited(sessionId: string, on: boolean): void {
  if (awaited.has(sessionId) === on) return
  if (on) awaited.add(sessionId)
  else awaited.delete(sessionId)
  tell()
}

/** A machine reached sooner than this is not said to be connected to. */
const SAY_AFTER_MS = 2_000

/**
 * Waits for a start on another machine, and says that it is being connected to for as long as that is what is
 * waited for: not when it is `connected` already. What `say` gives back takes it away again, before the start is answered.
 */
export async function sayingReconnecting<T>(started: Promise<T>, connected: () => Promise<boolean>, say: () => () => void, after = SAY_AFTER_MS): Promise<T> {
  let over = false
  let unsay: (() => void) | undefined
  const timer = setTimeout(async () => {
    if (!(await connected().catch(() => true)) && !over) unsay = say()
  }, after)
  try {
    return await started
  } finally {
    over = true
    clearTimeout(timer)
    unsay?.()
  }
}

/** Whether a session reads as reconnecting: its connection went, or is made again after the app was closed. */
export const readsReconnecting = (sessionId: string): boolean => awaited.has(sessionId) || reconnectingTo(sessionId) !== undefined

export const useReadsReconnecting = (sessionId: string): boolean => useSyncExternalStore(subscribe, () => readsReconnecting(sessionId))

export function useReconnecting(sessionId: string): string | undefined {
  return useSyncExternalStore(subscribe, () => reconnectingTo(sessionId))
}

export const reconnectingWords = (machine: string): string => t('The connection to {machine} was lost. Reconnecting…', { machine })

const WHY_LEFT: Record<NotReconnected, string> = {
  jump: 'Oyakata does not reconnect by itself through a jump host (ProxyJump).',
  proxy: 'Oyakata does not reconnect by itself through a ProxyCommand.',
  agent: 'Oyakata does not reconnect by itself with an IdentityAgent.',
  key: 'Oyakata does not reconnect by itself with a security key.',
  wsl: 'Oyakata does not reconnect to WSL by itself.',
  'given-up': 'It could not be reached for 10 minutes, so Oyakata stopped trying.',
  'sign-in': 'The machine did not accept the key or password, so Oyakata stopped trying. Check them, then press Restart.',
  'host-key': 'The machine’s host key has changed, so Oyakata stopped trying. Make sure it is the right machine and update its old key in known_hosts, then press Restart.',
}

/** Until the person has put it right, Restart is turned away as well: these say what to do first. */
const FIRST_PUT_RIGHT: readonly NotReconnected[] = ['sign-in', 'host-key']

/** What a session says that is left to the person: Restart connects again. */
export const connectionLostWords = (machine: string, why?: NotReconnected): string =>
  why && FIRST_PUT_RIGHT.includes(why) ? t('The connection to {machine} was lost. {why}', { machine, why: t(WHY_LEFT[why]) })
    : why ? t('The connection to {machine} was lost. {why} Restart connects again.', { machine, why: t(WHY_LEFT[why]) })
    : t('The connection to {machine} was lost. Restart connects again.', { machine })
