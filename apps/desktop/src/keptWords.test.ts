import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keptWords, writeKeptWords } from './renderer/src/keptWords.ts'

const storage = new Map<string, string>()
/** A window just opened, with nothing in its memory. */
const openWindow = () => keptWords('words', (key) => JSON.parse(storage.get(key) ?? 'null'), (key, value) => storage.set(key, JSON.stringify(value)))
const rested = () => new Promise((done) => setTimeout(done, 350))

test('words not sent are there after a restart; those sent or taken back are not', async () => {
  storage.clear()
  const before = openWindow()
  before.set('a', 'half a rep')
  before.set('a', 'half a reply')
  before.set('b', 'sent')
  before.set('c', ' ')
  assert.equal(before.has('c'), true, 'an open box with nothing in it is known to this window')
  await rested()
  before.delete('b')
  const after = openWindow()
  assert.deepEqual(['a', 'b', 'c'].map(after.get), ['half a reply', undefined, undefined])
  assert.deepEqual(['a', 'b', 'c'].map(after.has), [true, false, false])
  assert.deepEqual([after.names(), after.left('a')], [['a'], true])
  after.set('a', 'half a reply, and more')
  assert.equal(after.left('a'), false)
  // Sent within the moment before it is written: it does not come back.
  after.set('d', 'quick')
  after.delete('d')
  await rested()
  assert.equal(openWindow().has('d'), false)
})

test('sending an older reply leaves a newer draft in another window and after restart', () => {
  storage.clear()
  const [one, two] = [openWindow(), openWindow()]
  one.set('a', 'first')
  writeKeptWords()
  assert.equal(two.get('a'), 'first')
  two.set('a', 'new draft')
  writeKeptWords()
  one.delete('a', 'first')
  assert.equal(openWindow().get('a'), 'new draft')
  assert.equal(one.get('a'), 'new draft')
})

test('sending cancels a pending write that would overwrite another window’s draft', () => {
  storage.clear()
  const [one, two] = [openWindow(), openWindow()]
  one.set('a', 'first')
  one.set('b', 'keep')
  two.set('a', 'new draft')
  two.delete('other') // Flush only the second window.
  one.delete('a', 'first')
  writeKeptWords()
  const after = openWindow()
  assert.equal(after.get('a'), 'new draft')
  assert.equal(after.get('b'), 'keep')
})

test('sending before the next write clears the previous text but keeps subsequent typing', () => {
  storage.clear()
  const one = openWindow()
  one.set('a', 'partial')
  writeKeptWords()
  one.set('a', 'complete')
  one.delete('a', 'complete')
  one.set('b', 'sent')
  one.set('b', 'next reply')
  one.delete('b', 'sent')
  writeKeptWords()
  const after = openWindow()
  assert.equal(after.has('a'), false)
  assert.equal(after.get('b'), 'next reply')
})

test('words just typed are written at once when the page is about to go', () => {
  storage.clear()
  openWindow().set('a', 'half a rep')
  assert.equal(openWindow().has('a'), false)
  writeKeptWords()
  assert.equal(openWindow().get('a'), 'half a rep')
})

test('windows keep each other\'s, the oldest are let go, and one too long is not cut', async () => {
  storage.clear()
  const [one, two] = [openWindow(), openWindow()]
  one.set('one', 'mine')
  two.set('two', 'yours')
  await rested()
  assert.deepEqual([openWindow().get('one'), openWindow().get('two')], ['mine', 'yours'])
  one.set('long', 'x'.repeat(200_001))
  for (let i = 0; i < 39; i++) one.set(`n${i}`, 'words')
  await rested()
  const next = openWindow()
  assert.deepEqual([next.has('one'), next.has('two'), next.has('n0'), next.has('n38'), next.has('long')], [false, true, true, true, false])
  next.clear()
  assert.equal(openWindow().has('two'), false)
})

test('what is in the storage is only taken when it is words', () => {
  for (const raw of ['[]', '7', '{"a":1}']) {
    storage.set('words', raw)
    assert.equal(openWindow().get('a'), undefined)
  }
})
