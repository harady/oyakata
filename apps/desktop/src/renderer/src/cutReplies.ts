// What there was of the replies Codex was cut short in (see reply-cut in core): it keeps none of it,
// so the words the person was reading are kept here, in this window's storage, and are where they
// were when the conversation is opened again. The agent itself does not know them.

import { useCallback, useSyncExternalStore } from 'react'
import type { CutReply } from '@oyakata/core'
import { createListeners } from './listeners.ts'
import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.cutReplies'
/** Kept of one conversation, at most: the oldest are let go. */
const KEPT_EACH = 20
/** Characters kept in all: the conversations cut longest ago are let go first. */
const KEPT_CHARS = 1_000_000

type Kept = Record<string, CutReply[]>
const NONE: readonly CutReply[] = []

export function readCutReplies(raw: unknown): Kept {
  const kept: Kept = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return kept
  for (const [threadId, list] of Object.entries(raw as Record<string, unknown>)) {
    const cuts = (Array.isArray(list) ? list : []).flatMap((value): CutReply[] => {
      const c = value as { turnId?: unknown; at?: unknown; messageId?: unknown; text?: unknown } | null
      if (typeof c?.at !== 'number' || typeof c.messageId !== 'string' || typeof c.text !== 'string') return []
      return [{ threadId, ...(typeof c.turnId === 'string' ? { turnId: c.turnId } : {}), at: c.at, item: { kind: 'text', id: `cut:${c.messageId}`, text: c.text, messageId: c.messageId } }]
    })
    if (cuts.length) kept[threadId] = cuts
  }
  return kept
}

/** With one more, its conversation put last. The same one, told to another window too, is kept once. */
export function withCutReply(kept: Kept, cut: CutReply, chars = KEPT_CHARS): Kept {
  const { [cut.threadId]: own = [], ...others } = kept
  const all: [string, CutReply[]][] = [...Object.entries(others), [cut.threadId, [...own.filter((c) => c.item.id !== cut.item.id), cut].slice(-KEPT_EACH)]]
  const size = (list: CutReply[]) => list.reduce((sum, c) => sum + c.item.text.length, 0)
  let total = all.reduce((sum, [, list]) => sum + size(list), 0)
  while (all.length > 1 && total > chars) total -= size(all.shift()![1])
  return Object.fromEntries(all)
}

const shown = new Map<string, readonly CutReply[]>()
const listeners = createListeners()

export function keepCutReply(cut: CutReply): void {
  const kept = withCutReply(readCutReplies(loadJson(KEY)), cut)
  saveJson(KEY, Object.fromEntries(Object.entries(kept).map(([id, list]) => [id, list.map((c) => ({ turnId: c.turnId, at: c.at, messageId: c.item.messageId, text: c.item.text }))])))
  shown.set(cut.threadId, kept[cut.threadId]!)
  listeners.tell()
}

/** The replies of a conversation that were cut short, in the order they were (see withCutReplies). */
export function useCutReplies(threadId: string | undefined): readonly CutReply[] {
  return useSyncExternalStore(listeners.subscribe, useCallback(() => {
    if (!threadId) return NONE
    let cuts = shown.get(threadId)
    if (!cuts) shown.set(threadId, (cuts = readCutReplies(loadJson(KEY))[threadId] ?? NONE))
    return cuts
  }, [threadId]))
}
