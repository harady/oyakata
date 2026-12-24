import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseMobileNewPull } from './mobileNewPull.ts'

const asked = { stamp: 'a1'.repeat(10), title: ' Show the next run ', body: 'In each row.\n', draft: false }

test('a phone sends what it was shown by its stamp, and the words', () => {
  assert.deepEqual(parseMobileNewPull(asked), { ...asked, title: 'Show the next run' })
  // Where it goes is not a phone's to say.
  assert.deepEqual(parseMobileNewPull({ ...asked, to: 'else/where', base: 'other', login: 'x' }), { ...asked, title: 'Show the next run' })
})

test('what is no such thing is not taken', () => {
  for (const wrong of [{ stamp: 'x' }, { stamp: undefined }, { title: ' ' }, { title: 'a\nb' }, { title: 'x'.repeat(257) }, { body: 1 }, { body: 'x'.repeat(65_001) }, { draft: 'yes' }]) {
    assert.equal(parseMobileNewPull({ ...asked, ...wrong }), null, JSON.stringify(wrong).slice(0, 40))
  }
  assert.equal(parseMobileNewPull(null), null)
})
