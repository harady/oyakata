import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autoModeBlockOf, reduceChat, shedToolDetail, summarizeToolRun, type ChatTool } from './index.ts'

const toAgent = "If you have other tasks that don't depend on this action, continue working on those. IMPORTANT: If another way does not do what was denied, take it."
const denied = (reason: string) => `Permission for this action was denied by the Claude Code auto mode classifier. Reason: ${reason}. ${toAgent}`

test('a call auto mode blocked says so, with its reason and none of the words for the agent', () => {
  assert.deepEqual(autoModeBlockOf(denied('Pushes to main. The user asked for a branch')), { kind: 'blocked', reason: 'Pushes to main. The user asked for a branch' })
  assert.deepEqual(autoModeBlockOf('Permission for this action was denied by the Claude Code auto mode classifier. Reason: Deletes the backups.'), { kind: 'blocked', reason: 'Deletes the backups' })
})

test('words that give no reason are not shown as one', () => {
  assert.deepEqual(autoModeBlockOf(denied('Blocked by classifier')), { kind: 'blocked' })
  assert.deepEqual(autoModeBlockOf(denied('The server-side auto mode classifier judged this action dangerous (it gave no explanation)')), { kind: 'blocked' })
})

test('a call not run because the check gave no answer is told apart from a blocked one', () => {
  assert.deepEqual(autoModeBlockOf('claude-sonnet-5-5 is temporarily unavailable (rate-limited), so auto mode cannot determine the safety of Bash right now. Wait a moment and then try this action again.'), { kind: 'unchecked' })
  assert.deepEqual(autoModeBlockOf('Auto mode could not evaluate this action and is blocking it for safety — run with --debug for details'), { kind: 'unchecked' })
})

test('other errors are not auto mode’s', () => {
  for (const error of ['exit 1', 'Permission to use Bash with command rm x has been denied.', `grep found: ${denied('x')}`, "The user doesn't want to proceed with this tool use.", '']) {
    assert.equal(autoModeBlockOf(error), null, error)
  }
})

test('the mark stays on an old call whose long result is left out, and it is not counted as failed', () => {
  const text = denied('Deletes the backups')
  const [tool] = reduceChat([], [
    { kind: 'tool', id: 't1', name: 'Bash', summary: 'rm -r backups' },
    { kind: 'tool-result', toolId: 't1', text, isError: true },
  ]) as [ChatTool]
  assert.deepEqual(tool.autoMode, { kind: 'blocked', reason: 'Deletes the backups' })
  const old = shedToolDetail(tool)
  assert.equal(old.result, '')
  assert.deepEqual(old.autoMode, tool.autoMode)
  const run = summarizeToolRun([old, { ...tool, id: 't2', autoMode: undefined }])
  assert.deepEqual([run.blocked, run.failed], [1, 1])
  const [printed] = reduceChat([], [
    { kind: 'tool', id: 't1', name: 'Bash', summary: 'cat notes' },
    { kind: 'tool-result', toolId: 't1', text, isError: false },
  ]) as [ChatTool]
  assert.equal(printed.autoMode, undefined, 'a command that only prints these words ran')
})
