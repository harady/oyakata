// What was typed and chosen on New session pages, kept until each is started or closed. A pane
// draws only the tab it shows, so a look at another tab or workbench takes the page away; it comes
// back with this. The words, and the folder made for a page with no project, are in the app's
// storage, so they are there too after the window was folded to its icon or the app was started
// again; the rest lasts as long as the window's page does.

import type { VendorId } from '@oyakata/core'
import type { PendingAttachment } from './attachments'
import type { WorktreeChoiceValue } from './newSession'
import { loadJson, saveJson } from './storage'

const TEXTS_KEY = 'oyakata.newSessionTexts'
const SCRATCH_KEY = 'oyakata.newSessionScratch'
const ITEMS_KEY = 'oyakata.newSessionItems'
const PULL_REQUESTS_KEY = 'oyakata.newSessionPullRequests'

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
  saveJson(TEXTS_KEY, { ...readPages(TEXTS_KEY), [id]: text })
}

/** The folder made for a page when no project was chosen. */
export const newSessionScratch = (id: string): string | undefined => readPage(SCRATCH_KEY, id)

export function saveNewSessionScratch(id: string, folder: string): void {
  saveJson(SCRATCH_KEY, { ...readPages(SCRATCH_KEY), [id]: folder })
}

/** The item a page was opened for (its number): the session is linked to it when it starts. */
export function newSessionItem(id: string): number | undefined {
  const n = Number(readPage(ITEMS_KEY, id))
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** Null: it is no longer for an item. */
export function saveNewSessionItem(id: string, n: number | null): void {
  const { [id]: _was, ...others } = readPages(ITEMS_KEY)
  saveJson(ITEMS_KEY, n === null ? others : { ...others, [id]: String(n) })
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
  saveJson(PULL_REQUESTS_KEY, { ...readPages(PULL_REQUESTS_KEY), [id]: JSON.stringify({ url, number, title, root }) })
}

export function keptNewSession(id: string): KeptNewSession | undefined {
  return pages.get(id)
}

export function keepNewSession(id: string, page: KeptNewSession): void {
  pages.set(id, page)
}

/** Forgets the pages started or closed: all but `open`. */
export function keepOnlyNewSessions(open: ReadonlySet<string>): void {
  for (const id of pages.keys()) if (!open.has(id)) pages.delete(id)
  for (const key of [TEXTS_KEY, SCRATCH_KEY, ITEMS_KEY, PULL_REQUESTS_KEY]) {
    const all = Object.entries(readPages(key))
    const kept = all.filter(([id]) => open.has(id))
    if (kept.length < all.length) saveJson(key, Object.fromEntries(kept))
  }
}
