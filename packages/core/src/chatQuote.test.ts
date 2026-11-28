import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendChatQuote, formatChatQuote } from './index.ts'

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
