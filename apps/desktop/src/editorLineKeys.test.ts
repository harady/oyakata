import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spansToLineEdge, type Span } from './renderer/src/editorLineKeys.ts'

const lines = ['first', 'one two three', '']
const lineEnd = (line: number) => (lines[line - 1] ?? '').length + 1
const span = (startLineNumber: number, startColumn: number, endLineNumber = startLineNumber, endColumn = startColumn): Span => ({ startLineNumber, startColumn, endLineNumber, endColumn })
const to = (edge: 'start' | 'end', ...selections: Span[]) => spansToLineEdge(edge, selections, lineEnd, lines.length)

test('deletes from the start of the line to the cursor', () => {
  assert.deepEqual(to('start', span(2, 5)), [span(2, 1, 2, 5)])
})

test('at the start of a line, takes the line break before it; nothing at the start of the file', () => {
  assert.deepEqual(to('start', span(2, 1)), [span(1, 6, 2, 1)])
  assert.deepEqual(to('start', span(1, 1)), [span(1, 1)])
})

test('deletes from the cursor to the end of the line', () => {
  assert.deepEqual(to('end', span(2, 4)), [span(2, 4, 2, 14)])
})

test('at the end of a line, takes the line break after it; nothing at the end of the file', () => {
  assert.deepEqual(to('end', span(1, 6)), [span(1, 6, 2, 1)])
  assert.deepEqual(to('end', span(3, 1)), [span(3, 1)])
})

test('a selection goes with the rest of its line', () => {
  assert.deepEqual(to('start', span(1, 3, 2, 4)), [span(1, 1, 2, 4)])
  assert.deepEqual(to('end', span(1, 3, 2, 4)), [span(1, 3, 2, 14)])
})

test('cursors in one line, or whose spans meet, make one span', () => {
  assert.deepEqual(to('start', span(2, 9), span(2, 5)), [span(2, 1, 2, 9)])
  assert.deepEqual(to('end', span(2, 9), span(2, 5)), [span(2, 5, 2, 14)])
  assert.deepEqual(to('start', span(1, 3), span(2, 5)), [span(1, 1, 1, 3), span(2, 1, 2, 5)])
})
