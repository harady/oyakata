import assert from 'node:assert/strict'
import test from 'node:test'
import { csvParseRows, tsvParseRows } from 'd3-dsv'
import { cellEdit, cellText, tableCells } from './renderer/src/tableCells.ts'

const values = (text: string, delimiter: string) => tableCells(text, delimiter).map((row) => row.map((cell) => cell.value))
const apply = (text: string, edit: { start: number; end: number; text: string }) => text.slice(0, edit.start) + edit.text + text.slice(edit.end)

/** The same texts each time: a small linear congruential generator. */
function randomTexts(count: number, seed: number) {
  const parts = ['a', 'b', ',', '\t', '"', '""', '\n', '\r', '\r\n', ' ', '\ufeff', 'é']
  let state = seed
  const next = () => (state = (state * 1103515245 + 12345) % 2147483648)
  return Array.from({ length: count }, () => Array.from({ length: next() % 24 }, () => parts[next() % parts.length]).join(''))
}

test('cells are read as the table preview reads them, each with where its text is', () => {
  const texts = [
    '', '\n', '\r\n', 'a', 'a,b\n1,2\n', 'a,b\r\n1,2\r\n', 'a,b\n1,2', 'a,\n,b', 'a\n\nb\n',
    'name,note\n1,"one, two"\n2,"say ""hi"""\n3,"two\nlines"\n', '\ufeffname,value\n1,2\n',
    '"a"x,b\n', '"never closed\n', 'a,"never closed', '"a"\r\n"b"\r\n', 'x\r', 'tab\there\n"q\t"\tz',
    ...randomTexts(4000, 7),
  ]
  for (const text of texts) {
    assert.deepEqual(values(text, ','), csvParseRows(text), JSON.stringify(text))
    assert.deepEqual(values(text, '\t'), tsvParseRows(text), JSON.stringify(text))
    for (const cell of tableCells(text, ',').flat()) {
      const source = text.slice(cell.start, cell.end)
      if (cell.quoted) assert.ok(source.startsWith('"'), JSON.stringify(text))
      else assert.equal(source, cell.value, JSON.stringify(text))
    }
  }
})

test('a cell is given its new text alone, and the rest of the file stays as it was', () => {
  const text = '\ufeffname,note\r\n1,"one, two"\r\n2,plain\r\n'
  assert.equal(apply(text, cellEdit(text, ',', 2, 1, 'plain', 'changed')!), '\ufeffname,note\r\n1,"one, two"\r\n2,changed\r\n')
  // A cell in quotes stays in quotes, its quotes doubled.
  assert.equal(apply(text, cellEdit(text, ',', 1, 1, 'one, two', 'say "hi"')!), '\ufeffname,note\r\n1,"say ""hi"""\r\n2,plain\r\n')
  // One that was not gets quotes only when its new value needs them.
  assert.equal(apply(text, cellEdit(text, ',', 2, 1, 'plain', 'a, b')!), '\ufeffname,note\r\n1,"one, two"\r\n2,"a, b"\r\n')
  assert.equal(apply(text, cellEdit(text, ',', 2, 1, 'plain', 'two\nlines')!), '\ufeffname,note\r\n1,"one, two"\r\n2,"two\nlines"\r\n')
  // No final newline: none is added.
  assert.equal(apply('a,b\n1,2', cellEdit('a,b\n1,2', ',', 1, 0, '1', '10')!), 'a,b\n10,2')
  // A tab needs quotes in a TSV file, a comma does not.
  assert.equal(apply('a\tb\n1\t2\n', cellEdit('a\tb\n1\t2\n', '\t', 1, 1, '2', 'x\ty')!), 'a\tb\n1\t"x\ty"\n')
  assert.equal(cellText('x,y', '\t', false), 'x,y')
})

test('an empty row of one cell is kept as a row', () => {
  const text = 'name\nfirst\nlast'
  const edited = apply(text, cellEdit(text, ',', 2, 0, 'last', '')!)
  assert.equal(edited, 'name\nfirst\n""')
  assert.deepEqual(csvParseRows(edited), [['name'], ['first'], ['']])
})

test('no change when the cell is gone or holds something else now', () => {
  const text = 'a,b\n1,2\n'
  assert.equal(cellEdit(text, ',', 1, 1, 'was', 'new'), null)
  assert.equal(cellEdit(text, ',', 5, 0, '1', 'new'), null)
  assert.equal(cellEdit(text, ',', 1, 2, '', 'new'), null)
})

test('any value in any cell reads back in its place, the table otherwise the same', () => {
  const texts = randomTexts(1500, 11)
  const news = randomTexts(1500, 23)
  let edited = 0
  texts.forEach((text, n) => {
    for (const delimiter of [',', '\t']) {
      const rows = tableCells(text, delimiter)
      if (!rows.length) continue
      const row = n % rows.length
      const column = n % rows[row]!.length
      const before = rows[row]![column]!.value
      const value = news[n]!
      const edit = cellEdit(text, delimiter, row, column, before, value)
      assert.ok(edit, JSON.stringify({ text, delimiter, row, column, value }))
      const after = values(apply(text, edit), delimiter)
      const expected = rows.map((cells) => cells.map((cell) => cell.value))
      expected[row]![column] = value
      assert.deepEqual(after, expected, JSON.stringify({ text, delimiter, row, column, value }))
      edited++
    }
  })
  assert.ok(edited > texts.length, String(edited))
})
