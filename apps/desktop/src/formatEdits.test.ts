import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatterFor, narrowChanges, type TextChange } from './renderer/src/formatEdits.ts'

const apply = (source: string, changes: TextChange[]) =>
  [...changes].sort((a, b) => b.start - a.start).reduce((text, c) => text.slice(0, c.start) + c.text + text.slice(c.end), source)

test('a file is formatted by what its name says, or not at all', () => {
  assert.equal(formatterFor('C:\\work\\package.JSON'), 'json')
  assert.equal(formatterFor('/work/a.tsx'), 'typescript')
  assert.equal(formatterFor('/work/a.mjs'), 'javascript')
  assert.equal(formatterFor('/work/a.scss'), 'scss')
  for (const name of ['/work/a.md', '/work/a.py', '/work/json', '/work.json/readme']) assert.equal(formatterFor(name), null, name)
})

test('a whole-file answer is narrowed to what differs, and the same text changes nothing', () => {
  const source = '<p>\n<b>a</b>\n</p>\n'
  assert.deepEqual(narrowChanges(source, [{ start: 0, end: source.length, text: source }], '\n'), [])
  const narrowed = narrowChanges(source, [{ start: 0, end: source.length, text: '<p>\n    <b>a</b>\n</p>\n' }], '\n')
  assert.deepEqual(narrowed, [{ start: 4, end: 4, text: '    ' }])
})

test('line ends stay the file’s own and the last one is kept', () => {
  const source = 'a{\r\nb:1}\r\n'
  const changed = narrowChanges(source, [{ start: 0, end: source.length, text: 'a {\n  b: 1\n}' }], '\r\n')
  assert.equal(apply(source, changed), 'a {\r\n  b: 1\r\n}\r\n')
  for (const c of changed) assert.notEqual(source.slice(c.start - 1, c.start + 1), '\r\n')
  assert.deepEqual(narrowChanges('x\n', [{ start: 0, end: 2, text: 'x' }], '\n'), [])
})
