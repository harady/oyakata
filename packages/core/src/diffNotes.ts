// Notes left on lines of a folder's changes, for an agent: written one by one on the diff, kept,
// then sent together in one message to a session working there, and marked sent. Kept with the
// app's state, so they outlive a window let go of and a restart.

import type { AppState, Session } from './index.ts'
import type { ChangeGroup } from './branchChanges.ts'
import { newId } from './ids.ts'
import { NOTE_QUOTE_CHARS, type NotePlace } from './documentNotes.ts'
import { isFolderIn } from './worktrees.ts'

export interface DiffNote {
  id: string
  /** The folder whose changes it was left on (as the Changes tab shows them). */
  folder: string
  /** Which of its changes: not committed yet, or committed on the branch. */
  group: ChangeGroup
  /** The file, as the changes name it (from the top of the repository). */
  file: string
  /** Its line in the file as changed (from 1). */
  line: number
  /** What the line said when the note was left, to show with it once the line has moved. */
  text: string
  body: string
  createdAt: number
  /** When it was sent to an agent. Editing it makes it unsent again. */
  sentAt?: number
  /** Resolved notes are kept for reference and skipped when sending notes. */
  resolved?: true
  /** On a document: where its block was, and the part of the block selected (see documentNotes.ts). */
  place?: NotePlace
  quote?: string
}

/**
 * What the id of a note on a document starts with. The id says it, so that an older version, which
 * drops what it does not know of a note, still hands it back as one.
 */
export const DOCUMENT_NOTE = 'docnote'
export const isDocumentNote = (note: Pick<DiffNote, 'id'>): boolean => note.id.startsWith(`${DOCUMENT_NOTE}_`)

/** Notes kept at most (the oldest sent ones go first), and the longest a note may be. */
export const DIFF_NOTES_MAX = 500
export const DIFF_NOTE_CHARS = 8000

const sameFolder = (a: string, b: string) => isFolderIn(a, b) && isFolderIn(b, a)

/** Every note kept for a folder, on its changes and on its documents. */
export function notesInFolder(state: AppState, folder: string): DiffNote[] {
  return (state.diffNotes ?? []).filter((n) => sameFolder(n.folder, folder))
}

/** The notes on a folder's changes, oldest first. */
export function diffNotesOf(state: AppState, folder: string): DiffNote[] {
  return notesInFolder(state, folder).filter((n) => !isDocumentNote(n))
}

function keep(notes: DiffNote[]): DiffNote[] {
  if (notes.length <= DIFF_NOTES_MAX) return notes
  // Over the limit: the oldest sent notes go, then the oldest.
  const over = notes.length - DIFF_NOTES_MAX
  const sent = notes.filter((n) => n.sentAt !== undefined).slice(0, over)
  const gone = new Set(sent.map((n) => n.id))
  const left = notes.filter((n) => !gone.has(n.id))
  return left.slice(Math.max(0, left.length - DIFF_NOTES_MAX))
}

const withNotes = (state: AppState, notes: DiffNote[]): AppState => {
  if (notes.length) return { ...state, diffNotes: keep(notes) }
  const { diffNotes: _gone, ...rest } = state
  return rest
}

/** Leaves a note on a line (a blank one is not left). */
export function addDiffNote(
  state: AppState,
  input: Pick<DiffNote, 'folder' | 'group' | 'file' | 'line' | 'text' | 'body' | 'place' | 'quote'>,
  id: string = newId('n'),
  now = Date.now(),
): AppState {
  const body = input.body.trim().slice(0, DIFF_NOTE_CHARS)
  if (!body || !input.folder || !input.file || !Number.isInteger(input.line) || input.line < 1) return state
  const note: DiffNote = { id, folder: input.folder, group: input.group, file: input.file, line: input.line, text: input.text.slice(0, 500), body, createdAt: now }
  if (input.place) note.place = input.place
  if (input.quote?.trim()) note.quote = input.quote.trim().slice(0, NOTE_QUOTE_CHARS)
  return withNotes(state, [...(state.diffNotes ?? []), note])
}

/** Changes what a note says; it is unsent again. A blank one takes the note away. */
export function editDiffNote(state: AppState, id: string, body: string): AppState {
  const text = body.trim().slice(0, DIFF_NOTE_CHARS)
  if (!text) return removeDiffNotes(state, [id])
  const notes = state.diffNotes ?? []
  if (!notes.some((n) => n.id === id && n.body !== text)) return state
  return withNotes(
    state,
    notes.map((n) => {
      if (n.id !== id) return n
      const { sentAt: _sent, ...rest } = n
      return { ...rest, body: text }
    }),
  )
}

export const canSendDiffNote = (note: DiffNote): boolean => note.resolved !== true

export function setDiffNoteResolved(state: AppState, id: string, resolved: boolean): AppState {
  const notes = state.diffNotes ?? []
  if (!notes.some((note) => note.id === id && Boolean(note.resolved) !== resolved)) return state
  return withNotes(state, notes.map((note) => {
    if (note.id !== id) return note
    if (resolved) return { ...note, resolved: true }
    const { resolved: _resolved, ...reopened } = note
    return reopened
  }))
}

export function removeDiffNotes(state: AppState, ids: readonly string[]): AppState {
  const gone = new Set(ids)
  const notes = state.diffNotes ?? []
  if (!notes.some((n) => gone.has(n.id))) return state
  return withNotes(state, notes.filter((n) => !gone.has(n.id)))
}

export function markDiffNotesSent(state: AppState, ids: readonly string[], now = Date.now()): AppState {
  const sent = new Set(ids)
  const notes = state.diffNotes ?? []
  if (!notes.some((n) => sent.has(n.id))) return state
  return withNotes(state, notes.map((n) => (sent.has(n.id) ? { ...n, sentAt: now } : n)))
}

/**
 * The notes as one message to an agent: for each, its file, its line and what it says, in a
 * fixed form (the note in quotes, its quotes and line breaks escaped), so any agent reads it alike.
 * `excerpt`: the words it is about; `gone`: they are no longer in the file.
 */
export function diffNotesMessage(notes: readonly (Pick<DiffNote, 'file' | 'line' | 'body'> & { excerpt?: string; gone?: true })[]): string {
  const quoted = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`
  return [...notes]
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    .map((n) => {
      return [
        `File: ${n.file}`,
        n.gone ? `Line: ${n.line} when the comment was written; the text below is no longer in the file` : `Line: ${n.line}`,
        ...(n.excerpt ? [`Excerpt: ${quoted(n.excerpt)}`] : []),
        `User comment: ${quoted(n.body)}`,
      ].join('\n')
    })
    .join('\n\n')
}

/**
 * The sessions notes on a folder's changes can go to: agents (not plain shells) working in that
 * folder, in a folder in it, or in one it is in, or given it as one of their project's
 * (`givenTo`); the one shown first, then the latest to work.
 */
export function diffNoteTargets(state: AppState, folder: string, shownId: string | null, givenTo: (session: Session) => boolean = () => false): Session[] {
  return state.sessions
    .filter((s) => !s.draft && !s.archived && s.vendor !== 'shell' && (isFolderIn(s.cwd, folder) || isFolderIn(folder, s.cwd) || givenTo(s)))
    .sort((a, b) => Number(b.id === shownId) - Number(a.id === shownId) || (b.lastActiveAt ?? b.createdAt) - (a.lastActiveAt ?? a.createdAt))
}

function parsePlace(raw: unknown): NotePlace | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  const mark = (v: unknown): v is string => typeof v === 'string' && v.length <= 40
  if (!mark(p.document) || !mark(p.block) || !p.block || !mark(p.before) || !mark(p.after)) return null
  if (typeof p.index !== 'number' || !Number.isInteger(p.index) || p.index < 0) return null
  return { document: p.document, index: p.index, block: p.block, before: p.before, after: p.after, ...(p.alike === 'words' || p.alike === 'around' ? { alike: p.alike } : {}) }
}

/** Notes as saved state has them, cleaned: what cannot be read is left out. */
export function parseDiffNotes(raw: unknown): DiffNote[] {
  if (!Array.isArray(raw)) return []
  const out: DiffNote[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const n = x as Record<string, unknown>
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
    const id = str(n.id, 100)
    const folder = str(n.folder, 4000)
    const file = str(n.file, 4000)
    const body = str(n.body, DIFF_NOTE_CHARS).trim()
    const line = typeof n.line === 'number' && Number.isInteger(n.line) && n.line > 0 ? n.line : 0
    const createdAt = typeof n.createdAt === 'number' && Number.isFinite(n.createdAt) ? n.createdAt : 0
    const group: ChangeGroup = n.group === 'committed' ? 'committed' : 'uncommitted'
    if (!id || !folder || !file || !body || !line) continue
    const note: DiffNote = { id, folder, group, file, line, text: str(n.text, 500), body, createdAt }
    if (typeof n.sentAt === 'number' && Number.isFinite(n.sentAt)) note.sentAt = n.sentAt
    if (n.resolved === true) note.resolved = true
    const quote = str(n.quote, NOTE_QUOTE_CHARS).trim()
    if (quote) note.quote = quote
    const place = parsePlace(n.place)
    if (place) note.place = place
    out.push(note)
  }
  return keep(out)
}
