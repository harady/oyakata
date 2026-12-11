// What a message sent while an agent works does, as the settings say (see core followUpsOf), for
// every chat's message box: the box is drawn far from the settings, in each pane's chat.

import { useSyncExternalStore } from 'react'
import type { FollowUps } from '@oyakata/core'
import { createListeners } from './listeners'

// As when nothing is chosen, until the settings are read: each agent's own way.
let current: FollowUps = 'agent'
const listeners = createListeners()

/** Set by the app as the settings are read and changed. */
export function setFollowUps(value: FollowUps): void {
  if (value === current) return
  current = value
  listeners.tell()
}

export function useFollowUps(): FollowUps {
  return useSyncExternalStore(listeners.subscribe, () => current)
}
