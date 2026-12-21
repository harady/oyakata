import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBlame, shiftLines, trackLines } from './blame.ts'

const a = 'a'.repeat(40)
const zero = '0'.repeat(40)

test('blame is read a line at a time, a commit’s words kept for its later lines', () => {
  const out = [`${a} 1 1 2`, 'author Ann', 'author-time 100', 'summary First', 'filename f', '\tone\r',
    `${a} 2 2`, '\ttwo', `${zero} 3 3 1`, 'author Not Committed Yet', 'author-time 200', 'summary x', '\tthree', ''].join('\n')
  const ann = { author: 'Ann', time: 100, summary: 'First' }
  assert.deepEqual(parseBlame(out), [{ text: 'one', by: ann }, { text: 'two', by: ann }, { text: 'three', by: null }])
})

test('a line left whole keeps where it came from as the text is edited', () => {
  // Three lines: 'aa', 'bbb', 'c'.
  const edit = (line: number, column: number, endLine: number, endColumn: number, text: string) =>
    shiftLines(trackLines(['aa', 'bbb', 'c']), { range: { startLineNumber: line, startColumn: column, endLineNumber: endLine, endColumn }, text })
      .map((l) => `${l.from ?? '-'}:${l.length}`).join(' ')
  assert.equal(edit(2, 3, 2, 3, 'x'), '0:2 -:4 2:1')
  assert.equal(edit(2, 1, 2, 1, 'new\n'), '0:2 -:3 1:3 2:1')
  // Enter at the end of a line, and at its start.
  assert.equal(edit(2, 4, 2, 4, '\n'), '0:2 1:3 -:0 2:1')
  assert.equal(edit(2, 4, 2, 4, '\r\nnew'), '0:2 1:3 -:3 2:1')
  assert.equal(edit(2, 1, 2, 1, '\n'), '0:2 -:0 1:3 2:1')
  // Whole lines taken away, from a start or from an end.
  assert.equal(edit(2, 1, 3, 1, ''), '0:2 2:1')
  assert.equal(edit(1, 3, 2, 4, ''), '0:2 2:1')
  assert.equal(edit(1, 1, 3, 2, ''), '-:0')
})

test('a paste of very many lines is followed', () => {
  const lines = shiftLines(trackLines(['a']), { range: { startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 2 }, text: '\n'.repeat(200_000) })
  assert.equal(lines.length, 200_001)
  assert.equal(lines[0]!.from, 0)
})
