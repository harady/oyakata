// The messages a chat shows as sent but not yet in the conversation ("Waiting to be read"), kept in
// this window's storage so that a restart does not lose them silently: the agent's own queue goes
// with its process, and what it had not read is gone. After a restart each one is looked for in the
// conversation: found, it was read; not found, it is shown as not delivered, to put back in the box.

import type { SentMessage } from '@oyakata/core'
import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.sentCards'
/** Sessions kept at most: the oldest are let go. */
const KEPT_SESSIONS = 40
/** Longest text kept: a message pasted whole is not worth the storage. */
const TEXT_MAX = 20_000

type Kept = Record<string, { text: string; files?: number; lost?: boolean }[]>

function readKept(read: () => unknown): Kept {
  const raw = read()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const kept: Kept = {}
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const cards = list.flatMap((c) => {
      const card = c as { text?: unknown; files?: unknown; lost?: unknown } | null
      if (!card || typeof card.text !== 'string' || !card.text.trim()) return []
      return [{ text: card.text.slice(0, TEXT_MAX), ...(typeof card.files === 'number' ? { files: card.files } : {}), ...(card.lost === true ? { lost: true } : {}) }]
    })
    if (cards.length) kept[id] = cards
  }
  return kept
}

/** The messages kept for a session before this page was opened, as the chat holds them (none read yet). */
export function restoredSentCards(sessionId: string, read: () => unknown = () => loadJson(KEY)): SentMessage[] {
  return (readKept(read)[sessionId] ?? []).map((c, i) => ({ id: i + 1, text: c.text, ...(c.files ? { files: c.files } : {}), before: [], ...(c.lost ? { lost: true } : {}) }))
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
  const own = cards.filter((c) => !c.begun && c.text.trim())
  if (own.length) kept[sessionId] = own.map((c) => ({ text: c.text.slice(0, TEXT_MAX), ...(c.files ? { files: c.files } : {}), ...(c.lost ? { lost: true } : {}) }))
  const ids = Object.keys(kept)
  for (const id of ids.slice(0, Math.max(0, ids.length - KEPT_SESSIONS))) delete kept[id]
  write(kept)
}
