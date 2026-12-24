// When each tab was closed. Opening a file from a chat can take a while (its page is written, its machine
// is asked), and a tab closed meanwhile must not come back.

/** Longer than any file takes to open. */
const KEPT_MS = 10 * 60_000
const closedAt = new Map<string, number>()

export function noteClosed(tabs: readonly string[], now = performance.now()): void {
  for (const [tab, at] of closedAt) if (now - at > KEPT_MS) closedAt.delete(tab)
  for (const tab of tabs) closedAt.set(tab, now)
}

/** Whether the tab was closed after `asked`, a time of `performance.now()`. */
export const closedSince = (tab: string, asked: number): boolean => (closedAt.get(tab) ?? -Infinity) > asked
