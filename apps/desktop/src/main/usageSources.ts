// The vendors the usage bar asks for their usage, and when each is asked: one table, and one rule
// that reads it. How a vendor is asked is its reader's business (usage.ts, agyUsage.ts,
// claudeUsage.ts, copilotUsage.ts). Claude Code's sessions also report their usage (status line), which is read for
// free, so asking is for what no session has said lately.

import { usageKey, type VendorUsage } from '@oyakata/core'

export type AskedVendor = 'antigravity' | 'claude' | 'codex' | 'copilot' | 'grok'

/** Why a vendor would be asked now: the bar reading on its own, a press of refresh, a turn just ended. */
export type AskReason = 'onItsOwn' | 'onPress' | 'afterTurn'

/** A missing command can mean the install check is still running. Only an explicit
 * hide followed by a visible, usable command counts as showing an agent again. */
export function usageRestores() {
  const hidden = new Set<AskedVendor>()
  return (vendor: AskedVendor, isHidden: boolean, command: string | undefined): boolean => {
    if (isHidden) hidden.add(vendor)
    return !isHidden && !!command && hidden.delete(vendor)
  }
}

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
  claude: { vendor: 'claude', onItsOwn: 15 * MINUTE, onPress: 5 * MINUTE, since: 'try', inTests: 'stand-in', frontOnly: true, waited: false },
  codex: { vendor: 'codex', onItsOwn: 5 * MINUTE, onPress: 10_000, afterTurn: MINUTE, since: 'reading', inTests: 'stand-in', frontOnly: false, waited: true },
  // Its CLI is started for each reading (a second or two), so only while a window is in front, and the bar does not wait.
  copilot: { vendor: 'copilot', onItsOwn: 5 * MINUTE, onPress: 10_000, since: 'try', inTests: 'stand-in', frontOnly: true, waited: false },
  grok: { vendor: 'grok', onItsOwn: 15 * MINUTE, onPress: 10_000, since: 'reading', inTests: 'never', frontOnly: false, waited: true },
}

export interface UsageReader {
  /** One reading, or null when there is nothing to keep. It does not reject. */
  read(command: string, inFront: () => boolean, account?: string): Promise<VendorUsage | null>
  /** True when only a press of refresh should ask again (a CLI that said it is signed out). */
  waitsForPress?(command: string): boolean
}

/**
 * Asks by the table. A vendor has one reading under way at a time, which later askers share, and
 * what it answers is kept once. Returns undefined when it is not time to ask. Each `account` (the
 * folder of one beside the usual, see core's accounts.ts) is asked, timed and kept on its own.
 */
export function usageAsker(
  readers: Record<AskedVendor, UsageReader>,
  readAt: (vendor: AskedVendor, account?: string) => number | undefined,
  keep: (reading: VendorUsage) => void,
): (vendor: AskedVendor, command: string, reason: AskReason, inFront: () => boolean, account?: string) => Promise<void> | undefined {
  const running = new Map<string, Promise<void>>()
  const tries = new Map<string, { command: string; at: number }>()
  return (vendor, command, reason, inFront, account) => {
    const key = usageKey(vendor, account)
    const source = USAGE_SOURCES[vendor]
    const gap = source[reason]
    if (gap === undefined || (source.frontOnly && !inFront())) return
    const tried = tries.get(key)
    const last = source.since === 'reading' ? readAt(vendor, account) : tried?.command === command ? tried.at : undefined
    if (last !== undefined && Date.now() - last < gap) return
    const under = running.get(key)
    if (under) return under
    const reader = readers[vendor]
    if (reason !== 'onPress' && reader.waitsForPress?.(command)) return
    tries.set(key, { command, at: Date.now() })
    const run = reader
      .read(command, inFront, account)
      .then((reading) => {
        if (reading) keep(account ? { ...reading, account } : reading)
      })
      .finally(() => running.delete(key))
    running.set(key, run)
    return run
  }
}
