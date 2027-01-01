import assert from 'node:assert/strict'
import test from 'node:test'
import { csvParseRows, dsvFormat, tsvParseRows } from 'd3-dsv'
import { cellEdit, cellEditOnDisk, cellText, csvSeparator, tableCells } from './renderer/src/tableCells.ts'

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
    const semicolons = text.replaceAll(',', ';')
    assert.deepEqual(values(semicolons, ';'), dsvFormat(';').parseRows(semicolons), JSON.stringify(semicolons))
    for (const cell of tableCells(text, ',').flat()) {
      const source = text.slice(cell.start, cell.end)
      if (cell.quoted) assert.ok(source.startsWith('"'), JSON.stringify(text))
      else assert.equal(source, cell.value, JSON.stringify(text))
    }
  }
})

test('a cell is given its new text alone, and the rest of the file stays as it was', () => {
  const text = '\ufeffname,note\r\n1,"one, two"\r\n2,plain\r\n'
  assert.equal(apply(text, cellEdit(text, text, ',', 2, 1, 'changed')!), '\ufeffname,note\r\n1,"one, two"\r\n2,changed\r\n')
  // A cell in quotes stays in quotes, its quotes doubled.
  assert.equal(apply(text, cellEdit(text, text, ',', 1, 1, 'say "hi"')!), '\ufeffname,note\r\n1,"say ""hi"""\r\n2,plain\r\n')
  // One that was not gets quotes only when its new value needs them.
  assert.equal(apply(text, cellEdit(text, text, ',', 2, 1, 'a, b')!), '\ufeffname,note\r\n1,"one, two"\r\n2,"a, b"\r\n')
  assert.equal(apply(text, cellEdit(text, text, ',', 2, 1, 'two\nlines')!), '\ufeffname,note\r\n1,"one, two"\r\n2,"two\nlines"\r\n')
  // No final newline: none is added.
  assert.equal(apply('a,b\n1,2', cellEdit('a,b\n1,2', 'a,b\n1,2', ',', 1, 0, '10')!), 'a,b\n10,2')
  // A tab needs quotes in a TSV file, a comma does not.
  assert.equal(apply('a\tb\n1\t2\n', cellEdit('a\tb\n1\t2\n', 'a\tb\n1\t2\n', '\t', 1, 1, 'x\ty')!), 'a\tb\n1\t"x\ty"\n')
  assert.equal(cellText('x,y', '\t', false), 'x,y')
})

test('an empty row of one cell is kept as a row', () => {
  const text = 'name\nfirst\nlast'
  const edited = apply(text, cellEdit(text, text, ',', 2, 0, '')!)
  assert.equal(edited, 'name\nfirst\n""')
  assert.deepEqual(csvParseRows(edited), [['name'], ['first'], ['']])
})

test('what separates the cells of a CSV file is told from its first lines', () => {
  const cases: [string, string][] = [
    ['name,price\n1,2\n', ','],
    ['name;price\r\nTea;1\r\n', ';'],
    ['name\tprice\nTea\t1\n', '\t'],
    // A comma as the decimal mark, in some rows or in all but the header.
    ['name;price\nTea;1,5\nMilk;2\n', ';'],
    ['price;weight\n1,5;2,5\n3,5;4,5\n', ';'],
    // Inside quotes none counts, nor after a doubled quote or in a line that goes on.
    ['name;note\n"a, b";"c, d"\n"e, f";"g, h"\n', ';'],
    ['"a, b";note\n"say ""hi, you""";"two\nlines, too"\n', ';'],
    ['name,note\n"a;b",1\n"c;d",2\n', ','],
    ['size;note\n5" pipe;a, b\n6";c\n', ';'],
    // Empty lines are passed over, and a byte order mark is not part of a cell.
    ['\ufeffname;price\n\nTea;1\n\n', ';'],
    ['\ufeff"a, b";c\n"d";e\n', ';'],
    // One column, or nothing that fits: a comma, as ever.
    ['', ','], ['\n\n', ','], ['name\nTea\n', ','], ['note\nfirst; then\n', ','], ['a;b\n1\n2;3;4\n', ','],
    ['a,b,c\n1,2\n3\n', ','],
    // Both fit: a comma.
    ['a,b;c\n1,2;3\n', ','],
  ]
  for (const [text, separator] of cases) assert.equal(csvSeparator(text), separator, JSON.stringify(text))
  // Only the first lines are looked at.
  assert.equal(csvSeparator('a;b\n'.repeat(10) + 'c;d;e\n'), ';')
})

test('the separator a table was read with is kept while it still fits', () => {
  assert.equal(csvSeparator('a,x;b\n1,5;2\n', ';'), ';')
  assert.equal(csvSeparator('a,b\n1,2\n', ';'), ',')
})

test('a cell of a file with semicolons is changed in place, its commas unquoted', () => {
  const text = '\ufeffname;price\r\n"Tea; green";1,5\r\n\r\nMilk; 2 \r\n'
  const separator = csvSeparator(text)
  assert.equal(separator, ';')
  assert.equal(apply(text, cellEdit(text, text, separator, 1, 1, '2,75')!), '\ufeffname;price\r\n"Tea; green";2,75\r\n\r\nMilk; 2 \r\n')
  assert.equal(apply(text, cellEdit(text, text, separator, 3, 0, 'Milk; whole')!), '\ufeffname;price\r\n"Tea; green";1,5\r\n\r\n"Milk; whole"; 2 \r\n')
})

test('no change when the cell is not there', () => {
  const text = 'a,b\n1,2\n'
  assert.equal(cellEdit(text, text, ',', 5, 0, 'new'), null)
  assert.equal(cellEdit(text, text, ',', 1, 2, 'new'), null)
})

test('no change when the file changed while the cell was being changed', () => {
  // A row added above puts another row at the same place, and an empty cell is there too.
  const shown = 'id,done\n1,\n2,\n'
  assert.equal(apply(shown, cellEdit(shown, shown, ',', 1, 1, 'yes')!), 'id,done\n1,yes\n2,\n')
  assert.equal(cellEdit('id,done\n0,\n1,\n2,\n', shown, ',', 1, 1, 'yes'), null)
  // So does any other change, even one far from the cell.
  assert.equal(cellEdit(shown + '3,\n', shown, ',', 1, 1, 'yes'), null)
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
      const value = news[n]!
      const edit = cellEdit(text, text, delimiter, row, column, value)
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

test('a changed cell leaves line breaks of another kind as they are', () => {
  const text = 'name,comment\r\nA,"first\nsecond"\r\nB,end\r\n'
  assert.equal(cellEditOnDisk(text, ',', 2, 1, 'edited', '\r\n'), text.replace('B,end', 'B,edited'))
  // New lines in a value are of the kind the cell had, or the one cells have.
  assert.equal(cellEditOnDisk(text, ',', 1, 1, 'one\r\ntwo', '\r\n'), text.replace('first\nsecond', 'one\ntwo'))
  assert.equal(cellEditOnDisk(text, ',', 2, 1, 'one\ntwo', '\r\n'), text.replace('B,end', 'B,"one\ntwo"'))
  assert.equal(cellEditOnDisk('a,b\r1,2\n', ',', 1, 1, 'x\ny', '\r\n'), 'a,b\r1,"x\r\ny"\n')
  assert.equal(cellEditOnDisk(text, ',', 9, 0, 'x', '\r\n'), null)
})
