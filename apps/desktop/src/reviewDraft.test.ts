import assert from 'node:assert/strict'
import { test } from 'node:test'
import { suggestionFor } from '@oyakata/core'
import { afterReviewSent, hasWords, movedTo, onLines, placeOf, sameLines, type Draft } from './renderer/src/reviewDraft.ts'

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

const file = new Map([[1, 'one'], [2, 'two'], [3, 'return 1'], [4, 'four']])
const lines = (...n: number[]) => n.map((newNo) => ({ newNo, text: file.get(newNo)! }))

test('a comment is on one line or on several, and knows when any of them changed', () => {
  assert.deepEqual(onLines('file.ts', lines(3)), { path: 'file.ts', line: 3, text: 'return 1' })
  const several = { ...line, ...onLines('file.ts', lines(2, 3)) }
  assert.deepEqual([placeOf(line), placeOf(several)], ['file.ts:3', 'file.ts:2-3'])
  assert.ok(sameLines(line, file) && sameLines(several, file))
  assert.ok(!sameLines(several, new Map([...file, [2, 'too']])))
  assert.ok(!sameLines(several, new Map([[3, 'return 1']])) && !sameLines(line, undefined))
})

test('one moved to other lines suggests those, unless the suggestion was written over', () => {
  const open = { ...line, ...onLines('file.ts', lines(2, 3)), body: 'Like this?\n' + suggestionFor('two\nreturn 1') + '\n' }
  const on = movedTo(open, onLines('file.ts', lines(3)))
  assert.deepEqual(on, { ...line, body: 'Like this?\n' + suggestionFor('return 1') + '\n' })
  const own = 'Like this?\n' + suggestionFor('return 2')
  assert.equal(movedTo({ ...open, body: own }, onLines('file.ts', lines(1, 2, 3))).body, own)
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
