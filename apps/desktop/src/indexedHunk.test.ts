import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indexedDiff, indexedHunkPatch } from './main/indexedHunk.ts'

const header = 'diff --git a/file.txt b/file.txt\nindex ' + 'a'.repeat(40) + '..' + 'b'.repeat(40) +
  ' 100644\n--- a/file.txt\n+++ b/file.txt\n'

test('one text hunk is applied to the whole preimage, preserving other edits and line endings', () => {
  const diff = indexedDiff(header + '@@ -1 +1 @@\n-first\r\n+new first\r\n@@ -3 +3 @@\n-last\n\\ No newline at end of file\n+new last\n\\ No newline at end of file\n')
  assert.ok(diff)
  const source = 'first\r\nmiddle\r\nlast'
  const stage = indexedHunkPatch(diff, source, 1, false)
  assert.ok(stage?.includes('@@ -1,3 +1,3 @@\n-first\r\n-middle\r\n-last\n\\ No newline at end of file\n+first\r\n+middle\r\n+new last\n'))
  const unstage = indexedHunkPatch(diff, 'new first\r\nmiddle\r\nnew last', 0, true)
  assert.ok(unstage?.endsWith('+first\r\n+middle\r\n+new last\n\\ No newline at end of file\n'))
  assert.equal(indexedHunkPatch(diff, 'first\r\nmiddle\r\nchanged since', 1, false), null)
  assert.equal(indexedHunkPatch(diff, source, 2, false), null)
})

test('a hunk with zero original lines inserts after the header position', () => {
  const diff = indexedDiff(header + '@@ -2,0 +3 @@\n+inserted\n')
  assert.ok(diff)
  assert.ok(indexedHunkPatch(diff, 'one\ntwo\nthree\n', 0, false)?.endsWith('+one\n+two\n+inserted\n+three\n'))
})

test('only a single diff of a tracked regular text file gets a hunk revision', () => {
  const text = '@@ -1 +1 @@\n-file\n+file changed\n'
  assert.equal(indexedDiff(header + 'Binary files differ\n'), null)
  assert.equal(indexedDiff(header.replace('100644', '120000') + text), null)
  assert.equal(indexedDiff(header + text.replace('changed', '\u0000')), null)
  assert.notEqual(indexedDiff(header + text)?.revision, indexedDiff(header + text.replace('changed', 'edited'))?.revision)
})
