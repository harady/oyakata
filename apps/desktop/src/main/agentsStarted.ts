// Which of the agents that are asked for their past conversations (see acpHistory.ts) have had a
// session started here: only those are started again for the History tab. Kept in its own file,
// as the sessions themselves can be removed.

import { join } from 'node:path'
import { app } from 'electron'
import { ASKED_HISTORY_VENDORS, parseState, type VendorId } from '@oyakata/core'
import { appState } from './appState'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'

const file = (): string => join(app.getPath('userData'), 'agents-started.json')

const asked = (vendor: VendorId): boolean => ASKED_HISTORY_VENDORS.some((known) => known === vendor)

function written(): VendorId[] {
  const read = readJsonKeepingUnreadable(file())
  return Array.isArray(read) ? read.filter((v): v is VendorId => typeof v === 'string') : []
}

export function noteAgentStarted(vendor: VendorId): void {
  if (!asked(vendor)) return
  const known = written()
  if (known.includes(vendor)) return
  try {
    writeFileInPlaceSync(file(), JSON.stringify([...known, vendor]), { backup: false })
  } catch (err) {
    console.warn('Oyakata could not note the agent started:', err)
  }
}

/** Whether a session of the agent was started here, or one from before this was noted is still there. */
export function agentWasStarted(vendor: VendorId): boolean {
  return written().includes(vendor) || !!parseState(appState())?.sessions.some((s) => s.vendor === vendor && (s.vendorSessionId || s.lastActiveAt))
}
