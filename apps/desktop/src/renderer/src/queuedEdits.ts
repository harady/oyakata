// A queued message being changed, kept in this window's storage as it is typed, so that closing the app does not lose
// the words. One saved, canceled or put into the message box is forgotten. One a page now gone left is taken up by the
// page that takes its queue.

import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.queuedEdits'
/** Tells what this page keeps from what one before it left: a change under way here is not taken up. */
const PAGE = Math.random().toString(36).slice(2)

export interface QueuedEdit {
  /** The words as they are now, and as they were queued. */
  text: string
  was: string
}

type Kept = Record<string, QueuedEdit & { page: string }>

function readKept(): Kept {
  const raw = loadJson(KEY)
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Kept) : {}
}

/** The change under way in a session's queue; null once there is none. */
export function keepQueuedEdit(sessionId: string, edit: QueuedEdit | null): void {
  const kept = readKept()
  if (edit) kept[sessionId] = { text: edit.text, was: edit.was, page: PAGE }
  else if (kept[sessionId]?.page === PAGE) delete kept[sessionId]
  else return
  saveJson(KEY, kept)
}

/**
 * The change a page now gone left to one of these messages, taken so that it is given back once: with the message it
 * is of. None of them is it: it stays.
 */
export function takeQueuedEdit<T extends { text: string }>(sessionId: string, messages: readonly T[]): { text: string; message: T } | null {
  const kept = readKept()
  const edit = kept[sessionId]
  if (!edit || edit.page === PAGE || typeof edit.text !== 'string') return null
  const message = messages.find((m) => m.text === edit.was)
  if (!message) return null
  delete kept[sessionId]
  saveJson(KEY, kept)
  return { text: edit.text, message }
}
