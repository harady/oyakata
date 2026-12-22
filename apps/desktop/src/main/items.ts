// Items (see core's items.ts), kept by the main process in the data folder, which is the only
// writer: `oyakata item` and the window's answers both come here. Open items, and the newest
// closed ones, are in items.json; older closed ones are moved, not deleted, to items-closed.jsonl.

import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { changeItem, isClosed, itemAnswerMessage, itemsGiven, itemsToMoveAside, itemsWorkStarted, parseItemAnswer, nextItemNumber, parseItem, type Item, type ItemActor, type ItemChange, type ItemChangeResult } from '@oyakata/core'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace.ts'

/** How many closed items stay in items.json, the latest closed first. */
const CLOSED_KEPT = 200

interface Saved {
  /** The last number given: numbers are never used again, also of items moved out. */
  lastN: number
  items: Item[]
}

let file = ''
let saved: Saved = { lastN: 0, items: [] }
const listeners = new Set<(items: readonly Item[]) => void>()
/** Whether a session is at work now (a linked one still working keeps an item from being done). */
let working: (sessionId: string) => boolean = () => false

function load(): Saved {
  const raw = readJsonKeepingUnreadable(file) as Partial<Saved> | null
  const items = (Array.isArray(raw?.items) ? raw.items : []).flatMap((i) => {
    const item = parseItem(i)
    return item ? [item] : []
  })
  const lastN = typeof raw?.lastN === 'number' && Number.isInteger(raw.lastN) ? raw.lastN : 0
  return { lastN: Math.max(lastN, ...items.map((i) => i.n)), items }
}

/** Starts keeping the items of `dataDir`. */
export function startItems(dataDir: string, isWorking: typeof working): void {
  working = isWorking
  file = join(dataDir, 'items.json')
  saved = existsSync(file) ? load() : { lastN: 0, items: [] }
}

/** Whether any of these sessions is at work now. */
export function itemSessionsWorking(sessionIds: readonly string[]): boolean {
  return sessionIds.some(working)
}

/** Told of each change, with all the items. */
export function onItemsChanged(listener: (items: readonly Item[]) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function allItems(): readonly Item[] {
  return saved.items
}

function save(items: Item[]): void {
  const moved = new Set(itemsToMoveAside(items, CLOSED_KEPT))
  if (moved.size) {
    try {
      appendFileSync(join(file, '..', 'items-closed.jsonl'), [...moved].map((i) => JSON.stringify(i)).join('\n') + '\n', 'utf8')
    } catch (err) {
      // Kept where they are rather than lost.
      console.warn('Oyakata could not move old items aside:', err)
      moved.clear()
    }
  }
  const kept = moved.size ? items.filter((i) => !moved.has(i)) : items
  saved = { lastN: Math.max(saved.lastN, ...items.map((i) => i.n)), items: kept }
  try {
    writeFileInPlaceSync(file, JSON.stringify(saved))
  } catch (err) {
    console.warn('Oyakata could not save the items:', err)
  }
  for (const listener of listeners) listener(saved.items)
}

/**
 * The person's answer to item n's question (a choice's number or their own words), kept on the item.
 * Then what to type to the session that asked; it is told whether that went with itemAnswerSent.
 */
export function answerKeptItem(n: unknown, answer: unknown, askedAt?: unknown): { ok: true; sessionId: string; message: string } | { ok: false; error: string } {
  const given = parseItemAnswer(answer)
  const item = typeof n === 'number' ? saved.items.find((i) => i.n === n) : undefined
  const ask = item?.ask
  const gone = { ok: false as const, error: 'This question was answered or taken back already.' }
  // The question answered is the one shown (`askedAt`): an older one's choices are not taken for a newer question.
  if (!item || !ask || !given || (askedAt !== undefined && askedAt !== ask.at)) return gone
  const result = changeKeptItem(item.n, { kind: 'answer', ...given }, 'person')
  if (!result.ok) return gone
  return { ok: true, sessionId: ask.by, message: itemAnswerMessage(item, ask.question, result.item.answer!.text) }
}

/** Whether an answer reached the session that asked, in the item's log. */
export function itemAnswerSent(n: number, sent: boolean): void {
  changeKeptItem(n, { kind: 'note', text: sent ? 'The answer was sent to the session that asked' : 'The answer could not be sent to the session that asked; it is kept here' }, 'person')
}

/** The session that asked item n is not running: it is started to take the answer (whether it went follows, itemAnswerSent). */
export function itemAnswerStarting(n: number): void {
  changeKeptItem(n, { kind: 'note', text: 'The session that asked was not running; it was started to take the answer' }, 'person')
}

/** A session started work: the planned or waiting items it links to are in progress. */
export function itemsSessionStartedWork(sessionId: string): void {
  if (!file) return
  const moved = itemsWorkStarted(saved.items, sessionId, Date.now())
  if (moved.changed.length) save(moved.items)
}

/**
 * The person has seen that item n, done for them, is done ("Your turn" shows it until then): the
 * ending they saw, done at `closedAt`, and not one that came after it.
 */
export function seeKeptItem(n: unknown, closedAt: unknown): boolean {
  return typeof n === 'number' && Number.isInteger(n) && typeof closedAt === 'number' && changeKeptItem(n, { kind: 'seen', closedAt }, 'person').ok
}

/** Cancels the open items a bot owned, once the bot is removed: nobody else would move them. */
export function cancelBotItems(botId: string): void {
  for (const item of saved.items) {
    if (isClosed(item) || item.owner === 'person' || !('bot' in item.owner) || item.owner.bot !== botId) continue
    changeKeptItem(item.n, { kind: 'cancel', reason: 'the bot was removed' }, 'person')
  }
}

/**
 * The same, only if it can be saved: else nothing changes, and the person is told. For a change
 * something else follows from (a suggestion taken up), which must not be forgotten after a restart.
 */
export function changeSavedItem(n: number, change: ItemChange, actor: ItemActor): ItemChangeResult {
  const result = changeItem(saved.items, n, change, actor, { now: Date.now(), working })
  if (!result.ok) return result
  // Old closed items are moved aside with the next change.
  const next: Saved = { lastN: saved.lastN, items: result.items }
  try {
    writeFileInPlaceSync(file, JSON.stringify(next))
  } catch (err) {
    console.warn('Oyakata could not save the items:', err)
    return { ok: false, error: 'It could not be saved.' }
  }
  saved = next
  for (const listener of listeners) listener(saved.items)
  return result
}

/** The bots were given the suggestions taken up in these items. */
export function keptItemsGiven(numbers: readonly number[]): void {
  const next = itemsGiven(saved.items, numbers)
  if (next !== saved.items) save([...next])
}

/** Makes a change to item `n` (0 for a new one) as `actor`, and keeps it. */
export function changeKeptItem(n: number, change: ItemChange, actor: ItemActor): ItemChangeResult {
  const number = change.kind === 'add' || change.kind === 'suggest' ? nextItemNumber(saved.items, saved.lastN) : n
  const result = changeItem(saved.items, number, change, actor, { now: Date.now(), working })
  if (result.ok) save(result.items)
  return result
}
