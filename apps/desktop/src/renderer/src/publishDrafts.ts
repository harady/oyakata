// The words written in the commit and pull request dialogs, kept while they are closed and across restarts, for
// each checkout and branch. Each window keeps its own: a window opening a dialog takes in what every window kept
// there, so that none is written over, and from then on keeps all of it as its own.

import { loadJson, saveJson } from './storage.ts'

const KEY = 'oyakata.publishDrafts'
// Only the latest few checkouts and branches are kept: those of branches since merged are not asked for again.
const KEPT = 40

export type PublishDraftKind = 'commit' | 'pr'

/** A commit message (`text`), or a pull request's title and description (`title`, `text`). */
export interface PublishDraft {
  text: string
  title?: string
}

interface Kept extends PublishDraft {
  at: number
}

// What each window keeps, by the checkout and branch: a window's words are never written over by another's.
type Drafts = Record<string, Record<string, Kept>>

const thisPage = Math.random().toString(36).slice(2) + Date.now().toString(36)

function read(): Drafts {
  const parsed = loadJson(KEY)
  return parsed && typeof parsed === 'object' ? (parsed as Drafts) : {}
}

function write(drafts: Drafts): void {
  const latest = (pages: Record<string, Kept>) => Math.max(0, ...Object.values(pages).map((kept) => kept.at))
  const all = Object.entries(drafts).filter(([, pages]) => Object.keys(pages).length)
  all.sort(([, a], [, b]) => latest(b) - latest(a))
  saveJson(KEY, Object.fromEntries(all.slice(0, KEPT)))
}

const keyOf = (kind: PublishDraftKind, folder: string, branch: string) => `${kind}\0${folder}\0${branch}`

/** Now, after all that is kept for it: what is written last is found last, in the same moment too. */
const nextAt = (pages: Record<string, Kept> | undefined) => Math.max(Date.now(), ...Object.values(pages ?? {}).map((kept) => kept.at + 1))

/** Texts put one after another, a blank line apart: an empty one, or one another already holds, is left out. */
export function joinDistinct(texts: readonly (string | undefined)[]): string {
  const all = texts.map((text) => (text ?? '').trim()).filter(Boolean)
  const kept = all.filter((text, i) => !all.some((other, j) => j !== i && other.includes(text) && (other !== text || j < i)))
  return kept.join('\n\n')
}

/**
 * What was written in a dialog for this checkout and branch, in every window, put together. From now on it is
 * this window's to keep. A pull request takes the latest title: another title kept is put before its description.
 */
export function openPublishDraft(kind: PublishDraftKind, folder: string, branch: string): PublishDraft | undefined {
  const drafts = read()
  const key = keyOf(kind, folder, branch)
  const kept = Object.values(drafts[key] ?? {}).sort((a, b) => a.at - b.at)
  if (!kept.length) return undefined
  const title = [...kept].reverse().find((one) => one.title?.trim())?.title
  const texts = kept.map((one) => (one.title?.trim() && one.title !== title ? joinDistinct([one.title, one.text]) : one.text))
  const draft: PublishDraft = kind === 'pr' ? { title: title ?? '', text: joinDistinct(texts) } : { text: joinDistinct(texts) }
  drafts[key] = { [thisPage]: { ...draft, at: nextAt(drafts[key]) } }
  write(drafts)
  return draft
}

/** Keeps this window's words for the checkout and branch; null, or nothing written, lets them go. */
export function keepPublishDraft(kind: PublishDraftKind, folder: string, branch: string, draft: PublishDraft | null): void {
  const drafts = read()
  const key = keyOf(kind, folder, branch)
  const pages = { ...drafts[key] }
  if (draft && (draft.text.trim() || draft.title?.trim())) pages[thisPage] = { ...draft, at: nextAt(pages) }
  else if (pages[thisPage]) delete pages[thisPage]
  else return
  drafts[key] = pages
  write(drafts)
}

/** The commit was made, or the pull request: what every window kept for it is let go. */
export function letPublishDraftGo(kind: PublishDraftKind, folder: string, branch: string): void {
  const drafts = read()
  const key = keyOf(kind, folder, branch)
  if (!drafts[key]) return
  delete drafts[key]
  write(drafts)
}
