import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askCommand, askRefusal, ASK_LIMITS, CLI_HELP, parseCliArgs, readAgyAnswer } from './index.ts'

test('oyakata ask takes the agent, the question as words, and a folder and a time limit', () => {
  assert.deepEqual(parseCliArgs(['ask', '--agent', 'codex', 'How', 'does', 'it', 'work?']), { kind: 'ask', agent: 'codex', question: 'How does it work?', timeoutS: 600 })
  assert.deepEqual(parseCliArgs(['ask', 'What is new?', '--agent=grok', '--cwd', '../docs', '--timeout', '90']), { kind: 'ask', agent: 'grok', question: 'What is new?', cwd: '../docs', timeoutS: 90 })
  assert.deepEqual(parseCliArgs(['ask', '--agent', 'antigravity', '--question', '--verbose: what does it do?']), { kind: 'ask', agent: 'antigravity', question: '--verbose: what does it do?', timeoutS: 600 })
  assert.deepEqual(parseCliArgs(['ask', '--agent', 'codex', '--', '--flags', 'as words']), { kind: 'ask', agent: 'codex', question: '--flags as words', timeoutS: 600 })
  const refused = (args: string[]) => {
    const r = parseCliArgs(args)
    return 'ok' in r && !r.ok
  }
  assert.ok(refused(['ask', 'no agent']))
  assert.ok(refused(['ask', '--agent', 'claude', 'q']), 'only other vendors')
  assert.ok(refused(['ask', '--agent', 'codex']), 'a question is needed')
  assert.ok(refused(['ask', '--agent', 'codex', '--timeout', '0', 'q']))
  assert.ok(refused(['ask', '--agent', 'codex', '--timeout', '99999', 'q']))
  assert.ok(refused(['ask', '--agent', 'codex', '--question', 'a', 'b']), 'the question once')
  assert.ok(refused(['ask', '--agent', 'codex', '--model', 'x', 'q']), 'no other options')
  assert.ok(refused(['ask', '--agent', 'codex', 'x'.repeat(20001)]))
  assert.ok(CLI_HELP.includes('ask --agent <codex|grok|antigravity>'))
})

test('each vendor is asked only to read, with a fixed command line and the question on stdin', () => {
  const question = 'Why? "quoted" $(rm -rf /) `x` ; & |'
  for (const agent of ['codex', 'grok', 'antigravity'] as const) {
    const c = askCommand(agent)
    assert.ok(!c.line.includes(question) && !/[;&|`$]/.test(c.line), `${agent}: the line holds nothing of the question`)
    assert.ok(c.input(question).includes(agent === 'antigravity' ? JSON.stringify(question).slice(1, -1) : question))
  }
  assert.match(askCommand('codex').line, /^codex exec --sandbox read-only /)
  assert.match(askCommand('grok').line, /^grok -p --permission-mode plan$/)
  assert.match(askCommand('antigravity').line, /^agy --mode plan /)
  assert.ok(!/dangerously|bypass|skip-permissions/.test(['codex', 'grok', 'antigravity'].map((a) => askCommand(a as 'codex').line).join(' ')))
  assert.deepEqual(askCommand('codex').answer('  It works.\n'), { answer: 'It works.' })
  assert.deepEqual(askCommand('grok').answer('\n'), { error: 'it gave no answer' })
})

test('Antigravity’s answer is its result’s response; without one, why', () => {
  const init = '{"event":"init","conversation_id":"c"}'
  const result = (r: object) => JSON.stringify({ event: 'result', result: r })
  assert.deepEqual(readAgyAnswer(`${init}\n${result({ status: 'SUCCESS', response: 'ok\n' })}\n`), { answer: 'ok' })
  assert.deepEqual(readAgyAnswer(`${init}\n${result({ status: 'ERROR', response: '', error: 'not signed in' })}`), { error: 'not signed in' })
  assert.deepEqual(readAgyAnswer(result({ status: 'SUCCESS', response: '', denied_actions: [{ a: 1 }] })), { error: 'it gave no answer: it wanted to do more than read, which is not allowed here' })
  assert.deepEqual(readAgyAnswer('not json'), { error: 'it gave no answer' })
})

test('questions are limited per minute, from one session and from all', () => {
  const now = 1_000_000
  const recent = Array.from({ length: ASK_LIMITS.perSession }, (_, i) => ({ at: now - i, by: 's1' }))
  assert.match(askRefusal(recent, 's1', now) ?? '', /this session has asked/)
  assert.equal(askRefusal(recent, 's2', now), null)
  assert.match(askRefusal([...recent, { at: now, by: 's3' }, { at: now, by: 's4' }], 's2', now) ?? '', /questions were asked/)
  assert.equal(askRefusal(recent.map((r) => ({ ...r, at: now - 61_000 })), 's1', now), null)
})
