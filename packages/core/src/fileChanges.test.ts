import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedFiles, claudeEdits, lineDiff, patchEdits } from './index.ts'

test('a line diff keeps what is common and marks what went out and in', () => {
  assert.deepEqual(lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n'), [
    { kind: 'ctx', text: 'a' },
    { kind: 'del', text: 'b' },
    { kind: 'add', text: 'B' },
    { kind: 'ctx', text: 'c' },
    { kind: 'add', text: 'd' },
  ])
  assert.deepEqual(lineDiff('', 'new'), [{ kind: 'add', text: 'new' }])
})

test('Claude Code edits say which file and how many lines went in and out', () => {
  const [e] = claudeEdits('Edit', { file_path: 'C:\\app\\main.ts', old_string: 'const a = 1\nconst b = 2', new_string: 'const a = 1\nconst b = 3\nconst c = 4' })
  assert.equal(e?.path, 'C:\\app\\main.ts')
  assert.equal(e?.added, 2)
  assert.equal(e?.removed, 1)
  const [w] = claudeEdits('Write', { file_path: '/tmp/new.md', content: '# New\n\nText\n' })
  assert.deepEqual([w?.added, w?.removed, w?.whole], [3, 0, true])
  const [m] = claudeEdits('MultiEdit', { file_path: '/x.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd\ne' }] })
  assert.deepEqual([m?.added, m?.removed], [3, 2])
  assert.deepEqual(claudeEdits('Read', { file_path: '/x.ts' }), [])
})

test('a Codex patch gives one edit per file', () => {
  const patch = '*** Begin Patch\n*** Update File: docs/roadmap.md\n@@\n context\n-old line\n+new line\n+another\n*** Add File: notes.txt\n+hello\n*** End Patch'
  const edits = patchEdits(patch)
  assert.deepEqual(edits.map((e) => [e.path, e.added, e.removed]), [['docs/roadmap.md', 2, 1], ['notes.txt', 1, 0]])
  assert.equal(edits[1]?.whole, true)
})

test('edits are gathered by file, in the order the files were first changed', () => {
  const files = changedFiles([...claudeEdits('Edit', { file_path: '/a.ts', old_string: 'x', new_string: 'y' }), ...claudeEdits('Write', { file_path: '/b.ts', content: '1\n2' }), ...claudeEdits('Edit', { file_path: '/a.ts', old_string: 'p', new_string: 'q\nr' })])
  assert.deepEqual(files.map((f) => [f.path, f.added, f.removed, f.edits.length]), [['/a.ts', 3, 2, 2], ['/b.ts', 2, 0, 1]])
})
