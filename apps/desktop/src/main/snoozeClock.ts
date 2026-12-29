import { powerMonitor } from 'electron'
import { applyStatePatch, diffState, parseState, returnDueSessions, savedState, snoozeDue } from '@oyakata/core'
import { appState, keepState } from './appState'
import { markReturned } from './attention'
import { sendStatePatch } from './mainContext'

// Brings back the sessions put behind "Show more" until a time. Here, in the one process every
// window reads from, so that each comes back once however many windows are open.

/** How often the times are looked at: the menu's are whole minutes, and a sleeping computer is looked at on waking. */
const LOOK_MS = 20_000

function returnDue(): void {
  const raw = appState()
  if (!snoozeDue(raw, Date.now())) return
  const parsed = parseState(raw, { drafts: true })
  if (!parsed) return
  const { state, unread } = returnDueSessions(parsed, Date.now())
  if (state === parsed) return
  const patch = diffState(savedState(parsed), savedState(state))
  if (patch) {
    keepState(applyStatePatch(raw, patch))
    sendStatePatch(patch)
  }
  for (const id of unread) markReturned(id)
}

/** Looks now, for those whose time came while the app was closed, and from then on. */
export function startSnoozeClock(): void {
  returnDue()
  setInterval(returnDue, LOOK_MS).unref()
  powerMonitor.on('resume', returnDue)
}
