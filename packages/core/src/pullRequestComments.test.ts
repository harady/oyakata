import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mobileActivity } from './mobile.ts'
import { commentArrived, commentThreads, threadOf, linesUnder, mobileThreads, parseMobileComment, parseResolvedThreads } from './pullRequestComments.ts'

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
})

test('answers come under the comment they answer, also when that one was not read', () => {
  const threads = commentThreads([{ id: 9, replyTo: 2 }, { id: 8 }, { id: 5, replyTo: 2 }, { id: 4, replyTo: 1 }, { id: 2 }])
  assert.deepEqual(threads.map((x) => [x.id, x.comments.map((c) => c.id)]), [[2, [2, 5, 9]], [8, [8]], [1, [4]]])
})

test('a thread is found by its first comment, with the name GitHub has for it', () => {
  const node = (id: unknown, first: number, isResolved: boolean) => ({ id, isResolved, comments: { nodes: [{ databaseId: first }] } })
  const nodes = [null, node('PRRT_a', 1, false), node('PRRT_b', 2, true), node('no name', 3, true)]
  assert.deepEqual(threadOf(nodes, 2), { id: 'PRRT_b', resolved: true })
  assert.deepEqual(threadOf(nodes, 1), { id: 'PRRT_a', resolved: false })
  for (const comment of [3, 4]) assert.equal(threadOf(nodes, comment), null)
  assert.equal(threadOf('no list', 1), null)
})

test('a comment on a line comes with the lines it is about', () => {
  const under = linesUnder('@@ -1,2 +1,6 @@ function\n one\n-two\n+three\r\n+four\n five\n\\ No newline at end of file')
  assert.deepEqual(under, ['-two', '+three', '+four', ' five'])
  assert.equal(linesUnder('@@ -1 +1 @@'), undefined)
  assert.equal(linesUnder('+' + 'x'.repeat(400))?.[0]?.length, 301)
  const row = (id: number, path: string, o: object = {}) => ({ id, path, author: 'bea', body: 'c', at: '2026-01-01T00:00:00Z', under: ['+b'], ...o })
  const [thread, secret] = mobileThreads([row(2, 'a.ts', { replyTo: 1, under: ['+later'] }), row(1, 'a.ts'), row(3, '.env')], (s) => s)
  assert.deepEqual([thread?.under, thread?.rows[0]?.at], [['+b'], '2026-01-01T00:00:00Z'])
  assert.equal(secret?.under, undefined, 'not of a file a phone does not get')
})

test('the phone is told when it does not get everything', () => {
  const at = '2026-01-01T00:00:00Z'
  const read = (n: number, body = 'c') => ({ comments: Array.from({ length: n }, () => ({ author: 'bea', body, at, state: '' })), reviews: [], lastComment: 0 })
  const lines = (n: number, more = false) => ({ ok: true as const, more, comments: Array.from({ length: n }, (_, i) => ({ id: i + 1, path: 'a.ts', author: 'bea', body: 'c' })) })
  const held = { number: 7, url: 'https://github.com/example/web/pull/7' }
  assert.equal(mobileActivity(held, read(10), lines(10)).more, undefined)
  for (const [activity, there] of [[read(11), lines(1)], [read(1), lines(11)], [read(1), lines(1, true)], [read(1, 'x'.repeat(1501)), lines(1)]] as const) {
    const got = mobileActivity(held, activity, there)
    assert.equal(got.more, true)
    assert.ok(got.comments.length <= 10 && got.threads!.length <= 10)
  }
})

test('a thread says when it is resolved, and what is not known is told', () => {
  const thread = (id: unknown, isResolved: unknown) => ({ isResolved, comments: { nodes: [{ databaseId: id }] } })
  const resolved = parseResolvedThreads([thread(1, true), thread(2, false), thread(null, true), thread(3, 'yes'), null, { isResolved: true, comments: { nodes: [] } }])
  assert.deepEqual([...resolved!], [[1, true], [2, false]])
  assert.equal(parseResolvedThreads(null), null)
  const row = (id: number, o: object = {}) => ({ id, path: 'a.ts', author: 'bea', body: 'c', ...o })
  const held = { number: 7, url: 'https://github.com/example/web/pull/7' }
  const read = { comments: [], reviews: [], lastComment: 0 }
  const got = (ids: number[], map?: ReadonlyMap<number, boolean>) => mobileActivity(held, read, { ok: true, comments: ids.map((id) => row(id)), resolved: map })
  assert.deepEqual(got([2, 1], resolved!).threads?.map((t) => [t.id, t.resolved]), [[2, undefined], [1, true]])
  assert.equal(got([2, 1], resolved!).resolvedUnread, undefined)
  assert.equal(got([3, 1], resolved!).resolvedUnread, true, 'one GitHub did not name')
  assert.equal(got([1]).resolvedUnread, true, 'none read')
  assert.equal(got([]).resolvedUnread, undefined, 'none to know of')
  // A reply is in the thread of the comment it answers.
  assert.equal(mobileThreads([row(9, { replyTo: 1 })], (s) => s, resolved!)[0]?.resolved, true)
})
