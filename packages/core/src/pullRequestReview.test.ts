import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filesHead, gitHubRefusal, lastReviewed, parseReviewStanding, parseUnsureReviews, reviewArrived, reviewRequest, reviewToSubmit, sameReview, type ReviewToSubmit } from './index.ts'

const HEAD = 'c'.repeat(40)
const review = (o: Partial<ReviewToSubmit> = {}): ReviewToSubmit => ({ verdict: 'comment', body: 'Looks right', comments: [], head: HEAD, ...o })
const standing = (reviews: unknown[], o: Record<string, unknown> = {}) => parseReviewStanding({ data: { viewer: { login: 'Me' }, repository: { pullRequest: {
  headRefOid: HEAD, state: 'OPEN', author: { login: 'bea' }, reviews: { nodes: reviews }, ...o } } } })!

test('a review is sent as one request, about the commit that was looked at', () => {
  assert.deepEqual(reviewRequest(review({ verdict: 'request-changes', comments: [{ path: 'src/a.ts', line: 3, body: 'Why?' }] })), {
    commit_id: HEAD, event: 'REQUEST_CHANGES', body: 'Looks right', comments: [{ path: 'src/a.ts', line: 3, side: 'RIGHT', body: 'Why?' }],
  })
  assert.deepEqual(reviewRequest(review({ verdict: 'approve', body: '' })), { commit_id: HEAD, event: 'APPROVE' })
})

test('only a whole review is taken', () => {
  assert.deepEqual(reviewToSubmit({ ...review({ body: '  Fine \n' }), extra: 1 }), review({ body: 'Fine' }))
  assert.ok(reviewToSubmit(review({ verdict: 'approve', body: '' })))
  assert.ok(reviewToSubmit(review({ body: '', comments: [{ path: 'a', line: 1, body: 'x' }] })))
  for (const bad of [null, {}, review({ body: ' ' }), review({ verdict: 'request-changes', body: '' }), review({ head: 'main' }), { ...review(), verdict: 'dismiss' },
    review({ comments: [{ path: 'a', line: 0, body: 'x' }] }), review({ comments: [{ path: '', line: 1, body: 'x' }] }), review({ comments: [{ path: 'a', line: 1, body: ' ' }] })]) {
    assert.equal(reviewToSubmit(bad), null)
  }
})

test('how a pull request stands is read, and an answer without it is not taken for one', () => {
  assert.deepEqual(standing([{ databaseId: 1, state: 'APPROVED', body: '', author: null }, null]), {
    head: HEAD, open: true, author: 'bea', login: 'Me', reviews: [{ id: 1, author: '', state: 'APPROVED', body: '' }] })
  assert.equal(standing([], { state: 'MERGED' }).open, false)
  for (const bad of [null, {}, { data: null }, { data: { viewer: { login: 'me' }, repository: { pullRequest: null } } }]) assert.equal(parseReviewStanding(bad), null)
})

test('the commit last reviewed is of the person’s own last look, not of an answer to a comment', () => {
  const [OLD, NEWER] = ['a'.repeat(40), 'b'.repeat(40)]
  const row = (oid: string | null, o: object = {}) => ({ databaseId: 1, state: 'COMMENTED', body: '', author: { login: 'me' }, commit: oid && { oid }, comments: { totalCount: 1, nodes: [{ body: 'x', replyTo: null }] }, ...o })
  const answer = { comments: { totalCount: 1, nodes: [{ body: 'Thanks', replyTo: { databaseId: 9 } }] } }
  assert.equal(lastReviewed(standing([row(OLD), row(NEWER)])), NEWER)
  for (const other of [row(NEWER, { author: { login: 'bea' } }), row(NEWER, { author: null }), row(NEWER, { state: 'PENDING' }), row(NEWER, answer), row(null), row('main')]) {
    assert.equal(lastReviewed(standing([row(OLD), other])), OLD)
  }
  assert.equal(lastReviewed(standing([row(OLD), row(NEWER, { ...answer, state: 'APPROVED' })])), NEWER)
  assert.equal(lastReviewed(standing([])), undefined)
})

test('a review whose answer was lost is known by being new, the person’s own, and the same', () => {
  const unsure = { before: [1], review: review({ body: 'Looks\nright' }) }
  const row = (o: object) => ({ databaseId: 2, state: 'COMMENTED', body: 'Looks\r\nright', author: { login: 'me' }, ...o })
  assert.equal(reviewArrived(unsure, standing([row({})])), true)
  for (const other of [row({ databaseId: 1 }), row({ author: { login: 'bea' } }), row({ state: 'APPROVED' }), row({ body: 'Else' })]) {
    assert.equal(reviewArrived(unsure, standing([other])), false)
  }
  // One with no words on the whole is told from a reply written meanwhile by its comments.
  const onLines = { before: [], review: review({ body: '', comments: [{ path: 'a', line: 1, body: 'Why?' }, { path: 'a', line: 2, body: 'And this?' }] }) }
  const found = (totalCount: number, body: string) => reviewArrived(onLines, standing([row({ body: '', comments: { totalCount, nodes: [{ body }] } })]))
  assert.deepEqual([found(2, 'Why?'), found(1, 'Why?'), found(2, 'Thanks')], [true, false, false])
  assert.equal(sameReview(review(), review()), true)
  assert.equal(sameReview(review(), review({ comments: [{ path: 'a', line: 1, body: 'x' }] })), false)
})

test('a comment on several lines goes with the first and the last, one on a line as before', () => {
  const read = (start?: unknown) => reviewToSubmit({ ...review(), comments: [{ path: 'a.ts', start, line: 5, body: 'All of it' }] })
  assert.deepEqual(reviewRequest(read(3)!).comments, [{ path: 'a.ts', start_line: 3, start_side: 'RIGHT', line: 5, side: 'RIGHT', body: 'All of it' }])
  assert.deepEqual(reviewRequest(read()!).comments, [{ path: 'a.ts', line: 5, side: 'RIGHT', body: 'All of it' }])
  for (const bad of [0, 5, 6, 1.5, '3', null]) assert.equal(read(bad), null, String(bad))
  assert.ok(!sameReview(read(3)!, read(4)!))
  const kept = { a: { before: [], review: read(3)! } }
  assert.deepEqual(parseUnsureReviews(JSON.parse(JSON.stringify(kept))), kept)
})

test('the reviews kept in a file are read again, and nothing else is', () => {
  const kept = { 'repos/o/r/pulls/7': { before: [1, 2], review: review() } }
  assert.deepEqual(parseUnsureReviews(JSON.parse(JSON.stringify(kept))), kept)
  assert.deepEqual(parseUnsureReviews({ a: null, b: { before: [], review: {} }, c: { review: review() } }), {})
  for (const bad of [undefined, null, [], 'x']) assert.deepEqual(parseUnsureReviews(bad), {})
})

test('a refusal is told in GitHub’s own words', () => {
  assert.equal(gitHubRefusal('{"message":"Unprocessable Entity","errors":["Review Can not approve your own pull request"],"status":"422"}'), 'Review Can not approve your own pull request')
  assert.equal(gitHubRefusal('{"message":"Validation Failed","errors":[{"message":"line must be part of the diff"},{"code":"custom"}]}'), 'line must be part of the diff')
  assert.equal(gitHubRefusal('{"message":"Resource not accessible"}'), 'Resource not accessible')
  assert.equal(gitHubRefusal('<html>'), '')
})

test('the list of files names the commit it was made from', () => {
  assert.equal(filesHead([{ filename: 'a' }, { contents_url: `https://api.github.com/repos/o/r/contents/a%20b.ts?ref=${HEAD}` }]), HEAD)
  assert.equal(filesHead([{ contents_url: 'https://api.github.com/repos/o/r/contents/a?ref=main' }]), undefined)
  // As GitHub lists them: a deleted file's address names a commit before the head.
  const deleted = { status: 'removed', contents_url: `https://api.github.com/repos/o/r/contents/old.ts?ref=${'d'.repeat(40)}` }
  assert.equal(filesHead([deleted, { status: 'modified', contents_url: `https://api.github.com/repos/o/r/contents/a.ts?ref=${HEAD}` }]), HEAD)
  assert.equal(filesHead([deleted]), undefined)
  assert.equal(filesHead(null), undefined)
})
