import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DiffLine } from '@oyakata/core'
import { changedWords, changedWordsOf, type WordMarks } from './renderer/src/changedWords.ts'

const cut = (text: string, marks: WordMarks) => marks.map(({ start, end }) => text.slice(start, end))
const told = (before: string, after: string) => {
  const found = changedWords(before, after)
  return found && [cut(before, found.before), cut(after, found.after)]
}

test('only the words that changed are marked', () => {
  assert.deepEqual(told("  return update(cart, 'add', value)", "  return update(cart, 'add', round(value))"), [[], ['round(', ')']])
  assert.deepEqual(told('const limit = 20 // seconds', 'const limit = 30 // seconds'), [['20'], ['30']])
  assert.deepEqual(told('let total_count = startingNumber', 'let total_sum = startingNumber'), [['total_count'], ['total_sum']])
})

test('a number is marked whole, not from its point on', () => {
  assert.deepEqual(told('return tax ? sum * 1.08 : sum', 'return tax ? sum * 1.1 : sum'), [['1.08'], ['1.1']])
  assert.deepEqual(told('"version": "0.3.5",', '"version": "0.3.6",'), [['0.3.5'], ['0.3.6']])
  assert.deepEqual(told('at most 1,000 at a time', 'at most 1,500 at a time'), [['1,000'], ['1,500']])
  assert.deepEqual(told('const size = area(10,20)', 'const size = area(10,30)'), [['20'], ['30']])
})

test('words changed side by side are one mark', () => {
  assert.deepEqual(told('Press the red key to go on with it.', 'Press any blue key to go on with it.'), [['the red'], ['any blue']])
})

test('Japanese is told apart by the character, and emoji are not cut', () => {
  assert.deepEqual(told('設定を保存しました。', '設定を削除しました。'), [['保存'], ['削除']])
  assert.deepEqual(told('all is done 👍 now', 'all is done 👎 now'), [['👍'], ['👎']])
})

test('two lines with little in common are left unmarked', () => {
  assert.equal(told('import { join } from "node:path"', 'export function total(cart) {'), null)
  assert.equal(told('  const total = sum(prices, rate)', '  for (const row of rows) draw(row, 3)'), null)
  assert.equal(told('保存しました。', '通信できません。'), null)
  assert.equal(told('', 'one'), null)
  assert.equal(told('', ''), null)
})

test('a change of the spaces alone is marked', () => {
  assert.deepEqual(told('  one two', '    one two'), [['  '], ['    ']])
})

test('very long lines are marked from the first difference to the last', () => {
  const words = Array.from({ length: 600 }, (_, i) => `w${i}`)
  const after = words.map((word, i) => (i === 100 || i === 300 ? 'new' : word))
  const [before, changed] = told(words.join(' '), after.join(' ')) ?? []
  assert.equal(before?.length, 1)
  assert.ok(before?.[0]?.startsWith('w100 ') && before[0].endsWith(' w300'))
  assert.ok(changed?.[0]?.startsWith('new ') && changed[0].endsWith(' new'))
})

test('a diff with a great deal to compare takes little time', () => {
  const line = (n: number, by: number) => Array.from({ length: 90 }, (_, i) => `w${(i * by + n) % 97}`).join(' ')
  const lines: DiffLine[] = Array.from({ length: 2000 }, (_, n) => (n < 1000 ? { kind: 'del', text: line(n, 1) } : { kind: 'add', text: line(n - 1000, 3) }))
  const from = performance.now()
  changedWordsOf(lines)
  const took = performance.now() - from
  assert.ok(took < 1500, `${took} ms`)
  assert.equal(changedWords(`a ${'x'.repeat(6000)}`, `b ${'x'.repeat(6000)}`), null)
})

test('each removed line is compared with the one added in its place', () => {
  const lines: DiffLine[] = [
    { kind: 'ctx', text: 'start' },
    { kind: 'del', text: 'size = 1' }, { kind: 'del', text: 'name = "a"' },
    { kind: 'add', text: 'size = 2' }, { kind: 'add', text: 'name = "b"' }, { kind: 'add', text: 'more = 3' },
  ]
  const marks = changedWordsOf(lines)
  assert.deepEqual([...marks].sort(([a], [b]) => a - b).map(([i, m]) => [i, cut(lines[i]!.text, m)]), [[1, ['1']], [2, ['a']], [3, ['2']], [4, ['b']]])
})
