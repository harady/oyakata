import { test } from 'node:test'
import assert from 'node:assert/strict'
import { replaceSuggestion, suggestionFor, suggestionParts, suggestionRange } from './reviewSuggestion.ts'
import { mobileThreads } from './pullRequestComments.ts'

const body = 'How about this?\n```suggestion\n  next\n```\nOr remove it.\n```suggestion\n```'
const row = { body, path: 'index.ts', side: 'RIGHT', start_line: 2, line: 3,
  diff_hunk: '@@ -1,3 +1,4 @@\n top\n-lost\n+  old\n second' }
const range = { start: 2, before: ['  old', 'second'] }

test('keeps prose, spaces and a deletion distinct from a blank line or an example', () => {
  assert.deepEqual(suggestionParts(body.replaceAll('\n', '\r\n')), [
    { words: 'How about this?' }, { after: ['  next'] }, { words: 'Or remove it.' }, { after: [] },
  ])
  assert.deepEqual(suggestionParts('```suggestion\n\n```'), [{ after: [''] }])
  for (const text of ['````md\n' + body + '\n````', '```suggestion\nunfinished']) {
    assert.deepEqual(suggestionParts(text), [{ words: text }])
  }
})

test('reads only a complete current right-hand range', () => {
  assert.deepEqual(suggestionRange(row), range)
  for (const change of [{ line: null }, { start_line: 5 }, { side: 'LEFT' }, { start_side: 'LEFT' },
    { diff_hunk: '@@ -1 +1,3 @@\n one' }, { body: body + 'x'.repeat(8000) }, { body: 'ordinary words' }]) {
    assert.equal(suggestionRange({ ...row, ...change }), undefined)
  }
})

test('only touches the selected lines, including in a mixed-ending file', () => {
  const source = 'top\n  old\r\nsecond\r\nlast\r\n'
  assert.equal(replaceSuggestion(source, range, ['  new', 'more']), 'top\n  new\r\nmore\r\nlast\r\n')
  assert.equal(replaceSuggestion(source, range, []), 'top\nlast\r\n')
  assert.equal(replaceSuggestion('top\n  old\nchanged\n  old\nsecond', range, []), null)
  assert.equal(replaceSuggestion('top\n  old\n', range, []), null)
})

test('keeps final newline style when replacing or deleting the last lines', () => {
  for (const end of ['', '\r\n']) {
    const source = 'top\r\n  old\r\nsecond' + end
    assert.equal(replaceSuggestion(source, range, ['x', 'y']), 'top\r\nx\r\ny' + end)
    assert.equal(replaceSuggestion(source, range, []), 'top' + end)
  }
  assert.equal(replaceSuggestion('a', { start: 1, before: ['a'] }, []), '')
})

test('a suggestion begins with the lines as they are, a block of code among them too', () => {
  assert.equal(suggestionFor('  a\r\nb\r'), '```suggestion\n  a\nb\n```')
  for (const text of ['  a\nb', '', 'x\n\ny', '```ts\nx\n```', '   ````\n```'])
    assert.deepEqual(suggestionParts('Like this?\n' + suggestionFor(text)), [{ words: 'Like this?' }, { after: text.split('\n') }])
})

test('a phone gets the range only with a whole comment on a file it can see', () => {
  const read = (path: string, size: number) => mobileThreads([{ id: 1, author: 'a', body, path, suggestion: range }],
    (s) => s.slice(0, size))[0]!.rows[0]!.suggestion
  assert.deepEqual(read('index.ts', 8000), range)
  assert.equal(read('index.ts', 15), undefined)
  assert.equal(read('.env', 8000), undefined)
})
