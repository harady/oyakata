import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sideQuestionText, sideQuote, sideTextMax } from './sideQuestion.ts'

test('a side question is sent after what it quotes', () => {
  assert.equal(sideQuestionText({ quote: 'one\ntwo', text: 'why?' }), '> one\n> two\n\nwhy?')
  assert.equal(sideQuestionText({ quote: '', text: 'why?' }), 'why?')
})

test('a short quote is kept whole, and a very long one leaves room for the question', () => {
  assert.equal(sideQuote('  one\ntwo\n'), 'one\ntwo')
  for (const long of ['word '.repeat(4000), 'a\n'.repeat(9000), '親方'.repeat(9000), '🙂'.repeat(9000)]) {
    const quote = sideQuote(long)
    assert.ok(quote.endsWith('…') && !quote.includes('\ufffd'))
    assert.ok(sideTextMax(quote) >= 2000 && sideTextMax(quote) < 4500, String(sideTextMax(quote)))
    assert.ok(sideQuestionText({ quote, text: 'x'.repeat(sideTextMax(quote)) }).length <= 8000)
  }
  assert.equal(sideTextMax(''), 8000)
})
