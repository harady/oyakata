import assert from 'node:assert/strict'
import { test } from 'node:test'
import { streamEnded, streamShowsThoughts, streamShowThoughts, streamStarted, streamStarting } from './main/claudeStreamSessions.ts'
import type { Terminal } from './main/sessionHost.ts'

/** A chat, with each change of its display it was sent. */
function chat(id: string) {
  const asked: unknown[] = []
  const terminal = { pid: 1, write: (line: string) => {
    const { request } = JSON.parse(line)
    if (request?.subtype === 'set_max_thinking_tokens') asked.push(request.thinking_display)
  }, statusHook: () => {} } as unknown as Terminal
  const feed = streamStarted(id, terminal, () => {}, () => {})
  const turn = (version?: string) => feed(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'c', ...(version ? { claude_code_version: version } : {}) }) + '\n')
  return { asked, turn, end: () => streamEnded(id, terminal) }
}

test('a running chat follows its view, and one started again is known to', () => {
  streamStarting('a', { version: '2.1.358 (Claude Code)', summaries: false })
  const { asked, turn, end } = chat('a')
  turn('2.1.358')
  assert.deepEqual(asked, [])
  streamShowThoughts('a', true)
  streamShowThoughts('a', true)
  turn('2.1.358')
  assert.deepEqual(asked, ['summarized'])
  assert.equal(streamShowsThoughts('a'), true)
  streamShowThoughts('a', false)
  assert.deepEqual(asked, ['summarized', null])
  assert.equal(streamShowsThoughts('a'), false)
  end()
})

test('an older Claude Code, which starts with its thoughts asked for, is sent no change', () => {
  streamStarting('b', { version: '2.1.290 (Claude Code)', summaries: true })
  const { asked, turn, end } = chat('b')
  turn('2.1.290')
  streamShowThoughts('b', true)
  streamShowThoughts('b', false)
  turn()
  assert.deepEqual(asked, [])
  end()
})

test('one taken up, or on another machine, is set as its view is once it says its version', () => {
  streamShowThoughts('c', true)
  const { asked, turn, end } = chat('c')
  assert.deepEqual(asked, [])
  turn('2.1.358')
  turn('2.1.358')
  assert.deepEqual(asked, ['summarized'])
  end()
  streamShowThoughts('c', false)
  const again = chat('c')
  again.turn('2.1.358')
  assert.deepEqual(again.asked, [null])
  again.end()
})
