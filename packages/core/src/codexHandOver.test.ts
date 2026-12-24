import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codexHandOver, parseCodexRolloutLine, reduceChat, unansweredSinceHandOver } from './index.ts'

const at = (second: number) => `2026-01-01T00:00:0${second}.000Z`
const line = (payload: object, second = 0) => JSON.stringify({ timestamp: at(second), type: 'response_item', payload })
const user = (text: string, second = 0) => line({ type: 'message', id: 'msg_u', role: 'user', content: [{ type: 'input_text', text }], internal_chat_message_metadata_passthrough: { turn_id: 't' } }, second)
const agent = (text: string) => line({ type: 'message', id: 'msg_a', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text }] })
const call = (id: string) => line({ type: 'function_call', id: 'fc_1', name: 'shell', arguments: '{"command":"ls"}', call_id: id })
const output = (id: string, said: unknown = 'a.txt') => line({ type: 'function_call_output', call_id: id, output: said })
const compacted = JSON.stringify({ timestamp: at(5), type: 'compacted', payload: { message: '', replacement_history: [{ type: 'compaction', encrypted_content: 'sealed' }] } })

const pick = (...lines: string[]) => {
  const over = codexHandOver()
  for (const l of lines) over.line(l)
  return over.end()
}
const words = (...lines: string[]) => pick(...lines).items.map((item) => (item.content as { text: string }[] | undefined)?.[0]?.text ?? `${item.type} ${String(item.call_id)}`)

test('what was said and run goes along, without what is of this account or this folder', () => {
  const { items, compacted: summed, cut } = pick(
    JSON.stringify({ type: 'session_meta', payload: { id: 'x', cwd: '/w' } }),
    line({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] }),
    user('# AGENTS.md instructions for /w\nrules of here'),
    user('<environment_context>\n<cwd>/w</cwd>\n</environment_context>'),
    user('Look at it', 1),
    line({ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'sealed' }),
    call('c1'),
    output('c1'),
    agent('Done'),
    'not a line of it',
  )
  assert.deepEqual(items, [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Look at it' }], internal_chat_message_metadata_passthrough: { create_time: Date.parse(at(1)) / 1000 } },
    { type: 'function_call', name: 'shell', arguments: '{"command":"ls"}', call_id: 'c1' },
    { type: 'function_call_output', call_id: 'c1', output: 'a.txt' },
    { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Done' }] },
  ])
  assert.deepEqual([summed, cut], [false, false])
})

test('a call goes along only with what came back, and nothing sealed does', () => {
  assert.deepEqual(words(user('one'), call('c1'), output('c2'), call('c3'), output('c3', [{ type: 'encrypted_content', encrypted_content: 'sealed' }]), call('c4'), output('c4', [{ type: 'input_text', text: 'x' }])), ['one', 'function_call c4', 'function_call_output c4'])
})

test('a picture goes along with its message, and what Codex wrote beside it does not', () => {
  const picture = { type: 'input_image', image_url: 'data:image/png;base64,iVBORw0K' }
  const [item] = pick(line({ type: 'message', role: 'user', content: [
    { type: 'input_text', text: '<environment_context>\n</environment_context>' },
    { type: 'input_text', text: '<image name=[Image #1]>' }, picture, { type: 'input_text', text: '</image>' }, { type: 'input_text', text: 'What is it?' },
  ] })).items
  assert.deepEqual(item!.content, [{ type: 'input_text', text: '<image name=[Image #1]>' }, picture, { type: 'input_text', text: '</image>' }, { type: 'input_text', text: 'What is it?' }])
})

test('of a compacted conversation, the messages from before go along, and all from after', () => {
  const lines = [user('first'), call('c1'), output('c1'), agent('answered'), compacted, user('then'), call('c2'), output('c2')]
  assert.deepEqual(words(...lines), ['first', 'answered', 'then', 'function_call c2', 'function_call_output c2'])
  assert.deepEqual([pick(...lines).compacted, pick(...lines).cut], [true, false])
  // Long ones from before only as far as there is room, the newest of them.
  const long = pick(user('oldest'), agent('b'.repeat(120_000)), user('c'.repeat(50_000)), compacted, agent('d'.repeat(500_000)))
  assert.deepEqual(long.items.map((item) => (item.content as { text: string }[])[0]!.text[0]), ['c', 'd'])
  assert.equal(long.cut, true)
})

test('what was taken back does not go along', () => {
  const back = (turns: number) => JSON.stringify({ type: 'event_msg', payload: { type: 'thread_rolled_back', num_turns: turns } })
  assert.deepEqual(words(user('one'), agent('1'), user('two'), agent('2'), user('three'), back(2), user('four')), ['one', '1', 'four'])
  assert.deepEqual(words(user('one'), back(3)), [])
  // Back to before a compaction, with what the turn went on with after it.
  assert.deepEqual(words(user('one'), agent('1'), user('two'), agent('2'), compacted, agent('still 2'), back(1)), ['one', '1'])
  assert.deepEqual(words(user('one'), agent('1'), user('two'), compacted, user('three'), agent('3'), back(2)), ['one', '1'])
})

test('a conversation handed over that only got errors since is told from one that was answered', () => {
  const event = (payload: object) => JSON.stringify({ timestamp: at(9), type: 'event_msg', payload })
  const turn = '01a2a620-0d98-7002-bc07-d78b53378eea'
  const said = (text: string) => user(text).replace('"id":"msg_u",', '')
  const refused = [event({ type: 'task_started', turn_id: turn }), said('go on'), event({ type: 'task_complete', turn_id: turn, error: { message: 'The model is not available.' } })]
  const told = (...lines: string[]) => unansweredSinceHandOver(reduceChat([], lines.flatMap((l, n) => parseCodexRolloutLine(l, `@${n}`)), { firstUserIn: null }))
  const before = [said('one'), agent('1')]
  assert.equal(told(...before), false)
  // Only waited for: nothing was refused yet, the first time or after a refusal.
  assert.equal(told(...before, ...refused.slice(0, 2)), false)
  assert.equal(told(...before, ...refused, said('and now')), false)
  assert.equal(told(...before, ...refused), true)
  assert.equal(told(...before, ...refused, ...refused.map((l) => l.replace(turn, turn.replace('01a2', '01a3')))), true)
  assert.equal(told(...before, event({ type: 'task_started', turn_id: turn }), said('go on'), agent('yes').replace('msg_a', 'msg_b'), ...refused), false)
})

test('given to another conversation, it is the same when that one is read, with the time each message was written', () => {
  const { items } = pick(user('one', 1), call('c1'), output('c1'), agent('1'), user('two', 2))
  // As a record there holds it: with IDs and a time of its own.
  const there = items.map((item) => JSON.stringify({ timestamp: '2026-02-02T00:00:00.000Z', type: 'response_item', payload: { id: 'new', ...item } }))
  assert.deepEqual(pick(...there).items, items)
  const shown = there.flatMap((l) => parseCodexRolloutLine(l)).filter((e) => e.kind === 'user')
  assert.deepEqual(shown.map((e) => (e as { at?: number }).at), [Date.parse(at(1)), Date.parse(at(2))])
})
