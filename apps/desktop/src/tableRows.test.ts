import assert from 'node:assert/strict'
import test from 'node:test'
import { csvParseRows, tsvParseRows } from 'd3-dsv'
import { tableRows } from './renderer/src/tableRows.ts'

const sorted = (values: string[], direction: 'ascending' | 'descending' = 'ascending') =>
  tableRows([['Change'], ...values.map((value) => [value])], { column: 0, direction }).map(({ cells }) => cells[0])

test('orders negative values and decimal fractions by value in both directions', () => {
  const values = ['1.9', '1.12', '-12', '-3', '0', '2.1']
  const expected = ['-12', '-3', '0', '1.12', '1.9', '2.1']
  assert.deepEqual(sorted(values), expected)
  assert.deepEqual(sorted(values, 'descending'), expected.reverse())
})

test('reads signed exponents and grouped thousands, keeping the original text and row for edits', () => {
  const rows = csvParseRows('Run,Value\nA,"1,200"\nB,-2E+3\nC,1.2e-2\nD,+.5\nE, 500 \nF,0.50')
  const ordered = tableRows(rows, { column: 1, direction: 'ascending' })
  assert.deepEqual(ordered.map(({ row }) => row), [2, 3, 4, 6, 5, 1])
  for (const { row, cells } of ordered) assert.equal(cells, rows[row])
  assert.deepEqual(tableRows(rows).map(({ cells }) => cells[0]), ['A', 'B', 'C', 'D', 'E', 'F'])
})

test('empty and missing fields stay first ascending and last descending', () => {
  const rows = tsvParseRows('Run\tValue\nA\t\nB\t-3\nC\nD\t-12')
  const names = (direction: 'ascending' | 'descending') =>
    tableRows(rows, { column: 1, direction }).map(({ cells }) => cells[0])
  assert.deepEqual(names('ascending'), ['A', 'C', 'D', 'B'])
  assert.deepEqual(names('descending'), ['B', 'D', 'A', 'C'])
})

test('one text value, date, padded code or ambiguous number keeps the entire column in text order', () => {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  for (const extra of ['batch 2', '2026-02-15', '007', '1,2', '12,34,567', '0xff', 'Infinity', '1e999']) {
    const values = ['1.9', '-3', '1.12', '-12', '', extra]
    assert.deepEqual(sorted(values), [...values].sort(collator.compare), extra)
  }
})
