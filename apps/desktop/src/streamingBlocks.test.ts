import assert from 'node:assert/strict'
import { test } from 'node:test'
import { streamingBlocks } from './renderer/src/streamingBlocks.ts'

test('a reply is cut where a part ends, and the parts give the text back', () => {
  const text = '# Title\n\nFirst paragraph.\n\nSecond one.\n\n| a |\n| - |\n\nLast'
  const blocks = streamingBlocks(text)
  assert.deepEqual(blocks, ['# Title\n', 'First paragraph.\n', 'Second one.\n', '| a |\n| - |\n', 'Last'])
  assert.equal(blocks.join('\n'), text)
})

test('a fenced block is not cut, at its empty lines or before it closes', () => {
  assert.deepEqual(streamingBlocks('```ts\na\n\nb\n```\n\nafter'), ['```ts\na\n\nb\n```\n', 'after'])
  assert.deepEqual(streamingBlocks('````\n```\n\nstill code'), ['````\n```\n\nstill code'])
  assert.deepEqual(streamingBlocks('$$\nx\n\ny\n$$\n\nafter'), ['$$\nx\n\ny\n$$\n', 'after'])
  assert.deepEqual(streamingBlocks('$$ x $$\n\nafter'), ['$$ x $$\n', 'after'])
})

test('a list is not cut between its items, and ends where a paragraph starts', () => {
  assert.deepEqual(streamingBlocks('1. one\n\n2. two\n\n   more of two\n\nDone.'), ['1. one\n\n2. two\n\n   more of two\n', 'Done.'])
})

test('a reply that names links or footnotes elsewhere is left whole', () => {
  const text = 'See [the page][p].\n\nMore.\n\n[p]: https://example.com'
  assert.deepEqual(streamingBlocks(text), [text])
})
