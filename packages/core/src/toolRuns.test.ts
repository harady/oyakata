import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupToolRuns, summarizeToolRun, type ChatItem, type ChatTool } from './index.ts'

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
