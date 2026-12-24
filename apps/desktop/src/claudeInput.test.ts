import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ClaudeStreamEvent } from '@oyakata/core'
import { ClaudeInput } from './main/claudeInput.ts'
import { streamEnded, streamGiveAgain, streamInputUnderWay, streamSend, streamStarted } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

const LONG = 10 * 60_000
const END: ClaudeStreamEvent = { kind: 'turn-end', isError: false, interrupted: false, subtype: 'success' }
const STOPPED: ClaudeStreamEvent = { ...END, interrupted: true }
const INIT: ClaudeStreamEvent = { kind: 'init', sessionId: 'c', slashCommands: [] }
const REPLY: ClaudeStreamEvent = { kind: 'message-start' }
const TOOLS: ClaudeStreamEvent = { kind: 'tools-done' }

/** A chat whose first message began a turn, which replies. */
function working(): ClaudeInput {
  const input = new ClaudeInput()
  input.wrote('first', 0)
  input.saw(INIT, 10)
  input.saw(REPLY, 20)
  return input
}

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

test('started again, it is given first what the one before it never read, in order and once', () => {
  const written: string[] = []
  const terminal = (pid: number) => ({ pid, write: (line: string) => written.push(...(line.match(/one|two|three/) ?? [])), statusHook: () => {} }) as unknown as Terminal
  const first = terminal(1)
  streamStarted('again', first, () => {}, () => {})
  streamSend('again', 'one', [])
  streamSend('again', 'two', [])
  const unread = streamEnded('again', first)
  assert.equal(unread.length, 2)
  written.length = 0
  streamGiveAgain('again', unread)
  const second = terminal(2)
  const feed = streamStarted('again', second, () => {}, () => {})
  streamSend('again', 'three', [])
  assert.deepEqual(written, ['one', 'two', 'three'])
  assert.equal(streamInputUnderWay('again'), true)
  // It has said something: what it was given is read, and no longer given to another.
  feed('{"type":"system","subtype":"init","session_id":"c"}\n')
  assert.deepEqual(streamEnded('again', second), [])
  written.length = 0
  const third = terminal(3)
  streamStarted('again', third, () => {}, () => {})
  assert.deepEqual(written, [])
  // Taken back, as when it could not be started.
  streamGiveAgain('again', unread)
  streamGiveAgain('again', [])
  streamEnded('again', third)
  streamStarted('again', terminal(4), () => {}, () => {})
  assert.deepEqual(written, [])
})

test('a message given after the last reply of a turn began waits for its own turn, however long that takes', () => {
  const input = working()
  // The hook of the turn's end comes before its result: the app takes Claude for idle between the two.
  input.wrote('next', 1000)
  input.saw(END, 1010)
  assert.equal(input.underWay(LONG), true)
  input.saw(INIT, LONG)
  assert.equal(input.underWay(2 * LONG), true, 'in its turn')
  input.saw(REPLY, 2 * LONG)
  input.saw(END, 2 * LONG + 10)
  assert.equal(input.underWay(2 * LONG + 11), false)
})

test('a message read as the tools of a turn were done is not waited for after it', () => {
  const input = working()
  input.wrote('also this', 30)
  input.saw(TOOLS, 40)
  input.saw(REPLY, 50)
  input.saw(END, 60)
  assert.equal(input.underWay(61), false)
})

test('a reply begun with no tools done before it has read nothing new', () => {
  const input = working()
  input.wrote('next', 30)
  input.saw(REPLY, 40)
  input.saw(END, 50)
  assert.equal(input.underWay(LONG), true)
})

test('a command given while Claude works has a turn of its own, tools or not', () => {
  const input = working()
  input.wrote('/compact', 30)
  input.saw(TOOLS, 40)
  input.saw(REPLY, 50)
  input.saw(END, 60)
  assert.equal(input.underWay(LONG), true)
  // Some versions do not say that such a turn begins.
  input.saw(END, LONG)
  assert.equal(input.underWay(LONG + 1), false)
})

test('a message that may have been read is waited for a while, then let go of', () => {
  const given = working()
  given.saw(TOOLS, 30)
  given.wrote('just as it goes on', 31)
  given.saw(REPLY, 40)
  given.saw(END, 50)
  assert.deepEqual([given.underWay(30_000), given.underWay(LONG)], [true, false])

  const stopped = working()
  stopped.wrote('next', 30)
  stopped.saw(STOPPED, 40)
  assert.deepEqual([stopped.underWay(30_000), stopped.underWay(LONG)], [true, false])

  // Two waiting as a turn begins: it may have both.
  const two = new ClaudeInput()
  two.wrote('one', 0)
  two.wrote('two', 1)
  two.saw(INIT, 10)
  two.saw(REPLY, 20)
  two.saw(END, 30)
  assert.deepEqual([two.underWay(30_000), two.underWay(LONG)], [true, false])
})

test('a turn Claude woke up for is told from its reply', () => {
  const input = new ClaudeInput()
  input.saw(INIT, 0)
  assert.equal(input.underWay(1), false)
  input.saw(REPLY, 2)
  input.wrote('meanwhile', 3)
  input.saw(END, 4)
  assert.equal(input.underWay(LONG), true, 'the message given meanwhile still waits')
})

test('at rest: in no turn, with nothing given that still waits for one', () => {
  const input = new ClaudeInput()
  assert.equal(input.atRest(), true)
  input.wrote('one', 0)
  assert.equal(input.atRest(), false, 'given, its turn not begun')
  input.saw({ kind: 'init' } as ClaudeStreamEvent, 1)
  assert.equal(input.atRest(), false, 'in its turn')
  input.wrote('two', 2)
  input.saw({ kind: 'turn-end', isError: false, interrupted: true } as ClaudeStreamEvent, 3)
  assert.equal(input.underWay(4), true)
  assert.equal(input.atRest(), true, 'what a stopped turn let go of does not count')
  input.wrote('three', 5)
  assert.equal(input.atRest(), false)
})
