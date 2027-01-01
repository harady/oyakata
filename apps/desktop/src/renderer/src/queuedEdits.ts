// A queued message being changed, kept in this window's storage as it is typed, so that closing the app does not lose
// the words. One saved, canceled or put into the message box is forgotten. One a page now gone left is taken up by the
// page that takes its queue, the first time it gets that queue; found there or not, it is then forgotten, so that it
// is never taken for a message of the same words queued later.

import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.queuedEdits'
/** Tells what this page keeps from what one before it left: a change under way here is not taken up. */
const PAGE = Math.random().toString(36).slice(2)

export interface QueuedEdit {
  /** The words as they are now, and as they were queued. */
  text: string
  was: string
}

/** `codex`: of a Codex follow-up, whose queue the app keeps and hands the page by another way. */
type Kept = Record<string, QueuedEdit & { page: string; codex?: true }>

function readKept(): Kept {
  const raw = loadJson(KEY)
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Kept) : {}
}

/** The change under way in a session's queue; null once there is none. */
export function keepQueuedEdit(sessionId: string, edit: QueuedEdit | null, codex = false): void {
  const kept = readKept()
  if (edit) kept[sessionId] = { text: edit.text, was: edit.was, page: PAGE, ...(codex ? { codex: true as const } : {}) }
  else if (kept[sessionId]?.page === PAGE) delete kept[sessionId]
  else return
  saveJson(KEY, kept)
}

/**
 * The change a page now gone left to one of these messages, which are the queue as this page first gets it: with the
 * message it is of. Forgotten either way.
 */
export function takeQueuedEdit<T extends { text: string }>(sessionId: string, messages: readonly T[], codex = false): { text: string; message: T } | null {
  const kept = readKept()
  const edit = kept[sessionId]
  if (!edit || edit.page === PAGE || !!edit.codex !== codex) return null
  delete kept[sessionId]
  saveJson(KEY, kept)
  const message = messages.find((m) => m.text === edit.was)
  return message && typeof edit.text === 'string' ? { text: edit.text, message } : null
}
