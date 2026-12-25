import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseProjectPullRequests, stackDepth } from './index.ts'

const row = (number: number, o: Record<string, unknown> = {}) => ({
  number,
  title: `Change ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  isDraft: false,
  author: { login: 'bea' },
  headRefName: `feature/${number}`,
  baseRefName: 'main',
  isCrossRepository: false,
  updatedAt: `2026-12-10T0${number % 10}:00:00Z`,
  reviewDecision: '',
  reviewRequests: [],
  statusCheckRollup: [],
  ...o,
})

test('a failure after two hundred successful checks still marks the pull request as failing', () => {
  const statusCheckRollup = [
    ...Array.from({ length: 200 }, (_, i) => ({ name: String(i), status: 'COMPLETED', conclusion: 'SUCCESS' })),
    { name: 'last', status: 'COMPLETED', conclusion: 'FAILURE' },
  ]
  assert.equal(parseProjectPullRequests(JSON.stringify([row(1, { statusCheckRollup })]), '')[0]?.checks, 'fail')
})

test("a project's pull requests: who is asked, whose, the review and checks of each", () => {
  const list = parseProjectPullRequests(JSON.stringify([
    row(1, { author: { login: 'Me' }, reviewDecision: 'APPROVED', statusCheckRollup: [
      { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'StatusContext', context: 'ci/lint', state: 'SUCCESS' },
    ] }),
    row(2, { isDraft: true, reviewRequests: [{ login: 'me' }, { name: 'core', slug: 'core' }], reviewDecision: 'CHANGES_REQUESTED', statusCheckRollup: [
      { name: 'build', status: 'IN_PROGRESS', conclusion: '' },
    ] }),
    row(3, { statusCheckRollup: [{ name: 'build', status: 'COMPLETED', conclusion: 'FAILURE' }, { name: 'test', status: 'QUEUED' }] }),
  ]), 'me')
  assert.deepEqual(list.map((p) => p.number), [3, 2, 1], 'most recently updated first')
  const [three, two, one] = list
  assert.deepEqual(one, {
    number: 1, title: 'Change 1', url: 'https://github.com/acme/app/pull/1', draft: false, author: 'Me', head: 'feature/1', base: 'main',
    updatedAt: '2026-12-10T01:00:00Z', review: 'approved', reviewRequested: false, mine: true, checks: 'pass',
  })
  assert.equal(two!.draft, true)
  assert.equal(two!.review, 'changes')
  assert.equal(two!.reviewRequested, true)
  assert.equal(two!.mine, false)
  assert.equal(two!.checks, 'pending')
  assert.equal(three!.checks, 'fail')
  assert.equal(three!.review, undefined)
  assert.equal(parseProjectPullRequests(JSON.stringify([row(1, { author: { login: 'me' } })]), '')[0]!.mine, false, 'no one is signed in')
  assert.equal(parseProjectPullRequests(JSON.stringify([row(1)]), 'me')[0]!.checks, null, 'no checks')
})

test('a stacked pull request comes right under the one it goes into', () => {
  const list = parseProjectPullRequests(JSON.stringify([
    row(5, { headRefName: 'top', baseRefName: 'middle' }),
    row(4),
    row(3, { headRefName: 'middle', baseRefName: 'bottom' }),
    row(1, { headRefName: 'bottom' }),
  ]), 'me')
  assert.deepEqual(list.map((p) => [p.number, p.stackedOn ?? 0, stackDepth(list, p)]), [[4, 0, 0], [1, 0, 0], [3, 1, 1], [5, 3, 2]])
})

test("a fork's branch is never one to stack on, though it shares a name with this repository's", () => {
  const list = parseProjectPullRequests(JSON.stringify([
    row(3, { headRefName: 'main', baseRefName: 'main', isCrossRepository: true }),
    row(2),
    row(1, { headRefName: 'main', baseRefName: 'release', isCrossRepository: undefined }),
    row(4, { headRefName: 'fix', baseRefName: 'main' }),
  ]), 'me')
  assert.deepEqual(list.map((p) => [p.number, p.stackedOn ?? 0]), [[4, 0], [3, 0], [2, 0], [1, 0]],
    'a same-named fork branch (3) or one gh says nothing of (1) takes nothing under it')
  const told = parseProjectPullRequests(JSON.stringify([row(5, { headRefName: 'base' }), row(6, { headRefName: 'top', baseRefName: 'base' })]), 'me')
  assert.equal(told.find((p) => p.number === 6)!.stackedOn, 5, 'this repository’s own branch still does')
})

test('branches that go into each other in a ring are listed, none stacked on the other', () => {
  const list = parseProjectPullRequests(JSON.stringify([row(2, { headRefName: 'a', baseRefName: 'b' }), row(1, { headRefName: 'b', baseRefName: 'a' })]), 'me')
  assert.deepEqual(list.map((p) => p.number).sort(), [1, 2])
  assert.ok(list.some((p) => !p.stackedOn))
  assert.ok(list.every((p) => stackDepth(list, p) < 10))
})

test('what cannot be read is left out', () => {
  assert.deepEqual(parseProjectPullRequests('not json', 'me'), [])
  assert.deepEqual(parseProjectPullRequests('{}', 'me'), [])
  const list = parseProjectPullRequests(JSON.stringify([
    row(1, { url: 'https://example.com/acme/app/pull/1' }),
    row(2, { url: 'https://github.com/acme/app/pull/3' }),
    row(4, { headRefName: '' }),
    row(0),
    null,
    row(6, { title: 'Line\nbreak', updatedAt: 'later' }),
    row(6),
  ]), 'me')
  assert.deepEqual(list.map((p) => [p.number, p.title, p.updatedAt]), [[6, 'Line break', '']])
})
