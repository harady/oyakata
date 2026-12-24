// Notes left on the blocks of a rendered document (a paragraph, a heading, a list item, a code
// block, a table), for an agent. They are kept with the notes on changes (diffNotes.ts) and are
// sent the same way. A document is rewritten while notes wait on it, so each remembers the block
// it was left on, and is found again only where there is no doubt: a note whose block cannot be
// told apart any more is shown as having lost its text, never on another block.

import type { AppState } from './index.ts'
import { addDiffNote, diffNotesMessage, isDocumentNote, notesInFolder, DOCUMENT_NOTE, type DiffNote } from './diffNotes.ts'
import { newId } from './ids.ts'

/** A block of a document, as it is read: its words (see blockWords) and the line of the file it starts on. */
export interface DocumentBlock {
  line: number
  text: string
}

/** What a note remembers of the document it was left on, to find its block again. */
export interface NotePlace {
  /** The whole document, and which of its blocks it was. */
  document: string
  index: number
  /** The block, and the blocks before and after it (see markOf). */
  block: string
  before: string
  after: string
  /** Another block said the same: in its words, or in the words of the blocks around it too. */
  alike?: 'words' | 'around'
}

/** Longest quoted part of a block kept with a note. */
export const NOTE_QUOTE_CHARS = 500

/** The words of a block, with every run of white space as one space. */
export const blockWords = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A short mark of a text: the same text gives the same mark. */
export function markOf(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return `${(b >>> 0).toString(36)}.${(a >>> 0).toString(36)}.${text.length.toString(36)}`
}

/** A document's blocks with their marks, worked out once for all the notes on it. */
export interface MarkedDocument {
  blocks: readonly DocumentBlock[]
  mark: string
  marks: readonly string[]
  /** Which blocks have each mark. */
  at: ReadonlyMap<string, readonly number[]>
}

export function markDocument(blocks: readonly DocumentBlock[]): MarkedDocument {
  const marks = blocks.map((b) => markOf(b.text))
  const at = new Map<string, number[]>()
  marks.forEach((mark, i) => {
    const same = at.get(mark)
    if (same) same.push(i)
    else at.set(mark, [i])
  })
  // Of the blocks and their order alone: a blank line added between two changes no block.
  return { blocks, marks, at, mark: markOf(marks.join('\n')) }
}

/** The blocks that say what a note's did, with the same blocks before and after them. */
const sameAround = (document: MarkedDocument, place: Pick<NotePlace, 'block' | 'before' | 'after'>): number[] =>
  (document.at.get(place.block) ?? []).filter((i) => (document.marks[i - 1] ?? '') === place.before && (document.marks[i + 1] ?? '') === place.after)

/** What a note left on a block remembers of it. */
export function placeInDocument(document: MarkedDocument, index: number): NotePlace {
  const block = document.marks[index]!
  const place: NotePlace = { document: document.mark, index, block, before: document.marks[index - 1] ?? '', after: document.marks[index + 1] ?? '' }
  if (sameAround(document, place).length > 1) return { ...place, alike: 'around' }
  return document.at.get(block)!.length > 1 ? { ...place, alike: 'words' } : place
}

/**
 * The block a note belongs to in the document as it is now, or null when that is in doubt. In a
 * document that changed, the block must say exactly what it said; when several do, or did when
 * the note was left (the one left may be another), the blocks on both sides must be the same too.
 */
export function findNoteBlock(document: MarkedDocument, note: Pick<DiffNote, 'text' | 'place'>): number | null {
  const { place } = note
  const only = (found: readonly number[]) => (found.length === 1 ? found[0]! : null)
  if (!place) {
    // An older version kept the note without its place: its text alone must tell the block.
    return only(document.blocks.flatMap((b, i) => (note.text && b.text.slice(0, 500) === note.text ? [i] : [])))
  }
  if (place.document === document.mark) return document.marks[place.index] === place.block ? place.index : null
  if (place.alike === 'around') return null
  const same = document.at.get(place.block) ?? []
  return !place.alike && same.length === 1 ? same[0]! : only(sameAround(document, place))
}

/** The notes on a document of a folder, oldest first. `file` is its path from the folder. */
export function documentNotesOf(state: AppState, folder: string, file: string): DiffNote[] {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(folder)
  const name = (path: string) => (windows ? path.replaceAll('\\', '/').toLowerCase() : path)
  return notesInFolder(state, folder).filter((n) => isDocumentNote(n) && name(n.file) === name(file))
}

/** Leaves a note on a block of a document (a blank one is not left). */
export function addDocumentNote(
  state: AppState,
  input: Pick<DiffNote, 'folder' | 'file' | 'line' | 'text' | 'body' | 'place' | 'quote'>,
  id: string = newId(DOCUMENT_NOTE),
  now = Date.now(),
): AppState {
  return addDiffNote(state, { ...input, group: 'uncommitted' }, id, now)
}

/**
 * Notes on a document as one message, as notes on changes are sent, with the words each is about.
 * `lineOf`: the line its block starts on now, or null when the block is no longer there.
 */
export function documentNotesMessage(notes: readonly DiffNote[], lineOf: (note: DiffNote) => number | null): string {
  return diffNotesMessage(notes.map((n) => {
    const line = lineOf(n)
    return { file: n.file, line: line ?? n.line, body: n.body, excerpt: n.quote ?? n.text, ...(line === null ? { gone: true } : {}) }
  }))
}
