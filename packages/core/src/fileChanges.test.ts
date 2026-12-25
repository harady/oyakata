import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedFiles, claudeEdits, lineDiff, parseClaudeTranscriptLine, patchEdits, recordedCell, recordedPatch, reduceChat, type ChatTool } from './index.ts'

// As Claude Code 2.1.332 records an Edit's result (two parts of one file).
const STRUCTURED = [
  { oldStart: 6, oldLines: 3, newStart: 6, newLines: 3, lines: [' keep', '-old', '+new'] },
  { oldStart: 40, oldLines: 1, newStart: 40, newLines: 2, lines: [' tail\r', '+added\r', '\\ No newline at end of file'] },
]

test("Claude Code's record of an edit gives each line its numbers in the file", () => {
  assert.deepEqual(recordedPatch(STRUCTURED), {
    lines: [
      { kind: 'ctx', text: 'keep', oldNo: 6, newNo: 6 },
      { kind: 'del', text: 'old', oldNo: 7 },
      { kind: 'add', text: 'new', newNo: 7 },
      { kind: 'gap', text: '' },
      // A file with Windows line ends: the \r is not part of the text.
      { kind: 'ctx', text: 'tail', oldNo: 40, newNo: 40 },
      { kind: 'add', text: 'added', newNo: 41 },
    ],
    added: 2,
    removed: 1,
  })
  assert.equal(recordedPatch([]), null)
  assert.equal(recordedPatch(undefined), null)
  assert.equal(recordedPatch([{ lines: [' x'] }]), null)
  // A very large change: its lines are cut short, its counts are of all of it.
  const big = recordedPatch([{ oldStart: 1, newStart: 1, lines: Array.from({ length: 1000 }, (_, i) => `+line ${i}`) }])!
  assert.equal(big.lines.length, 300)
  assert.equal(big.added, 1000)
})

const toolCall = (name: string, input: Record<string, unknown>) =>
  JSON.stringify({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name, input }] } })
const toolResult = (structuredPatch: unknown) =>
  JSON.stringify({ type: 'user', uuid: 'u1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'updated' }] }, toolUseResult: { structuredPatch } })
const editAfter = (call: string, result: string) => (reduceChat(reduceChat([], parseClaudeTranscriptLine(call)), parseClaudeTranscriptLine(result))[0] as ChatTool).edits![0]!

test("an edit's result fills in its line numbers in the chat", () => {
  const edit = editAfter(toolCall('Edit', { file_path: '/w/a.ts', old_string: 'keep\nold', new_string: 'keep\nnew' }), toolResult(STRUCTURED.slice(0, 1)))
  assert.deepEqual(edit.lines.map((l) => [l.kind, l.oldNo, l.newNo]), [['ctx', 6, 6], ['del', 7, undefined], ['add', undefined, 7]])
  assert.equal(edit.added, 1)
  assert.equal(edit.removed, 1)
})

test('a file written over is counted from what the record says changed', () => {
  // From the input alone, writing a file reads as all lines added.
  const call = toolCall('Write', { file_path: '/w/a.ts', content: 'a\nB\nc\n' })
  assert.equal(editAfter(call, toolResult(undefined)).removed, 0)
  const edit = editAfter(call, toolResult([{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [' a', '-b', '+B', ' c'] }]))
  assert.deepEqual([edit.added, edit.removed], [1, 1])
})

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

test('a notebook edit counts, with the cell it replaced once that is recorded', () => {
  const input = { notebook_path: '/w/n.ipynb', cell_id: 'c1', new_source: 'x = 2\ny = 3' }
  const [e] = claudeEdits('NotebookEdit', input)
  assert.deepEqual([e?.path, e?.added, e?.removed], ['/w/n.ipynb', 2, 0])
  const [gone] = claudeEdits('NotebookEdit', { ...input, new_source: '', edit_mode: 'delete' })
  assert.deepEqual([gone?.path, gone?.added, gone?.removed], ['/w/n.ipynb', 0, 0])
  const record = { ...input, old_source: 'x = 1', edit_mode: 'replace', error: '' }
  const counts = (r: object) => { const cell = recordedCell(r); return cell && [cell.added, cell.removed] }
  assert.deepEqual(counts(record), [2, 1])
  assert.deepEqual(counts({ ...record, edit_mode: 'delete' }), [0, 1])
  assert.deepEqual(counts({ ...record, edit_mode: 'insert' }), [2, 0])
  assert.equal(counts({ ...record, error: 'no such cell' }), null)
  assert.equal(counts({ filePath: '/w/a.txt' }), null)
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
