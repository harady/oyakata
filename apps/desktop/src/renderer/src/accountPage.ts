// A New session page opened for one of the accounts added to an agent.

import { isHere, newSessionDefaults, updateDraft, worktreeRemembered, type AppState, type VendorAccount, type VendorId } from '@oyakata/core'

/**
 * Sets the page to the agent and the account, in a folder of this computer: its own, else
 * `localFolder`. Where the agent or the folder changes, the page starts with what is remembered for
 * them, as any New session page does. A page just made (`isNew`) also has the worktree on where the
 * folder remembers it.
 */
export function pageForAccount(state: AppState, pageId: string, vendor: VendorId, account: VendorAccount, localFolder: string, isNew: boolean): AppState {
  const page = state.sessions.find((s) => s.id === pageId)
  if (!page) return state
  const cwd = isHere(page.cwd) ? page.cwd : localFolder
  const changed = page.vendor !== vendor || page.cwd !== cwd
  const next = updateDraft(state, pageId, { ...(page.vendor !== vendor ? { vendor } : {}), cwd, account, ...(changed ? { launch: newSessionDefaults(state.settings, vendor, cwd) } : {}) })
  return isNew && cwd && worktreeRemembered(next.settings, cwd) ? updateDraft(next, pageId, { useWorktree: true }) : next
}
