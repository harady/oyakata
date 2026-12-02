import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quickOpenFiles } from './index.ts'

const paths = ['README.md', 'src/main.ts', 'src/composer/picker.ts', 'src/composer/index.ts', 'test/main.test.ts', 'docs/plan.md', 'src/pick.ts']

test('a file whose own name starts with what was typed comes first', () => {
  assert.deepEqual(quickOpenFiles(paths, 'main'), ['src/main.ts', 'test/main.test.ts'])
  assert.equal(quickOpenFiles(paths, 'pick')[0], 'src/pick.ts')
})

test('the letters in order find a file, fewer gaps first', () => {
  assert.deepEqual(quickOpenFiles(paths, 'cmpk'), ['src/composer/picker.ts'])
  assert.equal(quickOpenFiles(paths, 'rdm')[0], 'README.md')
})

test('words split by spaces must each be found, in any part of the path', () => {
  assert.deepEqual(quickOpenFiles(paths, 'comp pick'), ['src/composer/picker.ts'])
  assert.deepEqual(quickOpenFiles(paths, 'composer index'), ['src/composer/index.ts'])
  assert.deepEqual(quickOpenFiles(paths, 'zzz'), [])
})

test('case and slashes do not matter', () => {
  assert.equal(quickOpenFiles(paths, 'SRC\\MAIN')[0], 'src/main.ts')
})

test('canonically equivalent names match without changing the paths returned', () => {
  const paths = ['docs/cafe\u0301.md', 'notes/ガイド.md', 'notes/①.md']
  assert.deepEqual(quickOpenFiles(paths, 'café'), [paths[0]])
  assert.deepEqual(quickOpenFiles(paths, 'カ\u3099イド'), [paths[1]])
  assert.deepEqual(quickOpenFiles(paths, '1'), [])
})

test('with nothing typed: the files opened lately first, then the rest by path', () => {
  assert.deepEqual(quickOpenFiles(paths, '', ['docs/plan.md', 'gone.ts'], 3), ['docs/plan.md', 'README.md', 'src/composer/index.ts'])
})

test('a file opened lately goes a little ahead of an equal match', () => {
  assert.deepEqual(quickOpenFiles(paths, 'main', ['test/main.test.ts']), ['test/main.test.ts', 'src/main.ts'])
})
