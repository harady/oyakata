import { forgetTrustOn, type AppState } from '@oyakata/core'
import { appState, keepState, statePath, writeStateNow } from './appState'
import { forgetRepositoriesOn } from './farRepositories'
import { isUnread } from './fileInPlace'
import { send, sendStatePatch } from './mainContext'
import { forgetPastOn } from './pastThere'
import { forgetCommandsOn } from './repoSetup'
import { forgetUsageOn } from './usageElsewhere'

/**
 * Another machine answers to `name` (see machineIdentity.ts): what the person said of the one before no
 * longer holds. False when a file could not be made to say so, for it to be done again at the next start.
 */
export function machineReplaced(name: string): boolean {
  const agreements = forgetRepositoriesOn(name)
  const commands = forgetCommandsOn(name)
  forgetUsageOn(name)
  forgetPastOn(name)
  // Before the settings: what a page still holds of its own goes too, also when nothing was saved.
  send('machines:replaced', name)
  const before = appState() as AppState | null
  const next = before && forgetTrustOn(before, name)
  let trust = !isUnread(statePath())
  if (next && next !== before) {
    keepState(next)
    // Twice: the copy kept of the state before is to say it too.
    trust = writeStateNow() && writeStateNow()
    sendStatePatch({ set: { settings: next.settings } })
  }
  return agreements && commands && trust
}
