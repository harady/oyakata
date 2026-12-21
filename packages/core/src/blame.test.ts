import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBlame, shiftBlame, type BlamedLine } from './blame.ts'

const a = 'a'.repeat(40)
const zero = '0'.repeat(40)

test('blame is read a line at a time, a commit’s words kept for its later lines', () => {
  const out = [`${a} 1 1 2`, 'author Ann', 'author-time 100', 'summary First', 'filename f', '\tone\r',
    `${a} 2 2`, '\ttwo', `${zero} 3 3 1`, 'author Not Committed Yet', 'author-time 200', 'summary x', '\tthree', ''].join('\n')
  const ann = { author: 'Ann', time: 100, summary: 'First' }
  assert.deepEqual(parseBlame(out), [{ text: 'one', by: ann }, { text: 'two', by: ann }, { text: 'three', by: null }])
})

test('an author stays with its line as the text is edited', () => {
  const by = (author: string): BlamedLine => ({ author, time: 0, summary: '' })
  const names = (lines: (BlamedLine | null)[]) => lines.map((l) => l?.author ?? '-')
  const edit = (line: number, column: number, endLine: number, endColumn: number, text: string) => {
    const lines: (BlamedLine | null)[] = [by('a'), by('b'), by('c')]
    shiftBlame(lines, { range: { startLineNumber: line, startColumn: column, endLineNumber: endLine, endColumn }, text })
    return names(lines)
  }
  assert.deepEqual(edit(2, 3, 2, 3, 'x'), ['a', '-', 'c'])
  assert.deepEqual(edit(2, 1, 2, 1, 'new\n'), ['a', '-', 'b', 'c'])
  assert.deepEqual(edit(2, Number.MAX_SAFE_INTEGER, 2, Number.MAX_SAFE_INTEGER, '\nnew'), ['a', 'b', '-', 'c'])
  assert.deepEqual(edit(1, 1, 3, 1, ''), ['-'])
})
