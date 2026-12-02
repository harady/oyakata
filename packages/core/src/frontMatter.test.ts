import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitFrontMatter } from './frontMatter.ts'

test('front matter at the start is split from the text', () => {
  assert.deepEqual(splitFrontMatter('---\ntitle: A\ntags: [x]\n---\n# Heading\n\nText'), { front: 'title: A\ntags: [x]', body: '# Heading\n\nText' })
})

test('lines ending in CRLF and a byte order mark are handled', () => {
  assert.deepEqual(splitFrontMatter('﻿---\r\ntitle: A\r\n---\r\nBody'), { front: 'title: A', body: 'Body' })
})

test('an empty block and a closing line of three dots are front matter too', () => {
  assert.deepEqual(splitFrontMatter('---\n---\nBody'), { front: '', body: 'Body' })
  assert.deepEqual(splitFrontMatter('---\na: 1\n...\nBody'), { front: 'a: 1', body: 'Body' })
})

test('an opening line without a closing one, or one not on the first line, is not front matter', () => {
  const unclosed = '---\nA rule above, and no end'
  assert.deepEqual(splitFrontMatter(unclosed), { front: null, body: unclosed })
  const later = '# Title\n\n---\nnot: front\n---\n'
  assert.deepEqual(splitFrontMatter(later), { front: null, body: later })
  assert.deepEqual(splitFrontMatter(''), { front: null, body: '' })
})
