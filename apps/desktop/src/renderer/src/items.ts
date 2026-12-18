// The items (see main/items.ts) as the window holds them: read once, then as the main process says
// they changed. "Your turn" shows the questions among them; a bot's row shows its own.

import { useSyncExternalStore } from 'react'
import { isClosed, itemAsks, itemsDoneUnseen, type Item, type ItemAsk } from '@oyakata/core'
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

/** The items a bot did for the person, done and not yet seen by them, the first done first. */
export function useItemsDone(): Item[] {
  const all = useItems()
  return itemsDoneUnseen(all)
}

/** A bot's open items, and the question of its that has waited longest (for its row in the sidebar). */
export function itemsOf(all: readonly Item[], botId: string): { open: Item[]; ask?: Item & { ask: ItemAsk } } {
  const open = all.filter((i) => !isClosed(i) && i.owner !== 'person' && 'bot' in i.owner && i.owner.bot === botId)
  return { open, ask: itemAsks(open)[0] }
}
