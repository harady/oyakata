import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRows, onlyFolderIn } from './fileTreeRows.ts'

const dir = (name: string) => ({ name, folder: true })
const file = (name: string) => ({ name, folder: false })
const none = () => null
const rows = (listings: Record<string, { entries: ReturnType<typeof dir>[]; more?: true }>, opened: string[]) =>
  buildRows(new Map(Object.entries(listings)), new Set(opened), none, 'More')

test('a folder holding only a folder is one row with it, however deep', () => {
  const r = rows({ '': { entries: [dir('src')] }, src: { entries: [dir('main')] }, 'src/main': { entries: [dir('java')] }, 'src/main/java': { entries: [file('A.java'), file('B.java')] } }, ['src'])
  assert.deepEqual(r.map((x) => [x.name, x.path, x.depth, x.open]), [['src/main/java', 'src/main/java', 0, true], ['A.java', 'src/main/java/A.java', 1, false], ['B.java', 'src/main/java/B.java', 1, false]])
})

test('an open compact row is followed by what is in its last folder', () => {
  const r = rows({ '': { entries: [dir('src')] }, src: { entries: [dir('main')] }, 'src/main': { entries: [file('a.ts'), dir('z')] } }, ['src'])
  assert.deepEqual(r.map((x) => [x.name, x.depth]), [['src/main', 0], ['a.ts', 1], ['z', 1]])
  assert.deepEqual(r[0]!.parts.map((p) => p.path), ['src', 'src/main'])
})

test('a folder with a file beside the folder, a link, or more behind it is not joined', () => {
  assert.equal(onlyFolderIn({ entries: [dir('a'), file('b')] }), null)
  assert.equal(onlyFolderIn({ entries: [{ name: 'a', folder: true, link: true }] }), null)
  assert.equal(onlyFolderIn({ entries: [dir('a')], more: true }), null)
  assert.equal(onlyFolderIn({ entries: [dir('a')] }), 'a')
  assert.equal(onlyFolderIn(null), null)
})

test('a chain whose next folder is not read yet stops there, and splits when a second entry comes', () => {
  const lone = rows({ '': { entries: [dir('a')] }, a: { entries: [dir('b')] } }, [])
  assert.deepEqual(lone.map((x) => [x.name, x.open]), [['a/b', false]])
  const split = rows({ '': { entries: [dir('a')] }, a: { entries: [dir('b'), file('c')] }, 'a/b': { entries: [file('d')] } }, ['a', 'a/b'])
  assert.deepEqual(split.map((x) => [x.name, x.depth]), [['a', 0], ['b', 1], ['d', 2], ['c', 1]])
})
