import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendChatQuote, formatChatQuote, formatFileQuote, replyExcerpt, withReply } from './index.ts'

test('a selection becomes a block quote followed by a blank line', () => {
  assert.equal(formatChatQuote('Run the tests first.'), '> Run the tests first.\n\n')
  assert.equal(formatChatQuote('one\n\ntwo'), '> one\n>\n> two\n\n')
  assert.equal(formatChatQuote('a\r\nb  \r\n'), '> a\n> b\n\n')
})

test('blank lines around a selection are dropped, and an empty selection quotes nothing', () => {
  assert.equal(formatChatQuote('\n\n  \nhello\n\n'), '> hello\n\n')
  assert.equal(formatChatQuote('   \n '), '')
})

test('a quote goes at the end of the draft, after a blank line, and replaces nothing', () => {
  assert.equal(appendChatQuote('', '> a\n\n'), '> a\n\n')
  assert.equal(appendChatQuote('  \n', '> a\n\n'), '> a\n\n')
  assert.equal(appendChatQuote('Why this?', '> a\n\n'), 'Why this?\n\n> a\n\n')
  assert.equal(appendChatQuote('> a\n\n', '> a\n\n'), '> a\n\n> a\n\n')
  assert.equal(appendChatQuote('keep', ''), 'keep')
})

test('a quote from a file says where it came from', () => {
  assert.equal(formatFileQuote('src/a.ts', 3, 5, '  one\ntwo\n'), '> @src/a.ts#L3-4\n>   one\n> two\n\n')
  assert.equal(formatFileQuote('src/a.ts', 7, 7, 'x'), '> @src/a.ts#L7\n> x\n\n')
  assert.equal(formatFileQuote('docs/a.md', 0, 0, 'Some text'), '> @docs/a.md\n> Some text\n\n')
  assert.equal(formatFileQuote('src/a.ts', 1, 2, ' \n  '), '')
  // Blank lines at the ends are not quoted, nor counted in the range.
  assert.equal(formatFileQuote('src/a.ts', 10, 15, '\n\n  x\ny\n\n'), '> @src/a.ts#L12-13\n>   x\n> y\n\n')
  // A selection ending at the start of the next line does not count that line.
  assert.equal(formatFileQuote('src/a.ts', 1, 3, 'a\nb\n'), '> @src/a.ts#L1-2\n> a\n> b\n\n')
  assert.equal(formatFileQuote('src/a.ts', 4, 6, '\nz\n\n'), '> @src/a.ts#L5\n> z\n\n')
})

test('a reply sends a quote of the message it answers, then what was typed', () => {
  assert.equal(withReply('Run the tests.\nThen stop.', 'Why?'), '> Run the tests.\n> Then stop.\n\nWhy?')
  assert.equal(withReply('', 'Why?'), 'Why?')
  // A command is only read at the start, so it goes as typed.
  assert.equal(withReply('a', '/clear'), '/clear')
  assert.equal(withReply('a', '!ls'), '!ls')
})

test('a reply quotes the message\u2019s own words, up to a length', () => {
  assert.equal(replyExcerpt('> earlier\n\nmine'), 'mine')
  assert.equal(replyExcerpt('> only a quote'), '> only a quote')
  const long = replyExcerpt('x'.repeat(600))
  assert.equal(long.length, 500)
  assert.ok(long.endsWith('\u2026'))
})
