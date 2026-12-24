import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AddedLines } from './shared/addedLines.ts'

const folder = mkdtempSync(join(tmpdir(), 'lines-'))
const MB = 1024 * 1024

test('only whole lines added after it began are given, each once', () => {
  const file = join(folder, 'added')
  writeFileSync(file, 'before\n')
  const added = new AddedLines(file)
  assert.deepEqual(added.take(), [])
  appendFileSync(file, 'one\ntwo\nhal')
  assert.deepEqual(added.take(), ['one', 'two'])
  assert.deepEqual(added.take(), [])
  appendFileSync(file, 'f\n')
  assert.deepEqual(added.take(), ['half'])
})

test('a file written anew is read from its start, without the piece left of the old one', () => {
  const file = join(folder, 'anew')
  writeFileSync(file, 'a long line that was here before\n')
  const added = new AddedLines(file)
  appendFileSync(file, 'piece')
  assert.deepEqual(added.take(), [])
  writeFileSync(file, 'new\n')
  assert.deepEqual(added.take(), ['new'])
})

test('a file that is not there yet gives nothing, then all of it', () => {
  const file = join(folder, 'later')
  const added = new AddedLines(file)
  assert.deepEqual(added.take(), [])
  writeFileSync(file, 'first\n')
  assert.deepEqual(added.take(), ['first'])
  rmSync(file)
  assert.deepEqual(added.take(), [])
})

test('a lot is read a piece at a time, and a line too long is not kept', () => {
  const file = join(folder, 'large')
  writeFileSync(file, '')
  const added = new AddedLines(file)
  appendFileSync(file, `${'x'.repeat(5 * MB)}\nafter\n`)
  assert.deepEqual(added.take(), [])
  assert.deepEqual(added.take().map((l) => l.length), [5 * MB, 5])
  appendFileSync(file, `${'y'.repeat(21 * MB)}\nnext\n`)
  const got: string[] = []
  for (let i = 0; i < 8; i++) got.push(...added.take())
  assert.equal(got.at(-1), 'next')
  assert.ok(got.every((l) => l.length <= 16 * MB))
})
