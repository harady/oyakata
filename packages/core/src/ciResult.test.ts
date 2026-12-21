import { test } from 'node:test'
import assert from 'node:assert/strict'
import { watchCi, wroteSince } from './ciResult.ts'

const c = (state: 'pass' | 'fail' | 'pending') => ({ name: state, state })
const pr = (number: number) => ({ number, url: `https://github.com/o/r/pull/${number}` })

test('a run that finishes makes a line, and a new run takes it', () => {
  const first = watchCi(undefined, undefined, pr(8), [c('pending')])
  assert.equal(first.line, undefined)
  const done = watchCi(first.seen, first.line, pr(8), [c('fail')])
  assert.deepEqual(done.line, { ...pr(8), passed: false, failed: ['fail'] })
  assert.equal(watchCi(done.seen, done.line, pr(8), [c('fail')]).line, done.line)
  assert.equal(watchCi(done.seen, done.line, pr(8), [c('pending')]).line, undefined)
})

test('another pull request, or none, takes the old line, and what is first seen of the new one is not told', () => {
  const first = watchCi(undefined, undefined, pr(8), [c('pending')])
  const done = watchCi(first.seen, first.line, pr(8), [c('fail')])
  // Before the new one's checks are read, and once they are.
  assert.deepEqual(watchCi(done.seen, done.line, pr(9), undefined), { seen: undefined, line: undefined })
  const other = watchCi(done.seen, done.line, pr(9), [c('pass')])
  assert.equal(other.line, undefined)
  assert.deepEqual(watchCi(done.seen, done.line, undefined, undefined), { seen: undefined, line: undefined })
  // Back to the first: seen anew, so not told again.
  assert.equal(watchCi(other.seen, other.line, pr(8), [c('fail')]).line, undefined)
})

test('the line goes when the person writes, not when another part of the conversation is read', () => {
  const user = (id: string) => ({ id, kind: 'user' })
  const text = (id: string) => ({ id, kind: 'text' })
  const items = [user('u1'), text('a1'), user('u2'), text('a2')]
  const anchor = { conversation: 'c1', item: 'a2' }
  assert.equal(wroteSince(items, anchor, 'c1'), false)
  // An older part read in place of the end, then the end again.
  assert.equal(wroteSince([user('u0'), text('a0')], anchor, 'c1'), false)
  assert.equal(wroteSince([user('u0'), ...items], anchor, 'c1'), false)
  // The agent going on is not the person writing.
  assert.equal(wroteSince([...items, text('a3')], anchor, 'c1'), false)
  assert.equal(wroteSince([...items, text('a3'), user('u3')], anchor, 'c1'), true)
  // Nothing was there yet, and a cleared conversation.
  assert.equal(wroteSince([user('u1')], { conversation: 'c1', item: '' }, 'c1'), true)
  assert.equal(wroteSince(items, anchor, 'c2'), true)
})
