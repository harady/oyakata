// A queued message being changed, kept in the app's page storage as it is typed, so that closing the app does not
// lose the words. One saved, canceled or put into the message box is forgotten. One a page now gone left (the app
// closed, its window closed or loaded again) is taken up by the page that takes its queue; found there or not, it is
// then forgotten, so that it is never taken for a message of the same words queued later. While the page that keeps
// it is still there, another window leaves it alone.

import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.queuedEdits'
/** Tells what this page keeps from what one before it left: a change under way here is not taken up. */
const PAGE = Math.random().toString(36).slice(2)
/** Each page holds a lock of its own name while it is there: it goes with the page, however that goes. */
const LOCK = 'oyakata.page.'
void globalThis.navigator?.locks?.request(LOCK + PAGE, () => new Promise<never>(() => {}))

/** The pages there are now, of every window. */
export async function livePages(): Promise<ReadonlySet<string>> {
  const held = (await globalThis.navigator?.locks?.query())?.held ?? []
  return new Set(held.flatMap((l) => (l.name?.startsWith(LOCK) ? [l.name.slice(LOCK.length)] : [])))
}

/** How long a page that changed a queued message is waited for to go, once its window is told gone. */
export const LEFT_EDIT_WAIT_MS = 2000

/**
 * The pages there are, once each page changing a message queued for these sessions is gone, if it is going: a
 * window closed holds its lock a moment after the app is told, and one taken up then would be the message as it
 * was. Waited for `ms` at the most; `editing`: the sessions whose change is still of a page there then (a window
 * still open, or one that hangs), left as they are.
 */
export async function livePagesOnceEditsLeft(sessionIds: readonly string[], ms = LEFT_EDIT_WAIT_MS): Promise<{ live: ReadonlySet<string>; editing: ReadonlySet<string> }> {
  const until = Date.now() + ms
  for (;;) {
    const live = await livePages()
    const kept = readKept()
    const editing = new Set(sessionIds.filter((id) => kept[id] && kept[id]!.page !== PAGE && live.has(kept[id]!.page)))
    if (!editing.size || Date.now() >= until) return { live, editing }
    await new Promise((done) => setTimeout(done, 50))
  }
}

export interface QueuedEdit {
  /** The words as they are now, and as they were queued. */
  text: string
  was: string
  /** The paths of the files queued with them: two messages may have the same words. */
  files?: readonly string[]
}

const filesOf = (message: { attachments?: readonly { path: string }[] }): string[] => (message.attachments ?? []).map((a) => a.path)

/** `codex`: of a Codex follow-up, whose queue the app keeps and hands the page by another way. */
type Kept = Record<string, QueuedEdit & { page: string; codex?: true }>

function readKept(): Kept {
  const raw = loadJson(KEY)
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Kept) : {}
}

/** The change under way in a session's queue; null once there is none. */
export function keepQueuedEdit(sessionId: string, edit: QueuedEdit | null, codex = false): void {
  const kept = readKept()
  if (edit) kept[sessionId] = { text: edit.text, was: edit.was, files: edit.files ?? [], page: PAGE, ...(codex ? { codex: true as const } : {}) }
  else if (kept[sessionId]?.page === PAGE) delete kept[sessionId]
  else return
  saveJson(KEY, kept)
}

/** Whether words of a Codex follow-up of this session are kept still. */
export function keepsCodexEdit(sessionId: string): boolean {
  return !!readKept()[sessionId]?.codex
}

/**
 * The change a page now gone left to one of these messages, which are the queue as this page gets it: with the
 * message it is of. Forgotten either way, unless `mayComeLater` and it is not among them. `live`: the pages there are
 * (see livePages).
 */
export function takeQueuedEdit<T extends { text: string; attachments?: readonly { path: string }[] }>(sessionId: string, messages: readonly T[], live: ReadonlySet<string>, codex = false, mayComeLater = false): { text: string; message: T } | null {
  const kept = readKept()
  const edit = kept[sessionId]
  if (!edit || edit.page === PAGE || live.has(edit.page) || !!edit.codex !== codex) return null
  const message = messages.find((m) => m.text === edit.was && JSON.stringify(filesOf(m)) === JSON.stringify(edit.files ?? []))
  if (!message && mayComeLater) return null
  delete kept[sessionId]
  saveJson(KEY, kept)
  return message && typeof edit.text === 'string' ? { text: edit.text, message } : null
}
