// Notes on a rendered document, for an agent (see documentNotes.ts in @oyakata/core): a "+" at
// each block to leave one, the notes under their blocks, those whose text is gone above the
// document, and the bar that sends them together. A box being written in outlives a change to the
// document and a look at its source: an agent may well rewrite the file meanwhile.

import { Children, createContext, isValidElement, useContext, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { blockWords, findNoteBlock, markDocument, NOTE_QUOTE_CHARS, placeInDocument, type DiffNote, type DocumentBlock } from '@oyakata/core'
import { NoteCard, NoteEditor, NotesBar, type NoteTarget } from './diffNotes'
import { t } from './i18n'
import { keptWords } from './keptWords'

/** What a document is given to keep notes on it. */
export interface DocumentNotes {
  /** The document's notes, oldest first. */
  notes: readonly DiffNote[]
  targets: readonly NoteTarget[]
  add: (note: Pick<DiffNote, 'line' | 'text' | 'body' | 'place' | 'quote'>) => void
  edit: (id: string, body: string) => void
  resolve: (id: string, resolved: boolean) => void
  remove: (ids: readonly string[]) => void
  /** Sends the notes to a session in one message, with the line each block is on now (null: gone); whether it went. */
  send: (targetId: string, ids: readonly string[], lineOf: (note: DiffNote) => number | null) => Promise<boolean>
  copy: (ids: readonly string[], lineOf: (note: DiffNote) => number | null) => void
}

// ---- Reading the blocks ------------------------------------------------------------------------

/** A node of the tree the document is drawn from, as far as it is read here. */
interface TreeNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: TreeNode[]
  position?: { start: { line: number } }
}

const WHOLE = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'table'])
/** What stands in a list item as blocks of its own, not as the item's words. */
const APART = new Set([...WHOLE, 'ul', 'ol', 'blockquote'])

function wordsOf(node: TreeNode, item = false): string {
  if (node.type === 'text') return node.value ?? ''
  if (node.tagName === 'br') return ' '
  if (node.tagName === 'img') return String(node.properties?.alt || node.properties?.src || '')
  const words = (node.children ?? []).map((child) => (item && APART.has(child.tagName ?? '') ? ' ' : wordsOf(child))).join('')
  return node.tagName === 'td' || node.tagName === 'th' ? `${words} ` : words
}

/** Lists the blocks a note can be left on into `blocks`, and numbers them in the tree. */
export function readBlocks(blocks: DocumentBlock[], linesBefore: number) {
  const visit = (node: TreeNode): void => {
    const tag = node.tagName ?? ''
    if ((WHOLE.has(tag) || tag === 'li') && node.position) {
      const text = blockWords(wordsOf(node, tag === 'li'))
      if (text) {
        node.properties = { ...node.properties, dataNoteBlock: blocks.length }
        blocks.push({ line: node.position.start.line + linesBefore, text })
      }
    }
    if (!WHOLE.has(tag)) node.children?.forEach(visit)
  }
  return () => (tree: TreeNode) => {
    blocks.length = 0
    visit(tree)
  }
}

// ---- What is being written ---------------------------------------------------------------------

/** A new note being written. Its body changes in place: nothing is drawn again as one types. */
interface Draft extends Pick<DiffNote, 'line' | 'text' | 'place' | 'quote'> {
  key: number
  body: string
  /** Written before the app was opened again. */
  left?: boolean
}
/** The new notes being written, by file. (Changes to notes there are: see NoteEditor.) */
const writing = new Map<string, Draft[]>()
/** The same over a restart, but for boxes with nothing in them. */
const unfinished = keptWords('oyakata.documentNoteDrafts')
let nextDraft = 0

function writingIn(path: string): Draft[] {
  const now = writing.get(path) ?? readUnfinished(unfinished.get(path))
  writing.set(path, now)
  return now
}

function readUnfinished(text: string | undefined): Draft[] {
  try {
    const list = JSON.parse(text ?? '[]') as unknown
    return (Array.isArray(list) ? (list as Partial<Draft>[]) : []).flatMap((d) =>
      d && typeof d.body === 'string' && typeof d.text === 'string' && typeof d.line === 'number' ? [{ ...(d as Draft), key: ++nextDraft, left: true }] : [])
  } catch {
    return []
  }
}

function keepUnfinished(path: string, drafts: readonly Draft[]): void {
  const written = drafts.filter((d) => d.body.trim()).map(({ key: _key, left: _left, ...d }) => d)
  if (written.length) unfinished.set(path, JSON.stringify(written))
  else if (unfinished.has(path)) unfinished.delete(path)
}

// ---- The pieces --------------------------------------------------------------------------------

interface OnBlocks {
  /** What shows under a block, or nothing. */
  under: (index: number) => ReactNode
  start: (index: number, quote: string) => void
  lineOf: (index: number) => number
}
const OnBlocksContext = createContext<OnBlocks | null>(null)

/** The words of a range of the document, without those of the notes in it. */
export function wordsInRange(range: Range): string {
  const part = range.cloneContents()
  part.querySelectorAll('.diff-notes, .quote-selection').forEach((el) => el.remove())
  return part.textContent ?? ''
}

/** The part of a block selected, when the whole selection is in it. */
function selectedIn(block: Element | null): string {
  const selection = window.getSelection()
  if (!block || !selection || selection.isCollapsed || !selection.rangeCount) return ''
  const range = selection.getRangeAt(0)
  if (!block.contains(range.startContainer)) return ''
  if (block.contains(range.endContainer)) return blockWords(wordsInRange(range))
  // A triple click ends at the start of the next block.
  const inside = range.cloneRange()
  inside.setEnd(block, block.childNodes.length)
  const words = blockWords(wordsInRange(inside))
  return words === blockWords(wordsInRange(range)) ? words : ''
}

type BlockProps = { node?: unknown; className?: string; children?: ReactNode }

/** A block of the document drawn as `tag`, with its "+" and its notes. */
function NotedBlock({ tag: Tag, node, children, ...rest }: BlockProps & { tag: string }) {
  const on = useContext(OnBlocksContext)
  const index = (node as TreeNode | undefined)?.properties?.dataNoteBlock
  const { 'data-note-block': _index, ...props } = rest as Record<string, unknown>
  const Drawn = Tag as 'p'
  // A code block comes drawn, by the caller.
  const plain = Tag === 'pre' ? children : <Drawn {...props}>{children}</Drawn>
  if (!on || typeof index !== 'number') return <>{plain}</>
  const label = t('Add a note on line {n}', { n: on.lineOf(index) })
  const add = (
    <button type="button" className="diff-note-add" aria-label={label} title={label}
      // The selection stays, to be quoted.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation()
        on.start(index, selectedIn(e.currentTarget.closest('.note-block')))
      }} />
  )
  const under = on.under(index)
  const className = `note-block${props.className ? ` ${String(props.className)}` : ''}`
  if (Tag === 'pre' || Tag === 'table') return <><div className="note-block">{add}{plain}</div>{under}</>
  if (Tag !== 'li') return <><Drawn {...props} className={className}>{add}{children}</Drawn>{under}</>
  // An item's notes come after its own words, before the lists in it.
  const parts = Children.toArray(children)
  const list = parts.findIndex((part) => isValidElement(part) && (part.type === 'ul' || part.type === 'ol'))
  const words = list < 0 ? parts : parts.slice(0, list)
  return <Drawn {...props} className={className}>{add}{words}{under}{list < 0 ? null : parts.slice(list)}</Drawn>
}

const drawnAs = (tag: string) => function Noted(props: BlockProps) { return <NotedBlock tag={tag} {...props} /> }

/** How the blocks are drawn, for react-markdown. They stay the same functions, so a box in them is kept. */
export const NOTED = { p: drawnAs('p'), h1: drawnAs('h1'), h2: drawnAs('h2'), h3: drawnAs('h3'), h4: drawnAs('h4'), h5: drawnAs('h5'), h6: drawnAs('h6'), li: drawnAs('li'), table: drawnAs('table') }
/** A code block or a diagram, drawn by the caller, with its "+" and its notes. */
export const NotedCode = drawnAs('pre')

/** The document with its notes: `children` is it as drawn, from which `blocks` were read. */
export function DocumentWithNotes({ path, notes, blocks, children, bar }: {
  path: string
  notes: DocumentNotes
  blocks: readonly DocumentBlock[]
  children: ReactNode
  /** Where the bar goes, given it and the notes whose text is gone. */
  bar: (bar: ReactNode, gone: ReactNode, document: ReactNode) => ReactNode
}) {
  const drafts = writingIn(path)
  const [, setTurn] = useState(0)
  const document = useMemo(() => markDocument(blocks), [blocks])
  const places = useMemo(() => new Map(notes.notes.map((n) => [n.id, findNoteBlock(document, n)] as const)), [document, notes.notes])
  const redraw = () => setTurn((n) => n + 1)
  const drop = (draft: Draft) => {
    const at = drafts.indexOf(draft)
    if (at >= 0) drafts.splice(at, 1)
    keepUnfinished(path, drafts)
    redraw()
  }
  const lineOf = (note: DiffNote) => {
    const index = places.get(note.id) ?? null
    return index === null ? null : blocks[index]!.line
  }
  const card = (note: DiffNote, gone = false) => (
    <NoteCard key={note.id} note={note} showLine={gone} gone={gone}
      onEdit={(body) => notes.edit(note.id, body)} onResolve={(resolved) => notes.resolve(note.id, resolved)} onRemove={() => notes.remove([note.id])} />
  )
  const box = (draft: Draft) => (
    <NoteEditor key={draft.key} initial={draft.body} saveLabel={t('Add note')} quote={draft.quote} left={draft.left === true}
      onChange={(body) => {
        draft.body = body
        keepUnfinished(path, drafts)
      }}
      onSave={(body) => {
        const { key: _key, left: _left, ...note } = draft
        notes.add({ ...note, body })
        drop(draft)
      }}
      onCancel={() => drop(draft)} />
  )
  const cards = new Map<number, ReactNode[]>()
  const put = (index: number, what: ReactNode) => cards.set(index, [...(cards.get(index) ?? []), what])
  const goneOpen: ReactNode[] = []
  const goneDone: ReactNode[] = []
  for (const note of notes.notes) {
    const index = places.get(note.id) ?? null
    if (index !== null) put(index, card(note))
    else (note.sentAt === undefined && !note.resolved ? goneOpen : goneDone).push(card(note, true))
  }
  for (const draft of drafts) {
    const index = findNoteBlock(document, draft)
    if (index !== null) put(index, box(draft))
    else goneOpen.push(<span key={`draft-${draft.key}`} className="diff-notes-gone-draft"><span className="diff-note-quote">{draft.text}</span>{box(draft)}</span>)
  }
  const on: OnBlocks = {
    lineOf: (index) => blocks[index]?.line ?? 0,
    under: (index) => {
      const here = cards.get(index)
      return here ? <span className="diff-notes">{here}</span> : null
    },
    start: (index, quote) => {
      const block = blocks[index]
      // One box to a block; with it open, its place is found by itself.
      if (!block || drafts.some((d) => findNoteBlock(document, d) === index)) return
      drafts.push({ key: ++nextDraft, line: block.line, text: block.text, place: placeInDocument(document, index), body: '', ...(quote && quote !== block.text ? { quote: quote.slice(0, NOTE_QUOTE_CHARS) } : {}) })
      redraw()
    },
  }
  const gone = goneOpen.length || goneDone.length ? (
    <div className="diff-notes document-notes-gone">
      {goneOpen.length > 0 && <section aria-label={t('Notes whose text was not found')}>
        <p>{t('Notes whose text was not found')}</p>
        {goneOpen}
      </section>}
      {goneDone.length > 0 && <details>
        <summary>{t(goneDone.length === 1 ? '1 earlier note (its text has changed)' : '{n} earlier notes (their text has changed)', { n: goneDone.length })}</summary>
        {goneDone}
      </details>}
    </div>
  ) : null
  return bar(
    <NotesBar notes={{
      notes: notes.notes,
      targets: notes.targets,
      remove: notes.remove,
      send: (targetId, ids) => notes.send(targetId, ids, lineOf),
      copy: (ids) => notes.copy(ids, lineOf),
    }} />,
    gone,
    <OnBlocksContext.Provider value={on}>{children}</OnBlocksContext.Provider>,
  )
}
