// What was typed and chosen on New session pages, kept until each is started or closed. A pane
// draws only the tab it shows, so a look at another tab or workbench takes the page away; it comes
// back with this. The words, and the folder made for a page with no project, are in the app's
// storage, so they are there too after the window was folded to its icon or the app was started
// again; the rest lasts as long as the window's page does.

import type { VendorId } from '@oyakata/core'
import type { PendingAttachment } from './attachments'
import type { OpenedSessionLink } from '../../shared/openedSessionLink'
import type { WorktreeChoiceValue } from './newSession'
import { loadJson, saveJson } from './storage.ts'

const TEXTS_KEY = 'oyakata.newSessionTexts'
const SCRATCH_KEY = 'oyakata.newSessionScratch'
const ITEMS_KEY = 'oyakata.newSessionItems'
const PULL_REQUESTS_KEY = 'oyakata.newSessionPullRequests'
const LINKS_KEY = 'oyakata.newSessionLinks'
const REFERENCES_KEY = 'oyakata.newSessionReferences'

export interface KeptNewSession {
  attachments: readonly PendingAttachment[]
  /** The name and starting point of its new worktree, with the folder and the name asked for it was chosen under. */
  choice: WorktreeChoiceValue
  cwd: string
  worktreeDraft?: { name: string }
  /** The other agents chosen to get the same message. */
  also?: readonly VendorId[]
}

const pages = new Map<string, KeptNewSession>()

/** The pages open when those closed were last forgotten: undefined before the first time. */
let wasOpen: ReadonlySet<string> | undefined
/** The pages something was kept for before that first time. */
const keptEarly = new Set<string>()

/** Keeps `values` under `key`, one of them just given for the page `id`. */
function savePages(key: string, id: string, values: Record<string, string>): void {
  if (!wasOpen) keptEarly.add(id)
  saveJson(key, values)
}

/** What is kept under `key` for each page, by its ID. */
function readPages(key: string): Record<string, string> {
  const parsed = loadJson(key)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
}

function readPage(key: string, id: string): string | undefined {
  const value = readPages(key)[id]
  return typeof value === 'string' ? value : undefined
}

/** What was typed on a page: undefined when nothing was yet. */
export const newSessionText = (id: string): string | undefined => readPage(TEXTS_KEY, id)

export function saveNewSessionText(id: string, text: string): void {
  savePages(TEXTS_KEY, id, { ...readPages(TEXTS_KEY), [id]: text })
}

/** A title picked from GitHub must not become a shell command, even after reopening the page. */
export const hasNewSessionReference = (id: string): boolean => !!readPage(REFERENCES_KEY, id)

export function setNewSessionReference(id: string, present: boolean): void {
  const refs = readPages(REFERENCES_KEY)
  if (present) refs[id] = '1'
  else delete refs[id]
  savePages(REFERENCES_KEY, id, refs)
}

/** The folder made for a page when no project was chosen. */
export const newSessionScratch = (id: string): string | undefined => readPage(SCRATCH_KEY, id)

export function saveNewSessionScratch(id: string, folder: string): void {
  savePages(SCRATCH_KEY, id, { ...readPages(SCRATCH_KEY), [id]: folder })
}

/** The item a page was opened for (its number): the session is linked to it when it starts. */
export function newSessionItem(id: string): number | undefined {
  const n = Number(readPage(ITEMS_KEY, id))
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** Null: it is no longer for an item. */
export function saveNewSessionItem(id: string, n: number | null): void {
  const { [id]: _was, ...others } = readPages(ITEMS_KEY)
  savePages(ITEMS_KEY, id, n === null ? others : { ...others, [id]: String(n) })
}

/** The pull request a page was opened for, and the main folder of its repository. */
export interface NewSessionPullRequest {
  url: string
  number: number
  title: string
  root: string
}

export function newSessionPullRequest(id: string): NewSessionPullRequest | undefined {
  try {
    const pr = JSON.parse(readPage(PULL_REQUESTS_KEY, id) ?? 'null') as Partial<NewSessionPullRequest> | null
    return pr && typeof pr.url === 'string' && typeof pr.number === 'number' && typeof pr.title === 'string' && typeof pr.root === 'string' ? (pr as NewSessionPullRequest) : undefined
  } catch {
    return undefined
  }
}

export function saveNewSessionPullRequest(id: string, { url, number, title, root }: NewSessionPullRequest): void {
  savePages(PULL_REQUESTS_KEY, id, { ...readPages(PULL_REQUESTS_KEY), [id]: JSON.stringify({ url, number, title, root }) })
}

/** The link a page was opened from: its message is someone else's until the session starts, whatever was changed in it. */
export function newSessionLink(id: string): OpenedSessionLink | undefined {
  try {
    const link = JSON.parse(readPage(LINKS_KEY, id) ?? 'null') as Partial<OpenedSessionLink> | null
    return link && typeof link.prompt === 'string' ? { ...link, prompt: link.prompt, cleaned: link.cleaned === true } : undefined
  } catch {
    return undefined
  }
}

export function saveNewSessionLink(id: string, link: OpenedSessionLink): void {
  savePages(LINKS_KEY, id, { ...readPages(LINKS_KEY), [id]: JSON.stringify(link) })
}

export function keptNewSession(id: string): KeptNewSession | undefined {
  return pages.get(id)
}

export function keepNewSession(id: string, page: KeptNewSession): void {
  pages.set(id, page)
}

/**
 * Forgets the pages started or closed: those open the last time and not in `open`, and the first time
 * all that an earlier run left. What a page opens with is kept a moment before the page is in the
 * state, here or in another window, so one that was never open yet is not taken for a closed one.
 */
export function keepOnlyNewSessions(open: ReadonlySet<string>): void {
  const before = wasOpen
  const closed = (id: string): boolean => !open.has(id) && (before ? before.has(id) : !keptEarly.has(id))
  wasOpen = open
  for (const id of pages.keys()) if (closed(id)) pages.delete(id)
  for (const key of [TEXTS_KEY, SCRATCH_KEY, ITEMS_KEY, PULL_REQUESTS_KEY, LINKS_KEY, REFERENCES_KEY]) {
    const all = Object.entries(readPages(key))
    const kept = all.filter(([id]) => !closed(id))
    if (kept.length < all.length) saveJson(key, Object.fromEntries(kept))
  }
}
