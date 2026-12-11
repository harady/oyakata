import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MessageReader } from './shared/pipeMessages.ts'

// (hostProtocol.ts cannot be loaded here: lines are made as its messageLine makes them.)
const lineOf = (message: unknown): string => `${JSON.stringify(message)}\n`

test('a line that comes in pieces is read once it ends', () => {
  const reader = new MessageReader()
  const line = lineOf({ t: 'data', id: 's_1', pid: 7, data: 'hello there' })
  assert.deepEqual(reader.read(line.slice(0, 5)), [])
  assert.deepEqual(reader.read(line.slice(5, 20)), [])
  assert.deepEqual(reader.read(line.slice(20)), [{ t: 'data', id: 's_1', pid: 7, data: 'hello there' }])
  assert.equal(reader.pending, 0)
})

test('several lines in one piece, empty lines and lines that are not JSON', () => {
  const reader = new MessageReader()
  const one = { t: 'data', id: 's_1', pid: 7, data: 'one' }
  const two = { t: 'data', id: 's_2', pid: 8, data: 'two' }
  const piece = `${lineOf(one)}\nnot one of ours\n${lineOf(two)}{"t":"da`
  assert.deepEqual(reader.read(piece), [one, two])
  assert.equal(reader.pending, '{"t":"da'.length)
  assert.deepEqual(reader.read('ta","id":"s_3","pid":9,"data":"three"}\n'), [{ t: 'data', id: 's_3', pid: 9, data: 'three' }])
  assert.equal(reader.pending, 0)
})

test('the line not ended yet counts all its pieces, for the longest a line may be', () => {
  const reader = new MessageReader()
  reader.read('{"t":"data","data":"')
  reader.read('x'.repeat(1000))
  assert.equal(reader.pending, '{"t":"data","data":"'.length + 1000)
})

test("a terminal's whole output sent again, in small pieces, comes out as it was", () => {
  let output = ''
  // As much as the host sends again (HOST_REPLAY_CHARS), with escapes, quotes and backslashes.
  for (let i = 0; output.length < 1024 * 1024; i++) output += `\x1b[38;5;${i % 200}m│ line ${i}, "quoted" and \\ escaped \x1b[0m\x1b[K\r\n`
  const line = lineOf({ t: 'replay', id: 's_1', pid: 7, data: output, size: { cols: 120, rows: 40 } })
  const reader = new MessageReader()
  const read: unknown[] = []
  for (let at = 0; at < line.length; at += 8 * 1024) read.push(...reader.read(line.slice(at, at + 8 * 1024)))
  assert.equal(read.length, 1)
  assert.equal((read[0] as { data: string }).data, output)
  assert.equal(reader.pending, 0)
})
