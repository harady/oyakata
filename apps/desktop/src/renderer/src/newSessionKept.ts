// What was typed and chosen on New session pages, kept until each is started or closed. A pane
// draws only the tab it shows, so a look at another tab or workbench takes the page away; it comes
// back with this. The words are in this window's storage, so they are there too after the window
// was folded to its icon; the rest lasts as long as the window's page does.

import type { PendingAttachment } from './attachments'
import type { WorktreeChoiceValue } from './newSession'
import { loadJson, saveJson } from './storage'

const TEXTS_KEY = 'oyakata.newSessionTexts'

export interface KeptNewSession {
  attachments: readonly PendingAttachment[]
  /** The name and starting point of its new worktree, with the folder and the name asked for it was chosen under. */
  choice: WorktreeChoiceValue
  cwd: string
  worktreeDraft?: { name: string }
  /** The folder made for it when no project was chosen. */
  madeScratch?: string
}

const pages = new Map<string, KeptNewSession>()

function readTexts(): Record<string, string> {
  const parsed = loadJson(TEXTS_KEY)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
}

/** What was typed on a page: undefined when nothing was yet. */
export function newSessionText(id: string): string | undefined {
  const text = readTexts()[id]
  return typeof text === 'string' ? text : undefined
}

export function saveNewSessionText(id: string, text: string): void {
  saveJson(TEXTS_KEY, { ...readTexts(), [id]: text })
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
  const texts = Object.entries(readTexts())
  const kept = texts.filter(([id]) => open.has(id))
  if (kept.length < texts.length) saveJson(TEXTS_KEY, Object.fromEntries(kept))
}
