import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ClaudeInput } from './main/claudeInput.ts'
import { streamEnded, streamInputUnderWay, streamSend, streamStarted } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

test('a message written to Claude is under way before its turn begins, until the turn ends', () => {
  const terminal = { pid: 1, write: () => {}, statusHook: () => {} } as unknown as Terminal
  const feed = streamStarted('s', terminal, () => {}, () => {})
  assert.equal(streamInputUnderWay('s'), false)
  assert.equal(streamSend('s', 'hello', []), true)
  assert.equal(streamInputUnderWay('s'), true, 'written, and no turn begun')
  feed('{"type":"system","subtype":"init","session_id":"c"}\n')
  assert.equal(streamInputUnderWay('s'), true, 'the turn has begun')
  feed('{"type":"result","subtype":"success","is_error":false}\n')
  assert.equal(streamInputUnderWay('s'), false)
  streamSend('s', 'again', [])
  streamEnded('s', terminal)
  assert.equal(streamInputUnderWay('s'), false, 'ended with it')
})

test('a message given while Claude works may begin the next turn', () => {
  const input = new ClaudeInput()
  input.wrote(0)
  input.saw('init', 10)
  input.wrote(20)
  input.saw('turn-end', 1000)
  assert.equal(input.underWay(1001), true, 'its turn may begin any moment')
  input.saw('init', 1100)
  assert.equal(input.underWay(60_000), true)
  input.saw('turn-end', 60_100)
  assert.equal(input.underWay(60_101), false)
})

test('a message Claude read in the turn under way is not waited for long', () => {
  const input = new ClaudeInput()
  input.wrote(0)
  input.saw('init', 10)
  input.wrote(20)
  input.saw('turn-end', 1000)
  assert.equal(input.underWay(10_000), false)
  // Nor counted with the next one.
  input.wrote(20_000)
  input.saw('init', 20_010)
  input.saw('turn-end', 21_000)
  assert.equal(input.underWay(21_001), false)
})

test('Claude waking by itself is told by its status, not here', () => {
  const input = new ClaudeInput()
  input.saw('init', 0)
  assert.equal(input.underWay(1), false)
})
