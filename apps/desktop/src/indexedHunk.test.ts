import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indexedDiff, indexedHunkPatch, withoutHunk as takeOut } from './main/indexedHunk.ts'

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

const bytes = (text: string) => Buffer.from(text, 'utf8')
/** `checkedOut`: what is staged, as Git writes it: not looked at where the file says itself how its lines end. */
const withoutHunk = (file: Buffer, hunk: string, checkedOut = '') => takeOut(file, hunk, bytes(checkedOut))

test('a hunk is taken out of a file and nothing else in it changes', () => {
  const hunk = '@@ -2,3 +2,4 @@\n é\n-old\n+new\n+more\n end\n'
  assert.equal(withoutHunk(bytes('top\né\nnew\nmore\nend\nedited too\n'), hunk)?.toString(), 'top\né\nold\nend\nedited too\n')
  assert.equal(withoutHunk(bytes('top\né\nnew, since\nmore\nend\n'), hunk), null)
  assert.equal(withoutHunk(bytes('top\né\nnew\n'), hunk), null)
  // Lines only added, and only taken out.
  assert.equal(withoutHunk(bytes('a\nb\nc\n'), '@@ -1,2 +1,3 @@\n a\n+b\n c\n')?.toString(), 'a\nc\n')
  assert.equal(withoutHunk(bytes('a\nc\n'), '@@ -1,3 +1,2 @@\n a\n-b\n c\n')?.toString(), 'a\nb\nc\n')
})

test('lines put back end as the file has them, and lines Git could not read stay as they are', () => {
  const hunk = '@@ -1,3 +1,3 @@\n a\n-old\n+new\n c\n'
  assert.equal(withoutHunk(bytes('a\r\nnew\r\nc\r\n'), hunk)?.toString(), 'a\r\nold\r\nc\r\n')
  // Its own mix of line ends is kept.
  assert.equal(withoutHunk(bytes('a\r\nnew\r\nc\nlast\n'), hunk)?.toString(), 'a\r\nold\r\nc\nlast\n')
  // A file Git holds with \r\n says so in its diff.
  assert.equal(withoutHunk(bytes('a\r\nnew\r\nc\r\n'), '@@ -1,3 +1,3 @@\n a\r\n-old\r\n+new\r\n c\r\n')?.toString(), 'a\r\nold\r\nc\r\n')
  const odd = Buffer.concat([bytes('a\nnew\nc\n'), Buffer.from([0xff, 0xfe, 0x0a])])
  assert.deepEqual(withoutHunk(odd, hunk), Buffer.concat([bytes('a\nold\nc\n'), Buffer.from([0xff, 0xfe, 0x0a])]))
})

test('a last line without its end is put back, and taken out, as it was', () => {
  const none = '\\ No newline at end of file\n'
  assert.equal(withoutHunk(bytes('a\nnew\n'), `@@ -1,2 +1,2 @@\n a\n-old\n${none}+new\n`)?.toString(), 'a\nold')
  assert.equal(withoutHunk(bytes('a\nold\nnew'), `@@ -1,2 +1,3 @@\n a\n-old\n${none}+old\n+new\n${none}`)?.toString(), 'a\nold')
  assert.equal(withoutHunk(bytes('a\nnew'), `@@ -1,2 +1,2 @@\n a\n-old\n+new\n${none}`)?.toString(), 'a\nold\n')
})

test('where the file has no line end to go by, lines end as Git writes them', () => {
  const none = '\\ No newline at end of file\n'
  // One line, its end taken off; and a file emptied.
  const one = `@@ -1 +1 @@\n-old\n+new\n${none}`
  assert.equal(withoutHunk(bytes('new'), one, 'old\r\n')?.toString(), 'old\r\n')
  assert.equal(withoutHunk(bytes('new'), one, 'old\n')?.toString(), 'old\n')
  assert.equal(withoutHunk(bytes(''), '@@ -1,2 +0,0 @@\n-a\n-b\n', 'a\r\nb\r\n')?.toString(), 'a\r\nb\r\n')
  assert.equal(withoutHunk(bytes(''), `@@ -1,2 +0,0 @@\n-a\n-b\n${none}`, 'a\nb')?.toString(), 'a\nb')
  // The rest of the file goes before Git: written with \\n where Git would write \\r\\n, it stays so.
  const last = `@@ -3 +3 @@\n-old\n+new\n${none}`
  assert.equal(withoutHunk(bytes('a\nb\nnew'), last, 'a\r\nb\r\nold\r\n')?.toString(), 'a\nb\nold\n')
  assert.equal(withoutHunk(bytes('a\r\nb\r\nnew'), last, 'a\r\nb\r\nold\r\n')?.toString(), 'a\r\nb\r\nold\r\n')
})
