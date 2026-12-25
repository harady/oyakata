import type { BrowserPage } from './browserPages.ts'
import { isWebTab, webTabPage } from './browserPages.ts'

/** A tab that was closed, to open again: its ID, and for a page the address and profile it had. */
export interface ClosedTab {
  id: string
  url?: string
  profile?: string
  /** Another computer's page: its ID. */
  computer?: string
}

/** The most closed tabs kept. */
export const CLOSED_TABS_MAX = 20

// The same address can be open in different profiles, each with its own browsing state.
const keyOf = (tab: ClosedTab): string => tab.computer ?? (tab.url ? JSON.stringify([tab.profile, tab.url]) : tab.id)

/**
 * The tabs that were in `before` and are in none of `after`, in the order they were shown, to open
 * again. A page keeps its address (from `pages`, as they were before); one with nothing loaded is not
 * worth opening again. `before` is undefined the first time: nothing was closed yet.
 */
export function closedTabs(
  before: readonly string[] | undefined,
  after: readonly string[],
  pages: readonly BrowserPage[] | undefined,
): ClosedTab[] {
  if (!before) return []
  const kept = new Set(after)
  const out: ClosedTab[] = []
  for (const id of before) {
    if (kept.has(id)) continue
    if (!isWebTab(id)) {
      out.push({ id })
      continue
    }
    const page = pages?.find((p) => p.id === webTabPage(id))
    if (page?.url && page.url !== 'about:blank') out.push({ id, url: page.url, ...(page.profile ? { profile: page.profile } : {}), ...(page.computer ? { computer: page.computer } : {}) })
  }
  return out
}

/** The closed tabs without those open again (`open`): a workbench brought back from the archive has its tabs as they were. */
export function stillClosedTabs(list: readonly ClosedTab[], open: readonly string[]): ClosedTab[] {
  const there = new Set(open)
  return list.filter((tab) => !there.has(tab.id))
}

/** The closed tabs with `closed` added at the end: none twice (the newest stays), at most CLOSED_TABS_MAX. */
export function rememberClosedTabs(list: readonly ClosedTab[], closed: readonly ClosedTab[]): ClosedTab[] {
  const latest = new Map(closed.map((tab, i) => [keyOf(tab), i]))
  const added = closed.filter((tab, i) => latest.get(keyOf(tab)) === i)
  return [...list.filter((tab) => !latest.has(keyOf(tab))), ...added].slice(-CLOSED_TABS_MAX)
}
