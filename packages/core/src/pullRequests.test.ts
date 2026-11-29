import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePullRequests } from './index.ts'

const pr = (o: Record<string, unknown>) => ({ headRefName: 'feature/a', number: 1, state: 'OPEN', isDraft: false, url: 'https://github.com/o/r/pull/1', updatedAt: '2026-01-01T00:00:00Z', ...o })

test("each branch's pull request is read from gh's list, with its state", () => {
  const list = [
    pr({}),
    pr({ headRefName: 'feature/b', number: 2, isDraft: true, url: 'https://github.com/o/r/pull/2' }),
    pr({ headRefName: 'feature/c', number: 3, state: 'MERGED', url: 'https://github.com/o/r/pull/3' }),
    pr({ headRefName: 'feature/d', number: 4, state: 'CLOSED', url: 'https://github.com/o/r/pull/4' }),
  ]
  assert.deepEqual(parsePullRequests(JSON.stringify(list)), {
    'feature/a': { number: 1, state: 'open', url: 'https://github.com/o/r/pull/1' },
    'feature/b': { number: 2, state: 'draft', url: 'https://github.com/o/r/pull/2' },
    'feature/c': { number: 3, state: 'merged', url: 'https://github.com/o/r/pull/3' },
    'feature/d': { number: 4, state: 'closed', url: 'https://github.com/o/r/pull/4' },
  })
})

test('a branch with several pull requests shows the open one, else the latest', () => {
  const list = [
    pr({ number: 5, state: 'CLOSED', updatedAt: '2026-03-01T00:00:00Z', url: 'https://github.com/o/r/pull/5' }),
    pr({ number: 6, state: 'OPEN', updatedAt: '2026-02-01T00:00:00Z', url: 'https://github.com/o/r/pull/6' }),
    pr({ headRefName: 'feature/x', number: 7, state: 'CLOSED', updatedAt: '2026-01-01T00:00:00Z', url: 'https://github.com/o/r/pull/7' }),
    pr({ headRefName: 'feature/x', number: 8, state: 'MERGED', updatedAt: '2026-02-01T00:00:00Z', url: 'https://github.com/o/r/pull/8' }),
  ]
  const got = parsePullRequests(JSON.stringify(list))
  assert.equal(got['feature/a']?.number, 6)
  assert.equal(got['feature/x']?.number, 8)
})

test('what cannot be read, or is not a web page, is left out', () => {
  assert.deepEqual(parsePullRequests('not json'), {})
  assert.deepEqual(parsePullRequests('{}'), {})
  const list = [pr({ url: 'file:///C:/x' }), pr({ headRefName: 'b', url: 'javascript:alert(1)' }), pr({ headRefName: 'c', state: 'WEIRD' }), pr({ headRefName: 'd', number: -1 }), pr({ headRefName: '' })]
  assert.deepEqual(parsePullRequests(JSON.stringify(list)), {})
})
