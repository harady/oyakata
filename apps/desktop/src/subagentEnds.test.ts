import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { endedTaskIds, SubagentEnds } from './shared/subagentEnds.ts'

const note = (id: string, status: string): string =>
  JSON.stringify({ type: 'queue-operation', content: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<status>${status}</status>\n</task-notification>` })

test('a subagent that was stopped, failed or finished is named as ended', () => {
  assert.deepEqual(endedTaskIds(note('a1', 'killed')), ['a1'])
  assert.deepEqual(endedTaskIds(note('a2', 'failed')), ['a2'])
  assert.deepEqual(endedTaskIds(note('a3', 'completed')), ['a3'])
  assert.deepEqual(endedTaskIds(note('a4', 'running')), [])
  assert.deepEqual(endedTaskIds('{"type":"user"}'), [])
})

test('only what is added to the record after reading began is asked about', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ends-')), 'c.jsonl')
  writeFileSync(file, note('old', 'killed') + '\n')
  const ends = new SubagentEnds(file)
  assert.deepEqual(ends.take(), [])
  appendFileSync(file, note('a1', 'killed') + '\n' + note('a2', 'completed').slice(0, 20))
  assert.deepEqual(ends.take(), ['a1'])
  appendFileSync(file, note('a2', 'completed').slice(20) + '\n')
  assert.deepEqual(ends.take(), ['a2'])
  assert.deepEqual(ends.take(), [])
})
