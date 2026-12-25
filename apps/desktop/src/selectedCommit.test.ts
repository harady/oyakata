import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectedCommit } from './main/selectedCommit.ts'

const header = 'abc commit 230\ntree abc\nauthor Test Author <test@example.com> 1735689600 -0800\n' +
  'committer Someone Else <other@example.com> 1735999999 +0100\ngpgsig signature\n more'

test('shows the author and author date, without the email, signature or committer', () => {
  assert.deepEqual(selectedCommit(header + '\n\nWhy\r\n\r\n  one\r\n\r\ntwo\r\n\n'), {
    author: 'Test Author', authoredAt: Date.parse('2025-01-01T00:00:00Z'), subject: 'Why', body: '  one\n\ntwo',
  })
})

test('keeps the second line without a blank separator and allows no body', () => {
  assert.equal(selectedCommit(header + '\n\nA\nB\n')?.body, 'B')
  assert.equal(selectedCommit(header + '\n\nA\n')?.body, '')
  assert.equal(selectedCommit(header + '\n\n\n')?.subject, '')
})

test('a missing or malformed author cannot borrow one from the message', () => {
  assert.equal(selectedCommit('tree abc\n\nauthor Test <test@example.com> 123 +0000\n'), undefined)
  assert.equal(selectedCommit(header.replace('1735689600', '9999999999999999') + '\n\nA'), undefined)
})
