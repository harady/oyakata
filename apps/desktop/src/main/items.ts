// Items (see core's items.ts), kept by the main process in the data folder, which is the only
// writer: `oyakata item` and the window's answers both come here. Open items, and the newest
// closed ones, are in items.json; older closed ones are moved, not deleted, to items-closed.jsonl.

import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { changeItem, isClosed, itemAnswerMessage, itemsWorkStarted, parseItemAnswer, nextItemNumber, parseItem, type Item, type ItemActor, type ItemChange, type ItemChangeResult } from '@oyakata/core'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'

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

/** Told of each change, with all the items. */
export function onItemsChanged(listener: (items: readonly Item[]) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function allItems(): readonly Item[] {
  return saved.items
}

function save(items: Item[]): void {
  const closed = items.filter(isClosed).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
  const moved = new Set(closed.slice(CLOSED_KEPT))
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

/**
 * Answers on their way to a session that was not running, by session: it is started, and takes the
 * answer once its agent is ready. Told it did not (itemAnswerNotSent), the item says so; the
 * session starting the turn the answer begins is taken as its having gone.
 */
const answersStarting = new Map<string, number>()

/** An answer to item n is to go to `sessionId`, which is being started to take it. */
export function itemAnswerStarting(n: number, sessionId: string): void {
  answersStarting.set(sessionId, n)
  changeKeptItem(n, { kind: 'note', text: 'The session that asked was not running; it was started to take the answer' }, 'person')
}

/** A message to `sessionId` could not be given (see sendForPhone): an answer on its way there was not sent. */
export function itemAnswerNotSent(sessionId: string): void {
  const n = answersStarting.get(sessionId)
  if (n === undefined) return
  answersStarting.delete(sessionId)
  itemAnswerSent(n, false)
}

/** A session started work: the planned or waiting items it links to are in progress. */
export function itemsSessionStartedWork(sessionId: string): void {
  answersStarting.delete(sessionId)
  if (!file) return
  const moved = itemsWorkStarted(saved.items, sessionId, Date.now())
  if (moved.changed.length) save(moved.items)
}

/** Cancels the open items a bot owned, once the bot is removed: nobody else would move them. */
export function cancelBotItems(botId: string): void {
  for (const item of saved.items) {
    if (isClosed(item) || item.owner === 'person' || !('bot' in item.owner) || item.owner.bot !== botId) continue
    changeKeptItem(item.n, { kind: 'cancel', reason: 'the bot was removed' }, 'person')
  }
}

/** Makes a change to item `n` (0 for a new one) as `actor`, and keeps it. */
export function changeKeptItem(n: number, change: ItemChange, actor: ItemActor): ItemChangeResult {
  const number = change.kind === 'add' ? nextItemNumber(saved.items, saved.lastN) : n
  const result = changeItem(saved.items, number, change, actor, { now: Date.now(), working })
  if (result.ok) save(result.items)
  return result
}
