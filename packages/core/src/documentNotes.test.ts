import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDiffNote,
  addDocumentNote,
  createInitialState,
  diffNotesOf,
  documentNotesMessage,
  documentNotesOf,
  findNoteBlock,
  markDocument,
  parseState,
  placeInDocument,
  savedState,
} from './index.ts'

/** A document of one block a line; an empty line is no block. */
const read = (...lines: string[]) => markDocument(lines.flatMap((text, i) => (text ? [{ line: i + 1, text }] : [])))
const left = (document: ReturnType<typeof read>, index: number) => ({ text: document.blocks[index]!.text, place: placeInDocument(document, index) })
/** Where a note is found: the line of its block, or null. */
const line = (document: ReturnType<typeof read>, note: Parameters<typeof findNoteBlock>[1]) => {
  const i = findNoteBlock(document, note)
  return i === null ? null : document.blocks[i]!.line
}

test('a note follows its block when lines are added, taken away or moved around it', () => {
  const note = left(read('Title', 'One', 'Two', 'Three'), 2)
  assert.equal(line(read('Title', 'One', 'Two', 'Three'), note), 3)
  assert.equal(line(read('Title', 'New', 'New too', 'One', 'Two', 'Three'), note), 5)
  assert.equal(line(read('Two', 'Title'), note), 1)
  assert.equal(line(read('Title', '', '', 'One', '', 'Two', 'Three'), note), 6)
})

test('a note whose block was rewritten or taken away goes to no other block', () => {
  const note = left(read('Title', 'One', 'Two', 'Three'), 2)
  // Not to the block now on its line, not to one much like it, not between the same neighbors.
  assert.equal(line(read('Title', 'One', 'Two, rewritten', 'Three'), note), null)
  assert.equal(line(read('Title', 'One', 'Three'), note), null)
  assert.equal(line(read(), note), null)
})

test('blocks that say the same are told apart by the ones around them, or not at all', () => {
  const before = read('A', 'Yes.', 'B', 'Yes.', 'C')
  const second = left(before, 3)
  assert.equal(line(before, second), 4)
  assert.equal(line(read('New', 'A', 'Yes.', 'B', 'Yes.', 'C'), second), 5)
  // The noted one is gone, and the other is the only one left: it is not the noted one.
  assert.equal(line(read('A', 'Yes.', 'B', 'C'), second), null)
  // A neighbor changed too: in doubt.
  assert.equal(line(read('A', 'Yes.', 'B', 'Yes.', 'C, rewritten'), second), null)
  // A second one like it came later: still told by its neighbors.
  const single = left(read('A', 'Yes.', 'B'), 1)
  assert.equal(line(read('Yes.', 'A', 'Yes.', 'B'), single), 3)
  assert.equal(line(read('Yes.', 'A', 'Yes.'), single), null)
})

test('blocks alike with their neighbors too keep their notes only while the document is the same', () => {
  const before = read('A', 'Yes.', 'A', 'Yes.', 'A')
  const second = left(before, 3)
  assert.equal(line(before, second), 4)
  // Blank lines change no block, though the first one now stands on the noted line.
  assert.equal(line(read('', '', 'A', 'Yes.', 'A', 'Yes.', 'A'), second), 6)
  assert.equal(line(read('A', 'Yes.', 'A'), second), null)
  assert.equal(line(read('New', 'A', 'Yes.', 'A', 'Yes.', 'A'), second), null)
})

test('notes on a document are kept apart from notes on changes, and with the state', () => {
  const document = read('Title', 'One')
  let s = addDiffNote(createInitialState(), { folder: '/work', group: 'uncommitted', file: 'a.md', line: 2, text: 'One', body: 'On the change' }, 'n_1', 1)
  s = addDocumentNote(s, { folder: '/work', file: 'a.md', line: 2, body: ' Say more ', quote: 'One', ...left(document, 1) }, undefined, 2)
  assert.deepEqual(diffNotesOf(s, '/work').map((n) => n.body), ['On the change'])
  assert.deepEqual(documentNotesOf(s, '/work', 'a.md').map((n) => n.body), ['Say more'])
  assert.equal(documentNotesOf(s, '/work', 'b.md').length, 0)
  assert.equal(documentNotesOf(s, '/work', 'A.md').length, 0)
  const back = parseState(JSON.parse(JSON.stringify(savedState(s))))!
  assert.deepEqual(back.diffNotes, s.diffNotes)
  // As an older version hands it back: without what it does not know. It is still on the document.
  const raw = JSON.parse(JSON.stringify(savedState(s)))
  for (const n of raw.diffNotes) { delete n.place; delete n.quote }
  const [old] = documentNotesOf(parseState(raw)!, '/work', 'a.md')
  assert.equal(line(read('New', 'Title', 'One'), old!), 3)
  assert.equal(line(read('Title', 'One', 'One'), old!), null)
})

test('a file of a Windows folder is the same in any case', () => {
  const document = read('One')
  const s = addDocumentNote(createInitialState(), { folder: 'C:\\work', file: 'docs/Plan.md', line: 1, body: 'x', ...left(document, 0) })
  assert.equal(documentNotesOf(s, 'c:\\work', 'docs\\plan.md').length, 1)
})

test('sent notes say the words they are about, and when those are gone', () => {
  let s = createInitialState()
  const document = read('Title', 'Say "hi"')
  s = addDocumentNote(s, { folder: '/w', file: 'a.md', line: 2, body: 'Why?', ...left(document, 1) })
  s = addDocumentNote(s, { folder: '/w', file: 'a.md', line: 1, body: 'Shorter', quote: 'Tit', ...left(document, 0) })
  const notes = documentNotesOf(s, '/w', 'a.md')
  assert.equal(
    documentNotesMessage(notes, (n) => (n.body === 'Why?' ? 7 : null)),
    'File: a.md\nLine: 1 when the comment was written; the text below is no longer in the file\nExcerpt: "Tit"\nUser comment: "Shorter"\n\n' +
      'File: a.md\nLine: 7\nExcerpt: "Say \\"hi\\""\nUser comment: "Why?"',
  )
})
