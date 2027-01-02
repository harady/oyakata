// A queued message being changed, kept in the app's page storage as it is typed, so that closing the app does not
// lose the words. One saved, canceled or put into the message box is forgotten. One a page now gone left (the app
// closed, its window closed or loaded again) is taken up by the page that takes its queue; found there or not, it is
// then forgotten, so that it is never taken for a message of the same words queued later. While the page that keeps
// it is still there, another window leaves it alone.

import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.queuedEdits'
/** Where they are kept: another window is told of a change to it. */
export const QUEUED_EDITS_KEY = KEY
/** Tells what this page keeps from what one before it left: a change under way here is not taken up. */
const PAGE = Math.random().toString(36).slice(2)
/**
 * A page that changes a queued message holds a lock of its own name while it is there: it goes with the page, however
 * that goes. Asked for as the first change begins, not as the page loads: the locks slow a start that needs none.
 */
const LOCK = 'oyakata.page.'
let holding = false
function holdPage(): void {
  if (holding) return
  holding = true
  void globalThis.navigator?.locks?.request(LOCK + PAGE, () => new Promise<never>(() => {}))
}

/**
 * The pages that keep a change now and are there no longer. Only these are taken from: a change kept from now on is
 * never of one of them. With no change of another page kept, the locks are not asked.
 */
export async function gonePages(): Promise<ReadonlySet<string>> {
  const pages = Object.values(readKept()).map((edit) => edit.page).filter((page) => page !== PAGE)
  if (!pages.length) return new Set()
  const { held = [], pending = [] } = (await globalThis.navigator?.locks?.query()) ?? {}
  // One asked for and not yet given is of a page that is there.
  const there = new Set([...held, ...pending].map((lock) => lock.name))
  return new Set(pages.filter((page) => !there.has(LOCK + page)))
}

/** How long a page that changed a queued message is waited for to go, once its window is told gone. */
export const LEFT_EDIT_WAIT_MS = 2000

/**
 * The pages gone, once each page changing a message queued for these sessions is gone, if it is going: a
 * window closed holds its lock a moment after the app is told, and one taken up then would be the message as it
 * was. Waited for `ms` at the most; `editing`: the sessions whose change is still of a page there then (a window
 * still open, or one that hangs), left as they are.
 */
export async function gonePagesOnceEditsLeft(sessionIds: readonly string[], ms = LEFT_EDIT_WAIT_MS): Promise<{ gone: ReadonlySet<string>; editing: ReadonlySet<string> }> {
  const until = Date.now() + ms
  for (;;) {
    const gone = await gonePages()
    const kept = readKept()
    const editing = new Set(sessionIds.filter((id) => keptFor(kept, id).some(([, edit]) => edit.page !== PAGE && !gone.has(edit.page))))
    if (!editing.size || Date.now() >= until) return { gone, editing }
    await new Promise((done) => setTimeout(done, 50))
  }
}

export interface QueuedEdit {
  /** The words as they are now, and as they were queued. */
  text: string
  was: string
  /** The paths of the files queued with them: two messages may have the same words. */
  files?: readonly string[]
  /** A Codex follow-up's number in its queue. */
  id?: number
}

const filesOf = (message: { attachments?: readonly { path: string }[] }): string[] => (message.attachments ?? []).map((a) => a.path)

/**
 * One for each session and page: windows changing messages of the same queue each keep their own. A page also keeps,
 * apart from its own, the words it is taking up from one gone. `codex`: of a
 * Codex follow-up, whose queue the app keeps and hands the page by another way.
 */
type Kept = Record<string, QueuedEdit & { page: string; codex?: true }>

const keyOf = (sessionId: string, page: string, of?: string | number) => sessionId + '\n' + page + (of === undefined ? '' : '\n' + of)
/** The session a stored change is of; one an earlier version kept is stored under the session alone. */
const sessionOfKept = (key: string): string => key.split('\n')[0]!
const keptFor = (kept: Kept, sessionId: string) => Object.entries(kept).filter(([key]) => sessionOfKept(key) === sessionId)

function readKept(): Kept {
  const raw = loadJson(KEY)
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Kept) : {}
}

/**
 * The change under way in a session's queue; null once there is none. `of`: the message whose words, left by another
 * window, are being taken up: they are kept beside the change this page has under way, not over it.
 */
export function keepQueuedEdit(sessionId: string, edit: QueuedEdit | null, codex = false, of?: string | number): void {
  // Before anything is written: another window never finds these words with no page holding them.
  holdPage()
  const kept = readKept()
  const key = keyOf(sessionId, PAGE, of)
  if (edit) kept[key] = { text: edit.text, was: edit.was, files: edit.files ?? [], page: PAGE, ...(codex ? { codex: true as const, id: edit.id } : {}) }
  else if (kept[key]) delete kept[key]
  else return
  saveJson(KEY, kept)
}

/** The sessions a change is kept for by a page not among these gone ones. */
export function sessionsKept(gone: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(Object.entries(readKept()).filter(([, edit]) => !gone.has(edit.page)).map(([key]) => sessionOfKept(key)))
}

/** Which changes are kept for a session, whatever their words. */
export function keptChanges(sessionId: string): string {
  return keptFor(readKept(), sessionId).map(([key]) => key).sort().join()
}

/** Whether words of a Codex follow-up of this session are kept still. */
export function keepsCodexEdit(sessionId: string): boolean {
  return keptFor(readKept(), sessionId).some(([, edit]) => edit.codex)
}

/**
 * A change a page now gone left to one of these messages, which are the queue as this page gets it: with the
 * message it is of. Asked again for the next, as each of several windows may have left one. Forgotten either way, unless `mayComeLater` and it is not among them. `gone`: the pages that are
 * there no longer (see gonePages). `pick`: which of the messages of the same words and files, for a queue
 * that is not taken from meanwhile (see eachToItsOwn).
 */
export function takeQueuedEdit<T extends { text: string; attachments?: readonly { path: string }[] }>(sessionId: string, messages: readonly T[], gone: ReadonlySet<string>, codex = false, mayComeLater = false, pick: (matches: readonly T[], of?: number) => T | undefined = (matches) => matches[0]): { text: string; message: T } | null {
  const kept = readKept()
  let forgot = false
  for (const [key, edit] of keptFor(kept, sessionId)) {
    if (!gone.has(edit.page) || !!edit.codex !== codex) continue
    const matches = messages.filter((m) => m.text === edit.was && JSON.stringify(filesOf(m)) === JSON.stringify(edit.files ?? []))
    const message = matches.length ? pick(matches, edit.id) : undefined
    if (!message && mayComeLater) continue
    delete kept[key]
    forgot = true
    if (!message || typeof edit.text !== 'string') continue
    saveJson(KEY, kept)
    return { text: edit.text, message }
  }
  if (forgot) saveJson(KEY, kept)
  return null
}

/**
 * Changes of different follow-ups go to different ones, also when they have the same words; those of one go to
 * the same. Its number tells which, but not once the app was closed, as the queue is then numbered anew.
 */
export function eachToItsOwn<T extends { id: number }>(): (matches: readonly T[], of?: number) => T | undefined {
  const taken = new Map<T, number | undefined>()
  return (matches, of) => {
    const free = matches.filter((m) => !taken.has(m))
    const message = matches.find((m) => taken.has(m) && taken.get(m) === of) ?? free.find((m) => m.id === of) ?? free[0] ?? matches[0]
    if (message && !taken.has(message)) taken.set(message, of)
    return message
  }
}
