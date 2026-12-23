import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commentArrived, mobileThreads, parseMobileComment } from './pullRequestComments.ts'

test('words sent are found again only when they are newer than all that was shown', () => {
  const sent = { login: 'me', body: 'Thanks!\nDone.', above: 10 }
  const there = { id: 11, login: 'Me', body: 'Thanks!\r\nDone.\n' }
  assert.equal(commentArrived(sent, [there]), true)
  // The same words said before, by someone else, on a line, or other words are not these.
  for (const other of [{ ...there, id: 10 }, { ...there, login: 'bea' }, { ...there, replyTo: 4 }, { ...there, body: 'Thanks!' }]) {
    assert.equal(commentArrived(sent, [other]), false)
  }
  assert.equal(commentArrived({ ...sent, replyTo: 4 }, [{ ...there, replyTo: 4 }]), true)
  assert.equal(commentArrived({ ...sent, replyTo: 4 }, [{ ...there, replyTo: 5 }, there]), false)
})

test('a comment from a phone is taken only whole', () => {
  const good = { number: 7, body: ' Fine by me. ', login: 'me', above: 0 }
  assert.deepEqual(parseMobileComment(good), { number: 7, body: 'Fine by me.', login: 'me', above: 0 })
  assert.deepEqual(parseMobileComment({ ...good, replyTo: 81, session: 's_1' }), { number: 7, body: 'Fine by me.', login: 'me', above: 0, replyTo: 81 })
  for (const bad of [null, 'x', { ...good, number: 0 }, { ...good, body: '  ' }, { ...good, body: 'x'.repeat(8001) }, { ...good, body: 'a\0b' },
    { ...good, login: '../x' }, { ...good, above: -1 }, { ...good, above: undefined }, { ...good, replyTo: 'x' }, { ...good, replyTo: 0 }]) {
    assert.equal(parseMobileComment(bad), null, JSON.stringify(bad))
  }
})

test('comments on lines are shown by thread, each read from its start', () => {
  const row = (id: number, o: object = {}) => ({ id, path: 'a.ts', line: 3, author: 'bea', body: `c${id}`, ...o })
  const threads = mobileThreads([row(9, { replyTo: 1 }), row(8, { path: 'b.ts', line: undefined }), row(5, { replyTo: 1 }), row(1)], (s) => s.toUpperCase())
  assert.deepEqual(threads, [
    { id: 1, path: 'a.ts', line: 3, rows: ['C1', 'C5', 'C9'].map((body) => ({ author: 'bea', body })) },
    { id: 8, path: 'b.ts', rows: [{ author: 'bea', body: 'C8' }] },
  ])
  // The first comment may be older than those read: the replies still name it.
  assert.equal(mobileThreads([row(9, { replyTo: 1 })], (s) => s)[0]?.id, 1)
  assert.equal(mobileThreads(Array.from({ length: 12 }, (_, i) => row(i + 1)), (s) => s).length, 10)
})
