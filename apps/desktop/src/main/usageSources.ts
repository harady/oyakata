// The vendors the usage bar asks for their usage, and when each is asked: one table, and one rule
// that reads it. How a vendor is asked is its reader's business (usage.ts, agyUsage.ts,
// claudeUsage.ts). Claude Code's sessions also report their usage (status line), which is read for
// free, so asking is for what no session has said lately.

import type { VendorUsage } from '@oyakata/core'

export type AskedVendor = 'antigravity' | 'claude' | 'codex' | 'grok'

/** Why a vendor would be asked now: the bar reading on its own, a press of refresh, a turn just ended. */
export type AskReason = 'onItsOwn' | 'onPress' | 'afterTurn'

export interface UsageSource {
  vendor: AskedVendor
  /** How old the last one must be before the bar asks again on its own. */
  onItsOwn: number
  /** The same when the user presses refresh. */
  onPress: number
  /** The same when a turn of one of its sessions ends; without it, a turn asks nothing. */
  afterTurn?: number
  /**
   * What the age is counted from: the saved reading (so a restart does not ask again), or the last
   * try with this command (for a reader whose try can end with no reading).
   */
  since: 'reading' | 'try'
  /** In a test run: only a stand-in command is asked, or none (the sign-in it would read is the user's). */
  inTests: 'stand-in' | 'never'
  /** Asked only while the window asking is in front. */
  frontOnly: boolean
  /** Whether the bar waits for the answer; otherwise it arrives later, as a change. */
  waited: boolean
}

const MINUTE = 60_000

export const USAGE_SOURCES: Record<AskedVendor, UsageSource> = {
  // Its CLI is started for each reading, which takes a while.
  antigravity: { vendor: 'antigravity', onItsOwn: 15 * MINUTE, onPress: 5 * MINUTE, since: 'try', inTests: 'stand-in', frontOnly: true, waited: false },
  // Its CLI is started for each reading (about 15 seconds, below normal priority), so only while a window is in front.
  // Never in a test run: a stand-in `claude` made for a session would be started by the reading and answer it as a session.
  claude: { vendor: 'claude', onItsOwn: 15 * MINUTE, onPress: 5 * MINUTE, since: 'try', inTests: 'never', frontOnly: true, waited: false },
  codex: { vendor: 'codex', onItsOwn: 5 * MINUTE, onPress: 10_000, afterTurn: MINUTE, since: 'reading', inTests: 'stand-in', frontOnly: false, waited: true },
  grok: { vendor: 'grok', onItsOwn: 15 * MINUTE, onPress: 10_000, since: 'reading', inTests: 'never', frontOnly: false, waited: true },
}

export interface UsageReader {
  /** One reading, or null when there is nothing to keep. It does not reject. */
  read(command: string, inFront: () => boolean): Promise<VendorUsage | null>
  /** True when only a press of refresh should ask again (a CLI that said it is signed out). */
  waitsForPress?(command: string): boolean
}

/**
 * Asks by the table. A vendor has one reading under way at a time, which later askers share, and
 * what it answers is kept once. Returns undefined when it is not time to ask.
 */
export function usageAsker(
  readers: Record<AskedVendor, UsageReader>,
  readAt: (vendor: AskedVendor) => number | undefined,
  keep: (reading: VendorUsage) => void,
): (vendor: AskedVendor, command: string, reason: AskReason, inFront: () => boolean) => Promise<void> | undefined {
  const running = new Map<AskedVendor, Promise<void>>()
  const tries = new Map<AskedVendor, { command: string; at: number }>()
  return (vendor, command, reason, inFront) => {
    const source = USAGE_SOURCES[vendor]
    const gap = source[reason]
    if (gap === undefined || (source.frontOnly && !inFront())) return
    const tried = tries.get(vendor)
    const last = source.since === 'reading' ? readAt(vendor) : tried?.command === command ? tried.at : undefined
    if (last !== undefined && Date.now() - last < gap) return
    const under = running.get(vendor)
    if (under) return under
    const reader = readers[vendor]
    if (reason !== 'onPress' && reader.waitsForPress?.(command)) return
    tries.set(vendor, { command, at: Date.now() })
    const run = reader
      .read(command, inFront)
      .then((reading) => {
        if (reading) keep(reading)
      })
      .finally(() => running.delete(vendor))
    running.set(vendor, run)
    return run
  }
}
