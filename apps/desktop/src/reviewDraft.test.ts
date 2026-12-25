import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterReviewSent, hasWords, type Draft } from './renderer/src/reviewDraft.ts'

const line = { id: 'a', path: 'file.ts', line: 3, text: 'return 1', body: 'Why one?' }
const sent: Draft = { verdict: 'approve', body: 'Looks good', comments: [line], unsaved: [] }
const edit = { ...line, id: 'edit-a', of: line.id, body: 'Could we name this constant?' }

test('editing a line in another window while a review goes out leaves the new words unfinished', () => {
  const next = afterReviewSent({ ...sent, unsaved: [edit] }, sent)
  assert.deepEqual(next.comments, [])
  assert.equal(next.body, '')
  assert.deepEqual(next.unsaved, [{ ...line, id: edit.id, body: edit.body }])
  assert.ok(hasWords(next, next.unsaved[0]!))
})

test('the original words and empty edits do not bring a submitted comment back', () => {
  for (const body of [line.body, '', '  ']) {
    const next = afterReviewSent({ ...sent, unsaved: [{ ...edit, body }] }, sent)
    assert.deepEqual(next, { verdict: 'comment', body: '', comments: [], unsaved: [] })
  }
})

test('a saved revision keeps its open editor, other new lines and the new summary', () => {
  const changed = { ...line, body: 'Why return one?' }
  const added = { ...line, id: 'b', line: 6 }
  const draft = { ...sent, body: 'Another thought', comments: [changed], unsaved: [edit, added] }
  assert.deepEqual(afterReviewSent(draft, sent), { ...draft, verdict: 'comment' })
})
