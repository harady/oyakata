// The messages a chat shows as sent but not yet in the conversation ("Waiting to be read"), kept in
// this window's storage so that a restart does not lose them silently: the agent's own queue goes
// with its process, and what it had not read is gone. After a restart each one is looked for in the
// conversation: found, it was read; not found, it is shown as not delivered, to put back in the box.

import type { SentMessage } from '@oyakata/core'
import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.sentCards'
/** Sessions kept at most: the oldest are let go. */
const KEPT_SESSIONS = 40
/** Longest text kept. One longer is not kept at all, never cut: a cut one put back in the box would look whole. */
const TEXT_MAX = 200_000
/** The conversation's messages named with each, at most: only those of the same words are named (see chat.tsx), so this is never reached in use. */
const BEFORE_MAX = 2000

type Kept = Record<string, { text: string; before?: string[]; files?: number; paths?: string[]; lost?: boolean; sentAt?: number; typedAt?: number; conversation?: string }[]>

/** Each session's messages not shown yet, kept while its chat is not on the page. */
export const sentCards = new Map<string, SentMessage[]>()
const openChats = new Map<string, (message: Omit<SentMessage, 'id'>) => void>()

export function onPhoneSent(id: string, add: (message: Omit<SentMessage, 'id'>) => void): () => void {
  openChats.set(id, add)
  return () => { if (openChats.get(id) === add) openChats.delete(id) }
}

/** The phone has its own copy. Keep one on the computer as well, even when its tab is closed. */
export function phoneSent(id: string, message: Omit<SentMessage, 'id'>): void {
  const show = openChats.get(id)
  if (show) return show(message)
  const previous = sentCards.get(id) ?? restoredSentCards(id)
  const list = [...previous, { ...message, id: Math.max(0, ...previous.map((m) => m.id)) + 1 }]
  sentCards.set(id, list)
  keepSentCards(id, list)
}

function readKept(read: () => unknown): Kept {
  const raw = read()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const kept: Kept = {}
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const cards = list.flatMap((c) => {
      const card = c as { text?: unknown; before?: unknown; files?: unknown; paths?: unknown; lost?: unknown; sentAt?: unknown; typedAt?: unknown; conversation?: unknown } | null
      // A message of files alone has no words.
      if (!card || typeof card.text !== 'string' || (!card.text.trim() && !(typeof card.files === 'number' && card.files > 0)) || card.text.length > TEXT_MAX) return []
      const paths = Array.isArray(card.paths) ? card.paths.filter((p): p is string => typeof p === 'string' && !!p) : []
      const before = Array.isArray(card.before) ? card.before.filter((b): b is string => typeof b === 'string').slice(-BEFORE_MAX) : []
      const time = typeof card.sentAt === 'number' && Number.isFinite(card.sentAt) ? { sentAt: card.sentAt } : {}
      return [{ text: card.text, before, ...time, ...(typeof card.typedAt === 'number' && Number.isFinite(card.typedAt) ? { typedAt: card.typedAt } : {}), ...(typeof card.conversation === 'string' && card.conversation ? { conversation: card.conversation } : {}), ...(typeof card.files === 'number' ? { files: card.files } : {}), ...(paths.length ? { paths } : {}), ...(card.lost === true ? { lost: true } : {}) }]
    })
    if (cards.length) kept[id] = cards
  }
  return kept
}

/**
 * The messages kept for a session before this page was opened, as the chat holds them. Each keeps
 * the conversation's messages it was sent after, so an earlier one of the same words is not taken
 * for it.
 */
export function restoredSentCards(sessionId: string, read: () => unknown = () => loadJson(KEY)): SentMessage[] {
  return (readKept(read)[sessionId] ?? []).map((c, i) => ({ id: i + 1, text: c.text, ...(c.sentAt ? { sentAt: c.sentAt } : {}), ...(c.typedAt ? { typedAt: c.typedAt } : {}), ...(c.conversation ? { conversation: c.conversation } : {}), ...(c.files ? { files: c.files } : {}), ...(c.paths ? { paths: c.paths } : {}), before: c.before ?? [], kept: true, ...(c.lost ? { lost: true } : {}) }))
}

/**
 * Without those sent into another conversation than the session has now: the one it has cannot tell whether they were
 * read. One said to be undelivered already stays, to be put back in the box; so does one kept by an earlier version,
 * which did not note the conversation.
 */
export function ofConversation(cards: SentMessage[], conversation: string | undefined): SentMessage[] {
  const left = cards.filter((c) => c.lost || !c.conversation || !conversation || c.conversation === conversation)
  return left.length === cards.length ? cards : left
}

/** A conversation nothing was recorded in is begun anew under another name: what was sent into it is looked for in the new one. */
export function beganAnew(sessionId: string, conversation: string, read?: () => unknown, write?: (value: unknown) => void): void {
  const cards = sentCards.get(sessionId) ?? restoredSentCards(sessionId, read)
  if (!cards.some((c) => c.conversation === conversation)) return
  const left = cards.map((c) => (c.conversation === conversation ? { ...c, conversation: undefined } : c))
  if (sentCards.has(sessionId)) sentCards.set(sessionId, left)
  keepSentCards(sessionId, left, read, write)
}

/** The sessions a message is kept for that has not been said to be undelivered. */
export function keptSessions(read: () => unknown = () => loadJson(KEY)): string[] {
  return Object.entries(readKept(read)).flatMap(([id, cards]) => (cards.some((c) => !c.lost) ? [id] : []))
}

/** Keeps a session's messages (none: forgets them). What other windows keep for their sessions stays. */
export function keepSentCards(
  sessionId: string,
  cards: readonly SentMessage[],
  read: () => unknown = () => loadJson(KEY),
  write: (value: unknown) => void = (value) => saveJson(KEY, value),
): void {
  const kept = readKept(read)
  // Re-added last, so the oldest are the first let go.
  delete kept[sessionId]
  // A compaction under way is shown as the person's own message and is in the conversation already.
  const own = cards.filter((c) => !c.begun && (c.text.trim() || c.files) && c.text.length <= TEXT_MAX)
  if (own.length) kept[sessionId] = own.map((c) => ({ text: c.text, before: c.before.slice(-BEFORE_MAX), ...(c.sentAt ? { sentAt: c.sentAt } : {}), ...(c.typedAt ? { typedAt: c.typedAt } : {}), ...(c.conversation ? { conversation: c.conversation } : {}), ...(c.files ? { files: c.files } : {}), ...(c.paths?.length ? { paths: [...c.paths] } : {}), ...(c.lost ? { lost: true } : {}) }))
  const ids = Object.keys(kept)
  for (const id of ids.slice(0, Math.max(0, ids.length - KEPT_SESSIONS))) delete kept[id]
  write(kept)
}
