import { test } from 'node:test'
import assert from 'node:assert/strict'
import { childrenAfter, describeChild, parseClaudeHookPayload, subagentDescription, subagentMetaPath } from './index.ts'

test('Claude Code’s subagent hooks name the subagent, its kind and where the conversation is', () => {
  // As Claude Code 2.1 posts them.
  const start = parseClaudeHookPayload(null, {
    hook_event_name: 'SubagentStart',
    agent_id: 'ab9c28b66a7d16b3f',
    agent_type: 'general-purpose',
    session_id: 's1',
    transcript_path: 'C:\\u\\.claude\\projects\\p\\s1.jsonl',
  })
  assert.deepEqual(start, { name: 'SubagentStart', agentId: 'ab9c28b66a7d16b3f', agentType: 'general-purpose', transcriptPath: 'C:\\u\\.claude\\projects\\p\\s1.jsonl', vendorSessionId: 's1' })
  // An ID that could reach outside the folder is not taken.
  assert.equal(parseClaudeHookPayload(null, { hook_event_name: 'SubagentStart', agent_id: '../x' })?.agentId, undefined)
})

test('a subagent is listed from its start to its stop, and nothing outlives the conversation', () => {
  let list = childrenAfter([], { name: 'SubagentStart', agentId: 'a1', agentType: 'Explore' })
  list = childrenAfter(list, { name: 'SubagentStart', agentId: 'a2', agentType: 'general-purpose' })
  assert.deepEqual(list.map((c) => c.id), ['a1', 'a2'])
  assert.equal(childrenAfter(list, { name: 'SubagentStart', agentId: 'a1' }), list, 'the same start twice changes nothing')
  assert.equal(childrenAfter(list, { name: 'PreToolUse' }), list)
  list = describeChild(list, 'a1', 'Find the config files')
  assert.equal(list[0]?.description, 'Find the config files')
  list = childrenAfter(list, { name: 'SubagentStop', agentId: 'a1' })
  assert.deepEqual(list.map((c) => c.id), ['a2'])
  assert.equal(describeChild(list, 'a1', 'late'), list, 'a description read after the stop is dropped')
  assert.deepEqual(childrenAfter(list, { name: 'SessionEnd', reason: 'exit' }), [])
})

test('a subagent’s record is beside the conversation, and gives what it was asked to do', () => {
  assert.equal(subagentMetaPath('/h/.claude/projects/p/s1.jsonl', 'a1'), '/h/.claude/projects/p/s1/subagents/agent-a1.meta.json')
  assert.equal(subagentMetaPath('/h/p/s1.txt', 'a1'), null)
  assert.equal(subagentMetaPath('/h/p/s1.jsonl', '../a'), null)
  assert.equal(subagentDescription('{"agentType":"general-purpose","description":"Add  two\\nnumbers","finished":false}'), 'Add two numbers')
  assert.equal(subagentDescription('not json'), '')
  assert.equal(subagentDescription('{"description":3}'), '')
})
