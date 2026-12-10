import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  claudeGoal,
  cleanCodexGoalChange,
  codexGoal,
  codexGoalCommand,
  goalTime,
  parseClaudeTranscriptLine,
  parseCodexServerLine,
  reduceChat,
} from './index.ts'

// The lines as Claude Code 2.1.341 wrote them for /goal, cut to what is read.
const GOAL = 'count.txt holds 3'
const status = (uuid: string, attachment: object) => JSON.stringify({ type: 'attachment', uuid, isSidechain: false, attachment: { type: 'goal_status', condition: GOAL, ...attachment } })
const set = (uuid: string) => status(uuid, { met: false, sentinel: true })
const notMet = (uuid: string, reason: string) => status(uuid, { met: false, reason })
const met = (uuid: string) => status(uuid, { met: true, reason: 'The file holds 3.' })
const cleared = (uuid: string) => status(uuid, { met: true, sentinel: true })
const said = (uuid: string, text: string) => JSON.stringify({ type: 'assistant', uuid, message: { content: [{ type: 'text', text }] } })
const read = (...lines: string[]) => reduceChat([], lines.flatMap((l) => parseClaudeTranscriptLine(l)))

test("Claude Code's goal shows each step of it in the conversation, as it shows them", () => {
  const items = read(set('g1'), said('a1', 'Wrote 1.'), notMet('g2', 'It holds 1.'), met('g3'))
  assert.deepEqual(items.filter((i) => i.kind === 'notice'), [
    { kind: 'notice', id: 'g1:goal', text: 'Goal set', goal: { objective: GOAL, state: 'set' } },
    { kind: 'notice', id: 'g2:goal', text: 'Goal not met yet', goal: { objective: GOAL, state: 'not-met', reason: 'It holds 1.' } },
    { kind: 'notice', id: 'g3:goal', text: 'Goal met', goal: { objective: GOAL, state: 'met', reason: 'The file holds 3.' } },
  ])
  assert.deepEqual(read(set('g1'), cleared('g2')).map((i) => i.kind === 'notice' && i.text), ['Goal set', 'Goal cleared'])
  // Not one of Claude Code's goal lines.
  assert.deepEqual(read(JSON.stringify({ type: 'attachment', uuid: 'x', attachment: { type: 'goal_status', condition: '' , met: false } })), [])
})

test("Claude Code's goal is there from when it is set until it is met or cleared", () => {
  assert.equal(claudeGoal(read(said('a0', 'Hello.'))), null)
  assert.deepEqual(claudeGoal(read(set('g1'))), { objective: GOAL, status: 'active' })
  assert.deepEqual(claudeGoal(read(set('g1'), notMet('g2', 'It holds 1.'), notMet('g3', 'It holds 2.'))), {
    objective: GOAL, status: 'active', checks: 2, lastCheck: 'It holds 2.',
  })
  assert.equal(claudeGoal(read(set('g1'), notMet('g2', 'It holds 1.'), met('g3'))), null)
  assert.equal(claudeGoal(read(set('g1'), cleared('g2'))), null)
  // Cleared, then set anew: the new one, with none of the old one's checks.
  assert.deepEqual(claudeGoal(read(set('g1'), notMet('g2', 'Old.'), cleared('g3'), set('g4'))), { objective: GOAL, status: 'active' })
  // Shown from after where it was set (a long conversation read from its end): a check names it.
  assert.deepEqual(claudeGoal(read(notMet('g2', 'It holds 1.'))), { objective: GOAL, status: 'active', checks: 1, lastCheck: 'It holds 1.' })
  // /clear starts the conversation anew, without the goal.
  const clear = JSON.stringify({ type: 'user', uuid: 'c1', message: { content: '<command-name>/clear</command-name>' } })
  assert.equal(claudeGoal(read(set('g1'), clear)), null)
})

test("Codex's goal is read from what its app-server says", () => {
  const goal = { threadId: 't', objective: ' Ship it ', status: 'usageLimited', tokenBudget: null, tokensUsed: 10, timeUsedSeconds: 754.4, createdAt: 1, updatedAt: 2 }
  assert.deepEqual(codexGoal(goal), { objective: 'Ship it', status: 'limited', seconds: 754 })
  assert.deepEqual(codexGoal({ ...goal, status: 'budgetLimited', timeUsedSeconds: 0 }), { objective: 'Ship it', status: 'limited' })
  assert.deepEqual(codexGoal({ ...goal, status: 'complete' })?.status, 'complete')
  assert.equal(codexGoal({ ...goal, status: 'someday' }), null)
  assert.equal(codexGoal({ ...goal, objective: '' }), null)
  assert.equal(codexGoal(null), null)

  assert.deepEqual(parseCodexServerLine(JSON.stringify({ method: 'thread/goal/updated', params: { threadId: 't', turnId: null, goal } })), [{ kind: 'goal', threadId: 't', goal }])
  assert.deepEqual(parseCodexServerLine(JSON.stringify({ method: 'thread/goal/cleared', params: { threadId: 't' } })), [{ kind: 'goal', threadId: 't', goal: null }])
  assert.deepEqual(parseCodexServerLine(JSON.stringify({ method: 'thread/goal/updated', params: { threadId: 't' } })), [])
})

test('/goal typed in a Codex chat asks what Codex\'s own command does', () => {
  assert.deepEqual(codexGoalCommand('/goal Make the tests pass', 0), { kind: 'set', objective: 'Make the tests pass' })
  assert.deepEqual(codexGoalCommand('  /goal clear ', 0), { kind: 'clear' })
  assert.deepEqual(codexGoalCommand('/goal pause', 0), { kind: 'pause' })
  assert.deepEqual(codexGoalCommand('/goal resume', 0), { kind: 'resume' })
  assert.deepEqual(codexGoalCommand('/goal', 0), { kind: 'open' })
  assert.deepEqual(codexGoalCommand('/goal edit', 0), { kind: 'open' })
  assert.deepEqual(codexGoalCommand('/goal first line\nsecond line', 0), { kind: 'set', objective: 'first line\nsecond line' })
  assert.equal(codexGoalCommand('/goals', 0), null)
  assert.equal(codexGoalCommand('What is /goal?', 0), null)
  // With a file it is a message.
  assert.equal(codexGoalCommand('/goal Read this', 1), null)
})

test('a change asked from the page is checked before it goes to Codex', () => {
  assert.deepEqual(cleanCodexGoalChange({ kind: 'pause' }), { kind: 'pause' })
  assert.deepEqual(cleanCodexGoalChange({ kind: 'edit', objective: ' New words ' }), { kind: 'edit', objective: 'New words' })
  assert.equal(cleanCodexGoalChange({ kind: 'set', objective: '  ' }), null)
  assert.equal(cleanCodexGoalChange({ kind: 'delete' }), null)
  assert.equal(cleanCodexGoalChange('clear'), null)
  // No longer than either agent takes.
  const long = cleanCodexGoalChange({ kind: 'set', objective: 'x'.repeat(5000) })
  assert.equal(long?.kind === 'set' ? long.objective.length : 0, 4000)
})

test('the time worked toward a goal reads short', () => {
  assert.equal(goalTime(1), '1s')
  assert.equal(goalTime(59), '59s')
  assert.equal(goalTime(60), '1m')
  assert.equal(goalTime(754), '12m')
  assert.equal(goalTime(3600), '1h')
  assert.equal(goalTime(5400), '1h 30m')
})
