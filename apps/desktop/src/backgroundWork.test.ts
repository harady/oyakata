import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TranscriptWork } from './shared/backgroundWork.ts'
import type { AgentEvent } from './shared/api'

const started = (use: string): string =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: use, name: 'Bash', input: { command: 'sleep 99', run_in_background: true } }] } })
const answered = (use: string, task: string): string =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: use, content: `Command running in background with ID: ${task}. Output is being written to: x` }] } })
const refused = (use: string, what: string, is_error = true): string =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: use, content: what, is_error }] } })
const stopping = (name: string, input: Record<string, string>): string =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_stop', name, input }] } })
const ended = (use: string, task: string): string =>
  JSON.stringify({ type: 'queue-operation', content: `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${use}</tool-use-id>\n<status>completed</status>\n</task-notification>` })

function work(): { work: TranscriptWork; add: (...lines: string[]) => void } {
  const path = join(mkdtempSync(join(tmpdir(), 'bg-')), 'c.jsonl')
  writeFileSync(path, '')
  const w = new TranscriptWork()
  w.noted({ transcriptPath: path } as AgentEvent)
  return { work: w, add: (...lines) => appendFileSync(path, lines.join('\n') + '\n') }
}

test('work that is told to have ended is not pending', () => {
  const { work: w, add } = work()
  add(started('toolu_1'), answered('toolu_1', 'b1'))
  assert.equal(w.pending(), true)
  add(ended('toolu_1', 'b1'))
  assert.equal(w.pending(), false)
})

test('work the agent stopped (TaskStop) is not pending, though it is never told', () => {
  const { work: w, add } = work()
  add(started('toolu_1'), answered('toolu_1', 'b1'), started('toolu_2'), answered('toolu_2', 'b2'))
  assert.equal(w.pending(), true)
  add(stopping('TaskStop', { task_id: 'b1' }), refused('toolu_stop', 'stopped', false))
  assert.equal(w.pending(), true)
  add(stopping('KillShell', { shell_id: 'b2' }), refused('toolu_stop', 'killed', false))
  assert.equal(w.pending(), false)
})

test('stopping another task, or one not known, leaves the work pending', () => {
  const { work: w, add } = work()
  add(started('toolu_1'), answered('toolu_1', 'b1'), stopping('TaskStop', { task_id: 'other' }), refused('toolu_stop', 'x', false), stopping('Bash', { task_id: 'b1' }), refused('toolu_stop', 'x', false))
  assert.equal(w.pending(), true)
})

test('a background command that was refused is not running', () => {
  const { work: w, add } = work()
  add(started('toolu_1'), refused('toolu_1', 'Permission denied'))
  assert.equal(w.pending(), false)
})

test('a stop that was refused stops nothing, and one that was taken does', () => {
  const { work: w, add } = work()
  add(started('toolu_1'), answered('toolu_1', 'b1'), stopping('TaskStop', { task_id: 'b1' }), refused('toolu_stop', 'No such task'))
  assert.equal(w.pending(), true)
  add(stopping('TaskStop', { task_id: 'b1' }), refused('toolu_stop', 'stopped', false))
  assert.equal(w.pending(), false)
})

const stop = (...background: { id: string; watch?: true }[]): AgentEvent => ({ name: 'Stop', background }) as AgentEvent
const saw = (task: string): string =>
  JSON.stringify({ type: 'queue-operation', content: `<task-notification>\n<task-id>${task}</task-id>\n<summary>Monitor event: "CI"</summary>\n<event>red</event>\n</task-notification>` })

test('work the record does not mark is pending as the turn\'s end lists it, until it is told to have ended', () => {
  const { work: w, add } = work()
  w.noted(stop({ id: 'a1' }, { id: 'a2' }))
  assert.equal(w.pending(), true)
  add(saw('a1'), ended('toolu_1', 'a1'))
  assert.equal(w.pending(), true)
  add(stopping('TaskStop', { task_id: 'a2' }), refused('toolu_stop', 'stopped', false))
  assert.equal(w.pending(), false)
})

test('what only watches is not pending, and the next list takes the place of the last', () => {
  const { work: w } = work()
  w.noted(stop({ id: 'm1', watch: true }))
  assert.deepEqual([w.pending(), w.watching()], [false, true])
  w.noted(stop({ id: 'a1' }))
  assert.deepEqual([w.pending(), w.watching()], [true, false])
  w.noted(stop())
  assert.deepEqual([w.pending(), w.watching()], [false, false])
})
