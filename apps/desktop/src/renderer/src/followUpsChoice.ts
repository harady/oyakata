// What a message sent while an agent works does, as the settings say (see core followUpsOf), for
// every chat's message box: the box is drawn far from the settings, in each pane's chat.

import { useSyncExternalStore } from 'react'
import { followUpsOf, type FollowUps } from '@oyakata/core'
import { createListeners } from './listeners'

let current = followUpsOf(undefined)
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
