import { test } from 'node:test'
import assert from 'node:assert/strict'
import { foldFinishedTurns, groupToolRuns, summarizeToolRun, toolsIn, type ChatItem, type ChatTool } from './index.ts'

const tool = (id: string, name: string, extra: Partial<ChatTool> = {}): ChatTool => ({ kind: 'tool', id, name, summary: '', result: 'ok', ...extra })

test('calls between two replies become one run; a lone call stays on its own', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', text: 'Fix it', images: [] },
    tool('t1', 'Read'),
    tool('t2', 'Grep'),
    tool('t3', 'Edit'),
    { kind: 'text', id: 'a1', text: 'Found it.' },
    tool('t4', 'Bash'),
    { kind: 'text', id: 'a2', text: 'Done.' },
  ]
  const blocks = groupToolRuns(items)
  assert.deepEqual(blocks.map((b) => b.kind), ['user', 'tool-run', 'text', 'tool', 'text'])
  const run = blocks[1]
  assert.ok(run && run.kind === 'tool-run')
  assert.equal(run.id, 't1')
  assert.deepEqual(run.tools.map((t) => t.id), ['t1', 't2', 't3'])
})

test('a run says what it did by kind, how many calls failed, and which call is still going', () => {
  const s = summarizeToolRun([
    tool('1', 'Bash'),
    tool('2', 'Read'),
    tool('3', 'Read', { isError: true }),
    tool('4', 'Edit'),
    tool('5', 'mcp__slack__post'),
    tool('6', 'Bash', { result: undefined, summary: 'npm test' }),
  ])
  assert.deepEqual(s.kinds, [
    { kind: 'read', count: 2 },
    { kind: 'edit', count: 1 },
    { kind: 'run', count: 2 },
    { kind: 'other', count: 1 },
  ])
  assert.equal(s.failed, 1)
  assert.equal(s.running?.id, '6')
  assert.equal(summarizeToolRun([tool('1', 'Read')]).running, null)
})

test('a finished turn folds to its answer; the turn still going stays open', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'Go', images: [] })
  const text = (id: string): ChatItem => ({ kind: 'text', id, text: id })
  const blocks = groupToolRuns([
    user('u1'),
    text('note1'),
    tool('t1', 'Read'),
    tool('t2', 'Edit'),
    text('answer1'),
    user('u2'),
    text('just-an-answer'),
    user('u3'),
    tool('t3', 'Bash'),
    text('answer3'),
  ])
  const shown = foldFinishedTurns(blocks, true)
  assert.deepEqual(
    shown.map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.map((x) => x.id).join(',')})` : b.id)),
    // u3's turn is still going, so it stays open; u2's turn has nothing before its answer.
    ['u1', 'steps(note1,t1)', 'answer1', 'u2', 'just-an-answer', 'u3', 't3', 'answer3'],
  )
  const done = foldFinishedTurns(blocks, false)
  assert.equal(done.filter((b) => b.kind === 'turn-steps').length, 2)
  const steps = shown[1]
  assert.ok(steps && steps.kind === 'turn-steps')
  assert.deepEqual(toolsIn(steps.blocks).map((t) => t.id), ['t1', 't2'])
  // The last turn kept open once it has ended (it may be being read): open, its changes listed.
  const kept = foldFinishedTurns(blocks, false, true)
  assert.deepEqual(
    kept.map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.map((x) => x.id).join(',')})` : b.id)),
    ['u1', 'steps(note1,t1)', 'answer1', 'u2', 'just-an-answer', 'u3', 't3', 'answer3'],
  )
  // A turn that ends on a tool call (no answer yet) is not folded.
  assert.equal(foldFinishedTurns(groupToolRuns([user('u'), text('n'), tool('t', 'Bash')]), false).some((b) => b.kind === 'turn-steps'), false)
})

test('a notification the agent answers starts a turn, so the answer before it is not folded away', () => {
  const blocks = groupToolRuns([
    { kind: 'user', id: 'q', text: 'What is X?', images: [] },
    tool('t1', 'Read'),
    { kind: 'text', id: 'A', text: 'X is ...' },
    { kind: 'notice', id: 'n', text: 'A scheduled task ran', startsTurn: true },
    tool('t2', 'Bash'),
    { kind: 'text', id: 'B', text: 'Report.' },
  ])
  const shown = foldFinishedTurns(blocks, false)
  assert.deepEqual(
    shown.map((b) => (b.kind === 'turn-steps' ? `steps(${toolsIn(b.blocks).map((x) => x.id).join(',')})` : b.id)),
    ['q', 'steps(t1)', 'A', 'n', 'steps(t2)', 'B'],
  )
  // A notice that starts no turn (an interruption) stays inside its turn.
  const interrupted = foldFinishedTurns(groupToolRuns([{ kind: 'user', id: 'q', text: 'Go', images: [] }, tool('t1', 'Read'), { kind: 'notice', id: 'i', text: 'Interrupted' }, { kind: 'text', id: 'A', text: 'Stopped.' }]), false)
  assert.deepEqual(interrupted.map((b) => b.kind), ['user', 'turn-steps', 'text'])
})

test('a finished turn that changed files says which after its answer; failed edits changed nothing', () => {
  const edited = (id: string, path: string, failed = false): ChatTool => tool(id, 'Edit', { edits: [{ path, added: 2, removed: 1, lines: [] }], ...(failed ? { isError: true } : {}) })
  const blocks = groupToolRuns([
    { kind: 'user', id: 'u1', text: 'Fix', images: [] },
    edited('e1', '/a.ts'),
    edited('e2', '/b.ts', true),
    edited('e3', '/a.ts'),
    { kind: 'text', id: 'ans', text: 'Fixed.' },
  ])
  const shown = foldFinishedTurns(blocks, false)
  const changes = shown[shown.length - 1]
  assert.ok(changes && changes.kind === 'turn-changes')
  assert.deepEqual(changes.files.map((f) => [f.path, f.added, f.removed]), [['/a.ts', 4, 2]])
  // The turn still going shows none yet.
  assert.equal(foldFinishedTurns(blocks, true).some((b) => b.kind === 'turn-changes'), false)
})
