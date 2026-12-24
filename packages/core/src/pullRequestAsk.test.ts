import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conflictsMessage, fixChecksMessage, parsePullRequestAsk, reviewCommentsMessage } from './index.ts'

const pr = { number: 48, title: 'Show more (orders), and fix only what is asked', url: 'https://github.com/example/web/pull/48' }

test('the message about failing checks is read back, sent by a click or by Auto-fix', () => {
  const checks = [
    { name: 'test (windows)', workflow: 'CI', state: 'fail' as const, link: 'https://github.com/example/web/actions/runs/1' },
    { name: 'lint: strict', state: 'cancelled' as const },
    { name: 'build', state: 'pass' as const },
  ]
  const logs = { 'test (windows)': 'one\n\n- not a check\nlast' }
  for (const fenced of [false, true]) {
    assert.deepEqual(parsePullRequestAsk(fixChecksMessage(pr, checks, logs, fenced)), { kind: 'checks', number: 48, about: ['test (windows) (CI)', 'lint: strict — cancelled'] })
  }
  assert.deepEqual(parsePullRequestAsk(fixChecksMessage(pr, []))?.about, [])
})

test('so are the one about new review comments, by where each is, and the one about conflicts', () => {
  const comments = [
    { id: 1, path: 'src/orders.ts', line: 12, body: 'Rename it.\n- and this\n\n- and that', author: 'ann' },
    { id: 2, replyTo: 1, path: 'src/list.ts', body: 'Why?', author: 'bo' },
  ]
  assert.deepEqual(parsePullRequestAsk(reviewCommentsMessage(pr, comments)), { kind: 'review', number: 48, about: ['src/orders.ts:12 (@ann)', 'src/list.ts (@bo, a reply)'] })
  assert.deepEqual(parsePullRequestAsk(conflictsMessage(pr, 'main')), { kind: 'conflicts', number: 48, about: [] })
  assert.deepEqual(parsePullRequestAsk(conflictsMessage(pr)), { kind: 'conflicts', number: 48, about: [] })
})

test('the words of a person are not taken for one', () => {
  for (const text of ['Look into the failing checks of pull request #48', 'Pull request #48 conflicts with main. Resolve the conflicts.', `Please: ${fixChecksMessage(pr, [])}`, '']) assert.equal(parsePullRequestAsk(text), null)
})
