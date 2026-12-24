import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sideQuestionText, sideQuote, sideTextMax, sideTooLong } from './sideQuestion.ts'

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
  // Typed before the quote was there: each is within its own limit, and both are not.
  const quote = sideQuote('x'.repeat(9000))
  assert.equal(sideTooLong({ quote, text: 'x'.repeat(sideTextMax(quote)) }), false)
  assert.equal(sideTooLong({ quote, text: 'x'.repeat(5000) }), true)
  // The main process counts the same way: 8,000 pass and 8,001 do not, spaces at the ends are not counted, and an emoji is two.
  for (const [text, tooLong] of [['x'.repeat(8000), false], ['x'.repeat(8001), true], [`${'x'.repeat(8000)}\n `, false], ['🙂'.repeat(4000), false], [`${'🙂'.repeat(4000)}x`, true]] as const) assert.equal(sideTooLong({ quote: '', text }), tooLong)
})
