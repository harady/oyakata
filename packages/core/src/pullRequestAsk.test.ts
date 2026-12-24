import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conflictsMessage, fixChecksMessage, parsePullRequestAsk, reviewCommentsMessage, sessionMailText } from './index.ts'

const pr = { number: 48, title: 'Show more (orders), and fix only what is asked', url: 'https://github.com/example/web/pull/48' }

test('the message of Auto-fix about failing checks is read back', () => {
  const checks = [
    { name: 'test (windows)', workflow: 'CI', state: 'fail' as const, link: 'https://github.com/example/web/actions/runs/1' },
    { name: 'lint: strict', state: 'cancelled' as const },
    { name: 'build', state: 'pass' as const },
  ]
  const logs = { 'test (windows)': 'one\n\n- not a check\nlast' }
  assert.deepEqual(parsePullRequestAsk(fixChecksMessage(pr, checks, logs, true)), { kind: 'checks', number: 48, about: ['test (windows) (CI)', 'lint: strict — cancelled'] })
  // The one a click puts in the message box is the person's to change and send.
  assert.equal(parsePullRequestAsk(fixChecksMessage(pr, checks, logs)), null)
  assert.deepEqual(parsePullRequestAsk(fixChecksMessage(pr, [], {}, true))?.about, [])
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
  for (const text of ['Look into the failing checks of pull request #48', 'Pull request #48 conflicts with main. Resolve the conflicts.', '']) assert.equal(parsePullRequestAsk(text), null)
  for (const whole of [fixChecksMessage(pr, [], {}, true), reviewCommentsMessage(pr, []), conflictsMessage(pr, 'main')]) {
    assert.ok(parsePullRequestAsk(whole))
    // Words around it would be hidden behind the card.
    for (const text of [`Please: ${whole}`, `${whole}\n\nAnd use tabs.`, sessionMailText({ title: 'Other', vendor: 'claude' }, whole)]) assert.equal(parsePullRequestAsk(text), null)
  }
})
