import test from 'node:test'
import assert from 'node:assert/strict'
import { texMarks } from './shared/texMarks.ts'

test('formulas in LaTeX brackets take the marks the Markdown reader knows', () => {
  assert.equal(texMarks('where \\(y_1\\) and \\( x \\) are'), 'where $$y_1$$ and $$x$$ are')
  assert.equal(texMarks('\\(\\frac{a}{b}\\), \\(f(x)\\), \\(n - 1\\)'), '$$\\frac{a}{b}$$, $$f(x)$$, $$n - 1$$')
  assert.equal(texMarks('so \\[a = b\\] holds'), 'so $$a = b$$ holds')
})

test('one alone on its lines is a formula of its own, in the item or quote it is in', () => {
  assert.equal(texMarks('So:\n\n\\[ a = b \\]\n\nDone'), 'So:\n\n$$\na = b\n$$\n\nDone')
  assert.equal(texMarks('\\[\nx^2\n\\]'), '$$\nx^2\n$$')
  assert.equal(texMarks('1. one\n   \\[ x^2 \\]'), '1. one\n   $$\n   x^2\n   $$')
  assert.equal(texMarks('> \\[ x^2 \\]'), '> $$\n> x^2\n> $$')
  // The rows of a matrix end in two backslashes, and may go on with a bracket.
  assert.equal(texMarks('\\[\na \\\\[2pt] b = c\n\\]'), '$$\na \\\\[2pt] b = c\n$$')
})

test('brackets that are only brackets stay as written', () => {
  for (const text of ['\\(see below\\)', 'a\\[1\\]', '\\[ \\] to do', '\\[WIP\\]', '\\(my_file.ts\\)', '\\\\(x\\\\)', '\\(costs $5 = much\\)', '\\(x = 1', 'plain (x = 1)']) {
    assert.equal(texMarks(text), text)
  }
})

test('code stays as written', () => {
  for (const text of ['`\\(x^2\\)`', '`` a`\\(x^2\\) ``', '```tex\n\\[ x^2 \\]\n```', '~~~\n\\(x^2\\)\n\n\\[ y^2 \\]\n~~~', '```\n\\(x^2\\)', 'Run:\n\n    echo \\(x^2\\)']) {
    assert.equal(texMarks(text), text)
  }
  assert.equal(texMarks('```\n\\(x^2\\)\n```\n\\(x^2\\)'), '```\n\\(x^2\\)\n```\n$$x^2$$')
  assert.equal(texMarks('`a` \\(x^2\\) `b`'), '`a` $$x^2$$ `b`')
})

test('a long text with an opening mark never closed is read quickly', () => {
  const began = performance.now()
  texMarks('\\[ a = b '.repeat(5000) + '`'.repeat(3000))
  assert.ok(performance.now() - began < 2000)
})
