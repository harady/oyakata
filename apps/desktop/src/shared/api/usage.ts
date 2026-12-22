// The part of the bridge (see ../api.ts) that is about subscription limits and usage.

import type { UsageBreakdownAnswer, VendorId, VendorUsage } from '@oyakata/core'

/** What the window can ask for and is told of subscription limits and usage. */
export interface UsageApi {
  /**
   * Subscription usage for the usage bar. Vendors are asked with the given
   * commands; `force` asks again now instead of using a recent reading.
   * `accounts`: the folders of the agents' accounts beside the usual ones, asked too.
   */
  readUsage(commands: Partial<Record<VendorId, string>>, force?: boolean, refreshAgy?: boolean, accounts?: Partial<Record<VendorId, string[]>>, hidden?: readonly VendorId[]): Promise<VendorUsage[]>
  /** The usage breakdown by session opened or closed: the agents' records are read only while it is open. */
  openUsageBreakdown(): void
  closeUsageBreakdown(): void
  /** What each conversation used from `from` on, as counted so far; null when the breakdown is not open. */
  usageBreakdown(from: number): Promise<UsageBreakdownAnswer | null>
  /** New usage readings (a Claude Code session replied, or Codex was read). */
  onUsage(listener: (list: VendorUsage[]) => void): () => void
}
