import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mobileMerge, parseMobilePullAsk, parseMobilePullNumber, parseMobileReview, parseUnsureReviews, pullChangedSince, pullRequestToMerge } from './index.ts'

const head = 'a'.repeat(40)
const pull = (o: Record<string, unknown> = {}) => ({ number: 7, state: 'open', merged: false, draft: false, title: 'Fix it', mergeable_state: 'clean', node_id: 'PR_7', head: { sha: head, ref: 'fix' }, base: { ref: 'main' }, ...o })
const held = { number: 7, url: 'https://github.com/example/app/pull/7' }
const shown = (o?: Record<string, unknown>, repo: unknown = { allow_merge_commit: true }) => mobileMerge(held, pullRequestToMerge(pull(o), repo, 7)!, 'dana')

test('a phone is shown the two branches, the commit and the account', () => {
  assert.deepEqual(shown(), { number: 7, url: held.url, title: 'Fix it', branch: 'fix', base: 'main', head, methods: ['merge'], login: 'dana' })
  assert.equal(shown({ base: null }), null)
})

test('and whether auto-merge can be turned on, is on, or is not allowed', () => {
  assert.equal(shown({ mergeable_state: 'blocked' })?.auto, 'can')
  assert.equal(shown({ mergeable_state: 'blocked' }, { allow_auto_merge: false })?.auto, 'not-allowed')
  assert.equal(shown()?.auto, undefined)
  const on = shown({ mergeable_state: 'blocked', auto_merge: { merge_method: 'squash', enabled_by: { login: 'dana' } } })
  assert.deepEqual([on?.auto, on?.autoMerge], [undefined, { method: 'squash', by: 'dana' }])
})

test('one merged is told from one closed', () => {
  assert.deepEqual([shown({ state: 'closed', merged: true })?.merged, shown({ state: 'closed' })?.merged, shown({ state: 'closed' })?.blocker], [true, undefined, 'closed'])
})

test('a merge is asked for with all that was shown, and one of the known ways', () => {
  const asked = { act: 'merge', number: 7, head, base: 'main', login: 'dana', method: 'merge' }
  assert.deepEqual(parseMobilePullAsk({ ...asked, session: 's', more: 1 }), asked)
  for (const wrong of [{ act: 'close' }, { method: 'force' }, { method: undefined }, { head: 'abc' }, { base: '' }, { login: undefined }, { number: 0 }, { number: '7' }]) assert.equal(parseMobilePullAsk({ ...asked, ...wrong }), null, JSON.stringify(wrong))
  assert.equal(parseMobilePullAsk(null), null)
  assert.deepEqual(parseMobilePullAsk({ ...asked, act: 'auto-off' }), { act: 'auto-off', number: 7, head, base: 'main', login: 'dana' })
  assert.deepEqual(['7', '0', '-1', '7a', null].map(parseMobilePullNumber), [7, null, null, null, null])
})

test('a review from a phone has words on the whole alone, and none is taken without them but an approval', () => {
  const asked = { number: 7, login: 'dana', verdict: 'approve', body: ' Good ', head }
  assert.deepEqual(parseMobileReview({ ...asked, session: 's', comments: [{ path: 'a', line: 1, body: 'x' }] }), { number: 7, login: 'dana', review: { verdict: 'approve', body: 'Good', comments: [], head } })
  assert.equal(parseMobileReview({ ...asked, again: true })?.again, true)
  assert.ok(parseMobileReview({ ...asked, body: '' }))
  for (const wrong of [{ verdict: 'comment', body: ' ' }, { verdict: 'request-changes', body: '' }, { verdict: 'x' }, { login: '' }, { number: 0 }, { head: 'x' }]) assert.equal(parseMobileReview({ ...asked, ...wrong }), null, JSON.stringify(wrong))
})

test('that a review arrived is kept with it, and who opened the pull request is told', () => {
  const review = { verdict: 'approve' as const, body: '', comments: [], head }
  assert.deepEqual(parseUnsureReviews({ a: { before: [1], review, arrived: true }, b: { before: [], review } }), { a: { before: [1], review, arrived: true }, b: { before: [], review } })
  assert.deepEqual([shown({ user: { login: 'Dana' } })?.own, shown({ user: { login: 'eve' } })?.own], [true, undefined])
})

test('other commits, another branch to go into or another account: not what was shown', () => {
  const now = { act: 'merge' as const, head, base: 'main', login: 'dana' }
  assert.equal(pullChangedSince({ ...now, login: 'Dana' }, now), null)
  assert.match(pullChangedSince(now, { ...now, head: 'b'.repeat(40) })!, /new commits/)
  assert.match(pullChangedSince(now, { ...now, base: 'release' })!, /another branch/)
  assert.match(pullChangedSince(now, { ...now, login: 'eve' })!, /account/)
})

test('held back, or a check not passed, since it was shown: not merged, but auto-merge can be turned on', () => {
  const asked = { act: 'merge' as const, head, base: 'main', login: 'dana' }
  assert.match(pullChangedSince(asked, { ...asked, blocker: 'blocked' })!, /does not let it merge/)
  assert.match(pullChangedSince(asked, { ...asked, blocker: 'checking' })!, /still working out/)
  assert.equal(pullChangedSince({ ...asked, act: 'auto-on' }, { ...asked, blocker: 'blocked' }), null)
  assert.match(pullChangedSince(asked, { ...asked, failing: true })!, /has not passed/)
  assert.equal(pullChangedSince({ ...asked, failing: true }, { ...asked, failing: true }), null)
})
