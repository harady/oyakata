// The part of the bridge (see ../api.ts) that is about subscription limits and usage.

import type { ResetCreditOutcome, UsageBreakdownAnswer, VendorId, VendorUsage } from '@oyakata/core'

/**
 * What came of using a reset of Codex's limits: Codex's answer; 'failed' when none came (tried again,
 * it is the same attempt and spends no more); 'otherAccount' when nothing was asked, the reading shown
 * not being of the account signed in now (it has been read again); 'notRead' when Codex's usage could
 * not be read (offline, say), so nothing was asked, with no attempt asked before.
 */
export type ResetCreditAnswer = ResetCreditOutcome | 'failed' | 'otherAccount' | 'notRead'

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
  /**
   * Who was signed in to Codex with `account` (unset: the usual one) at its last reading, as an opaque
   * mark the question before a reset holds; null when that cannot be told.
   */
  codexResetWho(account?: string): Promise<string | null>
  /**
   * Uses one reset of Codex's limits held by `account`, once the person has pressed for it and said
   * yes to the question, for `who` was signed in when it opened (codexResetWho): nothing is spent for
   * anyone else. Codex's usage is read again with it. `again`: a try again after an answer that did not
   * come, which goes on only with that attempt of `who`, and starts none.
   */
  spendCodexResetCredit(account: string | undefined, who: string | null, again?: boolean): Promise<ResetCreditAnswer>
  /** New usage readings (a Claude Code session replied, or Codex was read). */
  onUsage(listener: (list: VendorUsage[]) => void): () => void
}
