// The items (see main/items.ts) as the window holds them: read once, then as the main process says
// they changed. "Your turn" shows the questions among them; a bot's row shows its own.

import { useSyncExternalStore } from 'react'
import { asksWhenMerged, isClosed, itemAsks, itemsEnded, type Item, type ItemAsk, type ItemEnded, type PullRequest } from '@oyakata/core'
import { t } from './i18n'
import { createListeners } from './listeners'

let items: Item[] = []
let started = false
const listeners = createListeners()

function start(): void {
  if (started) return
  started = true
  window.oyakata.onItemsChanged((next) => {
    items = next
    listeners.tell()
  })
  void window.oyakata.items().then((read) => {
    items = read
    listeners.tell()
  }, () => {})
}

function subscribe(listener: () => void): () => void {
  start()
  return listeners.subscribe(listener)
}

export function useItems(): readonly Item[] {
  return useSyncExternalStore(subscribe, () => items)
}

/** The items whose question waits for the person, the longest waiting first. */
export function useItemAsks(): (Item & { ask: ItemAsk })[] {
  const all = useItems()
  return itemAsks(all)
}

/** What ended that the person is told of: the items done for them and not yet seen, and what comes next after one. */
export function useItemsEnded(): ItemEnded[] {
  const all = useItems()
  return itemsEnded(all)
}

export interface ItemMerged {
  item: Item
  /** Its merged pull requests, by which it may be done. */
  pullRequests: PullRequest[]
}

/**
 * The items under way whose sessions' pull requests are all over, one of them merged: the person is
 * asked whether that makes the item done. Not while one of its sessions is at work, nor again about
 * the ones they said do not.
 */
export function itemsMerged(all: readonly Item[], pullRequestsOf: (sessionId: string) => readonly PullRequest[], working: (sessionId: string) => boolean): ItemMerged[] {
  return all.flatMap((item) => {
    if (!asksWhenMerged(all, item) || item.links.sessions.some(working)) return []
    const found = new Map(item.links.sessions.flatMap(pullRequestsOf).map((pr) => [pr.url.toLowerCase(), pr]))
    const read = [...found.values()]
    if (read.some((pr) => pr.state === 'open' || pr.state === 'draft')) return []
    const merged = read.filter((pr) => pr.state === 'merged')
    return merged.some((pr) => !item.notDoneBy?.includes(pr.url)) ? [{ item, pullRequests: merged }] : []
  })
}

let toldMerged = ''
/** Tells the main process which items are asked so, when that changed, for the phones to ask too: the pull requests are read here. */
export function tellMergedFound(merged: readonly ItemMerged[]): void {
  const found = merged.map(({ item, pullRequests }) => ({ n: item.n, pullRequests: pullRequests.map(({ number, title, url }) => ({ number, title: title ?? '', url })) }))
  const said = JSON.stringify(found)
  if (said === toldMerged) return
  toldMerged = said
  window.oyakata.itemsMergedFound(found)
}

/** Marks an item done as the person, asking first while a session it links to is at work. Why it could not be, null once it is, or undefined when the person said no. */
export const finishItem = (n: number): Promise<string | null | undefined> =>
  finishWith((anyway) => window.oyakata.finishItem(n, anyway))

/** The same, marked done by `finish` (a phone asks the computer to). */
export const finishWith = (finish: (anyway?: boolean) => ReturnType<typeof window.oyakata.finishItem>): Promise<string | null | undefined> =>
  closeItem(finish, 'A session linked to this item is at work now, and will keep running. Mark the item done anyway?')

/** Cancels an item as the person, asking in the same way. */
export const cancelItem = (n: number): Promise<string | null | undefined> =>
  closeItem((anyway) => window.oyakata.cancelItem(n, anyway), 'A session linked to this item is at work now, and will keep running. Cancel the item anyway?')

async function closeItem(close: (anyway?: boolean) => ReturnType<typeof window.oyakata.finishItem>, question: string): Promise<string | null | undefined> {
  const failed = () => ({ ok: false as const, error: 'It could not be saved.' })
  let done: Awaited<ReturnType<typeof window.oyakata.finishItem>> = await close().catch(failed)
  if (!done.ok && done.busy) {
    if (!confirm(t(question))) return undefined
    done = await close(true).catch(failed)
  }
  return done.ok ? null : done.error
}

/** A bot's open items, and the question of its that has waited longest (for its row in the sidebar). */
export function itemsOf(all: readonly Item[], botId: string): { open: Item[]; ask?: Item & { ask: ItemAsk } } {
  const open = all.filter((i) => !isClosed(i) && i.owner !== 'person' && 'bot' in i.owner && i.owner.bot === botId)
  return { open, ask: itemAsks(open)[0] }
}
