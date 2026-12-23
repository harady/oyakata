import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filesHead, gitHubRefusal, parseReviewStanding, reviewArrived, reviewRequest, reviewToSubmit, sameReview, type ReviewToSubmit } from './index.ts'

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

test('a review whose answer was lost is known by being new, the person’s own, and the same', () => {
  const unsure = { before: [1], review: review({ body: 'Looks\nright' }) }
  const row = (o: object) => ({ databaseId: 2, state: 'COMMENTED', body: 'Looks\r\nright', author: { login: 'me' }, ...o })
  assert.equal(reviewArrived(unsure, standing([row({})])), true)
  for (const other of [row({ databaseId: 1 }), row({ author: { login: 'bea' } }), row({ state: 'APPROVED' }), row({ body: 'Else' })]) {
    assert.equal(reviewArrived(unsure, standing([other])), false)
  }
  assert.equal(sameReview(review(), review()), true)
  assert.equal(sameReview(review(), review({ comments: [{ path: 'a', line: 1, body: 'x' }] })), false)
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
