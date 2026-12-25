// The questions about items that a phone shows in Your turn beside those an item asks: what comes
// after one that ended, to start or leave for later, and whether one whose pull requests were merged
// is done. Answered there as on the computer; what the computer keeps decides, so one answered on
// either leaves both, and an answer that comes a second time changes nothing.

import { asksWhenMerged, itemsEnded, ITEM_LIMITS, startTakesItem, type Item } from './items.ts'

/** An item whose turn came, as a phone offers to start it. */
export interface MobileItemNext {
  n: number
  title: string
  goal?: string
  /** The session started from it will have it, so its first message says how to mark it done. */
  takes?: true
  /** It has as many links as it can hold: no session can be started from it. */
  full?: true
  /** The folder to offer first: where the session last linked to it works. */
  folder?: string
}

/** An item that ended with others to come after it. */
export interface MobileItemEnded {
  n: number
  /** None once it was moved out of the list. */
  title?: string
  canceled?: true
  result?: string
  at: number
  next: MobileItemNext[]
}

/** An item whose pull requests were merged. */
export interface MobileItemMerged {
  n: number
  title: string
  at: number
  pullRequests: MergedPullRequest[]
}

export interface MergedPullRequest {
  number: number
  title: string
  url: string
}

/** What the window found of an item's merged pull requests: it is what reads them. */
export interface ItemMergedFound {
  n: number
  pullRequests: MergedPullRequest[]
}

/** The ended items a phone asks what comes next of. `ownerGone`: whether the session that has an item is not there any more. */
export function mobileItemsEnded(items: readonly Item[], ownerGone: (item: Item) => boolean, folderOf: (item: Item) => string | undefined): MobileItemEnded[] {
  return itemsEnded(items).filter((e) => e.next.length > 0).map((e) => ({
    n: e.n,
    ...(e.title ? { title: e.title } : {}),
    ...(e.canceled ? { canceled: true as const } : {}),
    ...(e.result ? { result: e.result } : {}),
    at: e.at,
    next: e.next.map((item) => {
      const folder = folderOf(item)
      return {
        n: item.n,
        title: item.title,
        ...(item.goal ? { goal: item.goal } : {}),
        ...(startTakesItem(item, ownerGone(item)) ? { takes: true as const } : {}),
        ...(linksFull(item) ? { full: true as const } : {}),
        ...(folder ? { folder } : {}),
      }
    }),
  }))
}

export const linksFull = (item: Pick<Item, 'links'>): boolean => item.links.sessions.length + item.links.urls.length >= ITEM_LIMITS.links

/** Whether item n is one of those offered to start or leave for later now, and a session can be started from it. */
export function itemOffered(items: readonly Item[], n: number): { item: Item; full: boolean } | null {
  const item = itemsEnded(items).flatMap((e) => e.next).find((i) => i.n === n)
  return item ? { item, full: linksFull(item) } : null
}

/** What each window found, as one list: one out of sight reads nothing meanwhile, so what it did not find says nothing. */
export function joinItemsMerged(told: Iterable<readonly ItemMergedFound[]>): ItemMergedFound[] {
  const byItem = new Map<number, Map<string, MergedPullRequest>>()
  for (const found of told) {
    for (const { n, pullRequests } of found) {
      const all = byItem.get(n) ?? new Map<string, MergedPullRequest>()
      for (const pr of pullRequests) all.set(pr.url, pr)
      byItem.set(n, all)
    }
  }
  return [...byItem].map(([n, all]) => ({ n, pullRequests: [...all.values()] }))
}

/** Of what the windows found, what is still asked: the items may have changed since. */
export function mobileItemsMerged(items: readonly Item[], found: readonly ItemMergedFound[]): MobileItemMerged[] {
  return found.flatMap(({ n, pullRequests }) => {
    const item = items.find((i) => i.n === n)
    if (!item || !asksWhenMerged(items, item) || pullRequests.every((pr) => item.notDoneBy?.includes(pr.url))) return []
    return [{ n, title: item.title, at: item.updatedAt, pullRequests }]
  })
}

/** What the window says it found, as the main process takes it; null when it is not that. */
export function parseItemsMerged(raw: unknown): ItemMergedFound[] | null {
  if (!Array.isArray(raw)) return null
  const all = raw.map((entry): ItemMergedFound | null => {
    const e = entry as Partial<ItemMergedFound> | null
    if (typeof e?.n !== 'number' || !Array.isArray(e.pullRequests)) return null
    const pullRequests = e.pullRequests.filter((pr) => typeof pr?.number === 'number' && typeof pr.title === 'string' && typeof pr.url === 'string')
    return pullRequests.length ? { n: e.n, pullRequests: pullRequests.map(({ number, title, url }) => ({ number, title, url })) } : null
  })
  return all.every((e) => e !== null) ? all : null
}

/** The person's answer on a phone to one of these questions (starting a session is asked for with the session: MobileStart). */
export type MobileItemAct =
  | { n: number; act: 'later' }
  /** `urls`: the merged pull requests shown with the question. `anyway`: said again when a session it links to is at work. */
  | { n: number; act: 'done'; urls: string[]; anyway?: true }
  | { n: number; act: 'not-yet'; urls: string[] }

export function parseMobileItemAct(raw: unknown): MobileItemAct | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (typeof a?.n !== 'number' || !Number.isInteger(a.n)) return null
  if (a.act === 'later') return { n: a.n, act: 'later' }
  if ((a.act !== 'done' && a.act !== 'not-yet') || !Array.isArray(a.urls)) return null
  const urls = a.urls.filter((u): u is string => typeof u === 'string' && u.length <= 2000)
  if (!urls.length || urls.length !== a.urls.length || urls.length > 100) return null
  return a.act === 'done' ? { n: a.n, act: 'done', urls, ...(a.anyway === true ? { anyway: true as const } : {}) } : { n: a.n, act: 'not-yet', urls }
}

/** `busy`: a session it links to is at work, so nothing changed: to be asked for again with `anyway`. */
export type MobileItemActed = { ok: true } | { ok: false; error: string; busy?: true }

/** The ended items that are rows of their own on a phone: one done and not yet seen has its row among those. */
export function mobileItemsOnlyEnded(snapshot: { done?: readonly { n: number }[]; doneRest?: readonly { n: number }[]; ended?: readonly MobileItemEnded[] }): MobileItemEnded[] {
  const listed = new Set([...(snapshot.done ?? []), ...(snapshot.doneRest ?? [])].map((i) => i.n))
  return (snapshot.ended ?? []).filter((e) => !listed.has(e.n))
}
