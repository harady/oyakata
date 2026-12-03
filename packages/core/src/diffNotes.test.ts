import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDiffNote,
  canSendDiffNote,
  setDiffNoteResolved,
  applyStatePatch,
  createInitialState,
  diffNotesMessage,
  diffNotesOf,
  diffNoteTargets,
  diffState,
  DIFF_NOTES_MAX,
  editDiffNote,
  markDiffNotesSent,
  parseState,
  removeDiffNotes,
  savedState,
  type AppState,
} from './index.ts'

const note = (line: number, body: string) => ({ folder: '/work/app', group: 'uncommitted' as const, file: 'src/a.ts', line, text: `line ${line}`, body })

test('a note is left on a line of a folder’s changes, edited, sent, and taken away', () => {
  let s = addDiffNote(createInitialState(), note(2, '  Use a constant  '), 'n1', 10)
  s = addDiffNote(s, note(5, 'Rename it'), 'n2', 11)
  assert.deepEqual(diffNotesOf(s, '/work/app').map((n) => [n.id, n.line, n.body]), [['n1', 2, 'Use a constant'], ['n2', 5, 'Rename it']])
  // The same folder, written another way; another folder has none.
  assert.equal(diffNotesOf(s, '/work/app/').length, 2)
  assert.equal(diffNotesOf(s, '/work/other').length, 0)
  // Blank, or on no line: not left.
  assert.equal(addDiffNote(s, note(3, '   ')), s)
  assert.equal(addDiffNote(s, note(0, 'x')), s)
  s = markDiffNotesSent(s, ['n1', 'n2'], 20)
  assert.deepEqual(s.diffNotes?.map((n) => n.sentAt), [20, 20])
  // Edited, it is to be sent again.
  s = editDiffNote(s, 'n1', 'Use a named constant')
  assert.deepEqual(s.diffNotes?.map((n) => [n.body, n.sentAt]), [['Use a named constant', undefined], ['Rename it', 20]])
  // Edited to nothing, it goes.
  assert.deepEqual(editDiffNote(s, 'n2', ' ').diffNotes?.map((n) => n.id), ['n1'])
  // The last one taken away leaves no list behind.
  assert.equal('diffNotes' in removeDiffNotes(s, ['n1', 'n2']), false)
})

test('notes go as one message: each with its file and line, quotes and line breaks escaped', () => {
  const message = diffNotesMessage([
    { file: 'src/b.ts', line: 1, body: 'Last' },
    { file: 'src/a.ts', line: 9, body: 'Say "done"\nthen stop' },
    { file: 'src/a.ts', line: 2, body: 'First' },
  ])
  assert.equal(
    message,
    'File: src/a.ts\nLine: 2\nUser comment: "First"\n\nFile: src/a.ts\nLine: 9\nUser comment: "Say \\"done\\"\\nthen stop"\n\nFile: src/b.ts\nLine: 1\nUser comment: "Last"',
  )
})

test('notes go to the agents working in the folder: the one shown first, then the latest to work', () => {
  const base = createInitialState()
  const s: AppState = {
    ...base,
    sessions: [
      { id: 'a', vendor: 'codex', cwd: '/work/app', title: 'A', createdAt: 1, lastActiveAt: 5 },
      { id: 'b', vendor: 'claude', cwd: '/work/app/src', title: 'B', createdAt: 1, lastActiveAt: 9 },
      { id: 'c', vendor: 'claude', cwd: '/work/app', title: 'C', createdAt: 1, lastActiveAt: 1 },
      { id: 'shell', vendor: 'shell', cwd: '/work/app', title: 'Shell', createdAt: 1 },
      { id: 'away', vendor: 'claude', cwd: '/work/app', title: 'Away', createdAt: 1, archived: true },
      { id: 'other', vendor: 'claude', cwd: '/work/other', title: 'Other', createdAt: 1 },
    ],
  }
  assert.deepEqual(diffNoteTargets(s, '/work/app', 'c').map((x) => x.id), ['c', 'b', 'a'])
})

test('resolving a note keeps it across saves, and old notes are still open', () => {
  const legacy = addDiffNote(createInitialState(), note(2, 'Check the read path'), 'old', 10)
  const oldState = parseState(JSON.parse(JSON.stringify(savedState(legacy))))!
  assert.equal(oldState.diffNotes?.[0]?.resolved, undefined)
  assert.equal(oldState.diffNotes?.filter(canSendDiffNote).length, 1)
  const resolved = setDiffNoteResolved(oldState, 'old', true)
  const restored = parseState(JSON.parse(JSON.stringify(savedState(resolved))))!
  assert.equal(restored.diffNotes?.[0]?.body, 'Check the read path')
  assert.equal(restored.diffNotes?.[0]?.resolved, true)
  assert.deepEqual(restored.diffNotes?.filter(canSendDiffNote), [])
  assert.deepEqual(setDiffNoteResolved(restored, 'old', false), oldState)
})

test('notes are kept with the state, read back cleaned, and go between windows one by one', () => {
  let s = addDiffNote(createInitialState(), note(2, 'Keep me'), 'n1', 10)
  s = markDiffNotesSent(s, ['n1'], 12)
  const back = parseState(JSON.parse(JSON.stringify(savedState(s))))!
  assert.deepEqual(back.diffNotes, s.diffNotes)
  // What cannot be read is left out.
  const raw = JSON.parse(JSON.stringify(savedState(s)))
  raw.diffNotes.push({ id: 'bad', folder: '/w', file: 'x', line: -1, body: 'x' }, 'nope', { id: 'n3', folder: '/w', file: 'x', line: 1, body: '  ' })
  assert.deepEqual(parseState(raw)!.diffNotes?.map((n) => n.id), ['n1'])
  // A note added in one window reaches another as that note alone.
  const next = addDiffNote(s, note(3, 'Another'), 'n2', 13)
  const patch = diffState(s, next)!
  assert.deepEqual(patch.diffNotes?.add?.map((n) => (n as { id: string }).id), ['n2'])
  assert.deepEqual((applyStatePatch(s, patch) as AppState).diffNotes, next.diffNotes)
})

test('kept at most a few hundred: the oldest sent notes go first', () => {
  let s = createInitialState()
  for (let i = 0; i < DIFF_NOTES_MAX; i++) s = addDiffNote(s, note(i + 1, `n${i}`), `n${i}`, i)
  s = markDiffNotesSent(s, ['n3'])
  s = addDiffNote(s, note(1, 'one more'), 'extra')
  assert.equal(s.diffNotes?.length, DIFF_NOTES_MAX)
  assert.equal(s.diffNotes?.some((n) => n.id === 'n3'), false)
  assert.equal(s.diffNotes?.at(-1)?.id, 'extra')
})
