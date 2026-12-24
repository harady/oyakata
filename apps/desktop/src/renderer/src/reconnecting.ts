// The sessions whose connection to their machine went and is being made again (see the main process's
// machineBack.ts), as the app says, or the computer to a phone. Such a session has not ended.

import { useSyncExternalStore } from 'react'
import { t } from './i18n'
import { createListeners } from './listeners'

let machines: Readonly<Record<string, string>> = {}
const { subscribe, tell } = createListeners()

/** `sessions`: each with the name of its machine. */
export function setReconnecting(sessions: Readonly<Record<string, string>>): void {
  if (JSON.stringify(sessions) === JSON.stringify(machines)) return
  machines = sessions
  tell()
}

/** The machine a session is being reconnected to, if it is. */
export const reconnectingTo = (sessionId: string): string | undefined => machines[sessionId]

export const reconnectingIds = (): string[] => Object.keys(machines)

export function useReconnecting(sessionId: string): string | undefined {
  return useSyncExternalStore(subscribe, () => reconnectingTo(sessionId))
}

export const reconnectingWords = (machine: string): string => t('The connection to {machine} was lost. Reconnecting…', { machine })
