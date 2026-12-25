import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_MARKS, readMarks, stillViewed, viewedKey, viewedLinesHash, viewedPatchHash, viewedSignature, withMark } from './renderer/src/changesViewed.ts'

const file = { path: 'src/a.ts', added: 3, removed: 1 }
const line = (kind: string, text: string) => ({ kind, text })

test('a mark holds while the file is as it was, and ends when its counts change', () => {
  const mark = { sig: viewedSignature(file) }
  assert.equal(stillViewed(mark, file), true)
  assert.equal(stillViewed(mark, { ...file, added: 4 }), false)
  assert.equal(stillViewed(mark, { ...file, removed: 2 }), false)
  assert.equal(stillViewed(mark, { ...file, binary: true }), false)
  assert.equal(stillViewed(undefined, file), false)
})

test('a mark ends when the lines change even though the counts stay', () => {
  const before = viewedLinesHash([line('add', 'x'), line('del', 'y'), line('ctx', 'same')])
  const mark = { sig: viewedSignature(file), lines: before }
  assert.equal(stillViewed(mark, file, before), true)
  assert.equal(stillViewed(mark, file, viewedLinesHash([line('add', 'z'), line('del', 'y')])), false)
  assert.equal(stillViewed(mark, file, undefined), true, 'lines not known yet: the counts decide')
  assert.equal(stillViewed({ sig: mark.sig }, file, before), true, 'a mark without lines is kept by its counts')
})

test('context lines do not count in the hash, added and removed lines differ from each other', () => {
  assert.equal(viewedLinesHash([line('ctx', 'a'), line('add', 'x')]), viewedLinesHash([line('add', 'x'), line('ctx', 'b')]))
  assert.notEqual(viewedLinesHash([line('add', 'x')]), viewedLinesHash([line('del', 'x')]))
})

test('a diff that is still text gives the same hash, wherever its parts are in the file', () => {
  const lines = viewedLinesHash([line('del', 'b'), line('add', 'c'), line('add', '')])
  assert.equal(viewedPatchHash('@@ -1,2 +1,3 @@ top\n a\n-b\n+c\n+'), lines)
  assert.equal(viewedPatchHash('@@ -9,2 +9,3 @@\n other\n-b\n+c\n+\n\\ No newline at end of file'), lines)
  assert.notEqual(viewedPatchHash('@@ -1,2 +1,3 @@\n a\n-b\n+C\n+'), lines)
})

test('the key tells folders, groups, paths and moves apart', () => {
  const a = viewedKey('/r', 'uncommitted', file)
  assert.notEqual(a, viewedKey('/r2', 'uncommitted', file))
  assert.notEqual(a, viewedKey('/r', 'committed', file))
  assert.notEqual(a, viewedKey('/r', 'uncommitted', { ...file, oldPath: 'old.ts' }))
})

test('what was kept is read back, and what is not a mark is left out', () => {
  assert.deepEqual(readMarks({ k: { sig: '1:1', lines: 'h' }, bad: 1, worse: { sig: 2 }, ok: { sig: 's' } }), { k: { sig: '1:1', lines: 'h' }, ok: { sig: 's' } })
  assert.deepEqual(readMarks(null), {})
  assert.deepEqual(readMarks([1]), {})
})

test('marks are added, replaced and removed, and the oldest go past the limit', () => {
  let marks = withMark({}, 'a', { sig: '1' })
  marks = withMark(marks, 'b', { sig: '2' })
  marks = withMark(marks, 'a', { sig: '3' })
  assert.deepEqual(Object.keys(marks), ['b', 'a'])
  assert.deepEqual(withMark(marks, 'b', null), { a: { sig: '3' } })
  let many: Record<string, { sig: string }> = {}
  for (let i = 0; i < MAX_MARKS + 5; i++) many = withMark(many, `k${i}`, { sig: 's' })
  assert.equal(Object.keys(many).length, MAX_MARKS)
  assert.equal('k0' in many, false)
  assert.equal(`k${MAX_MARKS + 4}` in many, true)
})
