// Whether the session host takes long to start (see startHost in main/sessionHost.ts): what waits for
// it says so meanwhile, a chat over its message box and a terminal in its first line.

import { useSyncExternalStore } from 'react'
import { parsePlace } from '@oyakata/core'
import { t } from './i18n'
import { createListeners } from './listeners'

let slow = false
const { subscribe, tell } = createListeners()

export const hostSlow = (): boolean => slow

export function setHostSlow(now: boolean): void {
  if (now === slow) return
  slow = now
  tell()
}

/** Whether a session in this folder waits so. One on another machine runs on the host there. */
export const useHostSlow = (cwd: string): boolean => useSyncExternalStore(subscribe, hostSlow) && !parsePlace(cwd)?.machine

export const hostSlowWords = (): string => t('Oyakata is taking longer than usual to get ready. Please wait.')
