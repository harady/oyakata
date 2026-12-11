// Whether a message is sent with Ctrl+Enter (Cmd+Enter on macOS), as the settings say (see core
// sendsWithModifierEnter), for every message box: they are drawn far from the settings, in each
// pane's chat and in the new session page.

import { useSyncExternalStore } from 'react'
import { createListeners } from './listeners'

let current = false
const listeners = createListeners()

/** Set by the app as the settings are read and changed. */
export function setSendWithModifierEnter(value: boolean): void {
  if (value === current) return
  current = value
  listeners.tell()
}

export function useSendWithModifierEnter(): boolean {
  return useSyncExternalStore(listeners.subscribe, () => current)
}
