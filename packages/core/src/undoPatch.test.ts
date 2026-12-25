import assert from 'node:assert/strict'
import { test } from 'node:test'
import { patchedFiles, textBefore } from './undoPatch.ts'

const id = (n: number) => String(n).repeat(40)
const head = (path: string, ids = `${id(1)}..${id(2)}`) => `diff --git a/${path} b/${path}\nindex ${ids}\n--- a/${path}\n+++ b/${path}\n`
const only = (diff: string) => {
  const { files, unknown } = patchedFiles(diff)
  assert.deepEqual(unknown, [])
  assert.equal(files.length, 1)
  return files[0]!
}

test('a changed file goes back exactly, line ends and all', () => {
  const file = only(head('a.txt') + '@@ -1,2 +1,2 @@\n-a0\r\n+a1\r\n keep\r\n')
  assert.deepEqual([file.path, file.oldPath, file.oldId, file.id], ['a.txt', 'a.txt', id(1), id(2)])
  assert.equal(textBefore(file, 'a1\r\nkeep\r\n', true), 'a0\r\nkeep\r\n')
  // The same words with other line ends are not what the turn wrote.
  assert.equal(textBefore(file, 'a1\nkeep\n', false), null)
})

test("the person's own lines stay, wherever they are", () => {
  const file = only(head('a.txt') + '@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n+more\n three\n@@ -10,2 +11,1 @@\n ten\n-eleven\n')
  const now = 'mine\none\nTWO\nmore\nthree\nmine too\nten\nafter\n'
  assert.equal(textBefore(file, now, false), 'mine\none\ntwo\nthree\nmine too\nten\neleven\nafter\n')
})

test('a place changed since, or found twice, stops it', () => {
  const file = only(head('a.txt') + '@@ -1,2 +1,2 @@\n-a0\n+a1\n keep\n')
  assert.equal(textBefore(file, 'a1 mine\nkeep\n', false), null)
  assert.equal(textBefore(file, 'a1\nmine\nkeep\n', false), null)
  assert.equal(textBefore(file, 'a1\nkeep\na1\nkeep\n', false), null)
  // Just as the turn left it, its place is known by its number.
  assert.equal(textBefore(only(head('a.txt') + '@@ -3,2 +3,2 @@\n-a0\n+a1\n keep\n'), 'a1\nkeep\na1\nkeep\n', true), 'a1\nkeep\na0\nkeep\n')
})

test('a file emptied by the turn goes back only when it still is', () => {
  const file = only(head('a.txt') + '@@ -1,2 +0,0 @@\n-one\n-two\n')
  assert.equal(textBefore(file, '', true), 'one\ntwo\n')
  assert.equal(textBefore(file, 'mine\n', false), null)
})

test('a last line with no line end is told apart', () => {
  const file = only(head('n.txt') + '@@ -1 +1 @@\n-x0\n\\ No newline at end of file\n+x1\n')
  assert.equal(textBefore(file, 'x1\n', true), 'x0')
  assert.equal(textBefore(file, 'x1', false), null)
  // Lines added after it since: what it was before would run into them.
  assert.equal(textBefore(file, 'x1\nmine\n', false), null)
  const other = only(head('n.txt') + '@@ -1 +1,2 @@\n-x0\n+x0\n+x1\n\\ No newline at end of file\n')
  assert.equal(textBefore(other, 'x0\nx1', true), 'x0\n')
})

test('files made, deleted and renamed', () => {
  const made = only(`diff --git a/new dir/n.txt b/new dir/n.txt\nnew file mode 100644\nindex ${id(0)}..${id(2)}\n--- /dev/null\n+++ b/new dir/n.txt\n@@ -0,0 +1 @@\n+made\n`)
  assert.deepEqual([made.path, made.oldPath], ['new dir/n.txt', null])
  assert.equal(textBefore(made, 'made\n', true), '')
  const gone = only(`diff --git a/日本 語.sh b/日本 語.sh\ndeleted file mode 100755\nindex ${id(1)}..${id(0)}\n--- a/日本 語.sh\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n`)
  assert.deepEqual([gone.path, gone.oldPath, gone.executable], [null, '日本 語.sh', true])
  assert.equal(textBefore(gone, '', true), 'gone\n')
  const empty = only(`diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex ${id(0)}..${id(2)}\n`)
  assert.deepEqual([empty.path, empty.oldPath, empty.hunks], ['e.txt', null, []])
  const moved = only('diff --git a/a.txt b/b.txt\nsimilarity index 100%\nrename from a.txt\nrename to b.txt\n')
  assert.deepEqual([moved.path, moved.oldPath], ['b.txt', 'a.txt'])
  assert.equal(textBefore(moved, 'same\n', false), 'same\n')
})

test('lines that look like headers are lines', () => {
  const file = only(head('q.sql') + '@@ -1,2 +1,2 @@\n--- old note\n+++ new note\n end\n')
  assert.equal(textBefore(file, '++ new note\nend\n', true), '-- old note\nend\n')
})

test('what cannot be taken back is named, not passed over', () => {
  const mode = 'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n'
  const binary = `diff --git a/p.png b/p.png\nindex ${id(1)}..${id(2)}\nBinary files a/p.png and b/p.png differ\n`
  const link = `diff --git a/l b/l\nnew file mode 120000\nindex ${id(0)}..${id(2)}\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+to\n`
  const short = head('a.txt') + '@@ -1,2 +1,2 @@\n-a0\n'
  for (const diff of [mode, binary, link, short, 'something else']) assert.deepEqual([patchedFiles(diff).files.length, patchedFiles(diff).unknown.length], [0, 1], diff)
  const twice = head('a.txt') + '@@ -1 +1 @@\n-a\n+b\n'
  assert.deepEqual(patchedFiles(twice + twice).unknown.length, 1)
})
