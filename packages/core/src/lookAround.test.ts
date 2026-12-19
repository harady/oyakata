import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lookAroundArgs, lookAroundDue, lookAroundPrompt, nextLookAt, parseLookAroundReply } from './lookAround.ts'

const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime()

test('a look is due at its hours, on weekdays when only those, once an hour', () => {
  const look = { hours: [9, 17], weekdaysOnly: true, focus: '' }
  const monday9 = at(2026, 12, 14, 9, 5)
  assert.equal(lookAroundDue(undefined, undefined, monday9), false)
  assert.equal(lookAroundDue(look, undefined, monday9), true)
  assert.equal(lookAroundDue(look, undefined, at(2026, 12, 14, 10)), false)
  assert.equal(lookAroundDue(look, at(2026, 12, 14, 9, 1), monday9), false)
  assert.equal(lookAroundDue(look, at(2026, 12, 13, 9, 1), monday9), true)
  assert.equal(lookAroundDue(look, undefined, at(2026, 12, 13, 9)), false)
  assert.equal(lookAroundDue({ ...look, weekdaysOnly: false }, undefined, at(2026, 12, 13, 9)), true)
})

test('the next look is the start of the next hour it looks at', () => {
  const look = { hours: [9, 17], weekdaysOnly: true, focus: '' }
  assert.equal(nextLookAt(undefined, undefined, at(2026, 12, 14, 8)), undefined)
  assert.equal(nextLookAt(look, undefined, at(2026, 12, 14, 8, 30)), at(2026, 12, 14, 9))
  assert.equal(nextLookAt(look, undefined, at(2026, 12, 14, 9, 30)), undefined, 'due in this hour already')
  assert.equal(nextLookAt(look, at(2026, 12, 14, 9, 1), at(2026, 12, 14, 9, 30)), at(2026, 12, 14, 17))
  assert.equal(nextLookAt(look, at(2026, 12, 14, 17, 1), at(2026, 12, 14, 18)), at(2026, 12, 15, 9))
  assert.equal(nextLookAt(look, at(2026, 12, 18, 17, 1), at(2026, 12, 18, 18)), at(2026, 12, 21, 9), 'weekdays only: over the weekend')
  assert.equal(nextLookAt({ ...look, weekdaysOnly: false }, at(2026, 12, 18, 17, 1), at(2026, 12, 18, 18)), at(2026, 12, 19, 9))
  assert.equal(nextLookAt({ ...look, hours: [] }, undefined, at(2026, 12, 14, 8)), undefined)
})

test('it is run reading only, in its folders, with nothing of the folders or the user', () => {
  const args = lookAroundArgs(['C:/work/api', 'C:/work/docs'])
  assert.deepEqual(args.slice(0, 5), ['-p', '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk'])
  assert.deepEqual(args.filter((_, i) => args[i - 1] === '--add-dir'), ['C:/work/api', 'C:/work/docs'])
  for (const flag of ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(args.includes(flag), flag)
  assert.equal(args[args.indexOf('--setting-sources') + 1], '')
  assert.equal(args[args.indexOf('--output-format') + 1], 'json')
  assert.ok(!args.some((a) => /bypass|dangerously|Bash|Write|Edit/.test(a)))
})

test('it is told its role, what to look at, its open items and the form of its answer', () => {
  const text = lookAroundPrompt({ name: 'News', role: 'Watch the tools we use.', focus: 'Release notes', items: [{ n: 4, title: 'Read 2.1 notes', state: 'active' }] })
  assert.match(text, /You are News/)
  assert.match(text, /Watch the tools we use\./)
  assert.match(text, /Release notes/)
  assert.match(text, /#4 \(active\) Read 2\.1 notes/)
  assert.match(text, /"suggestions"/)
})

test('only an answer in the set form is taken, at most three', () => {
  const printed = (result: unknown, extra = {}) => JSON.stringify({ type: 'result', is_error: false, result, ...extra })
  const one = { title: 'Update the  notes ', why: 'They are old.', ask: 'Rewrite the notes for 2.1.' }
  assert.deepEqual(parseLookAroundReply(printed(JSON.stringify({ suggestions: [one] }))), [{ title: 'Update the notes', why: 'They are old.', ask: 'Rewrite the notes for 2.1.' }])
  assert.deepEqual(parseLookAroundReply(printed('```json\n' + JSON.stringify({ suggestions: [] }) + '\n```')), [])
  assert.equal(parseLookAroundReply(printed('Here you go: ' + JSON.stringify({ suggestions: [one] }))), null)
  assert.equal(parseLookAroundReply(printed(JSON.stringify({ suggestions: [one, one, one, one] }))), null)
  assert.equal(parseLookAroundReply(printed(JSON.stringify({ suggestions: [{ ...one, ask: '' }] }))), null)
  assert.equal(parseLookAroundReply(printed(JSON.stringify({ suggestions: [{ ...one, title: 'x'.repeat(121) }] }))), null)
  assert.equal(parseLookAroundReply(printed(JSON.stringify({ suggestions: [{ ...one, ask: 'x'.repeat(501) }] }))), null)
  assert.equal(parseLookAroundReply(printed(JSON.stringify({ suggestions: [{ ...one, ask: 'x'.repeat(500) }] })))?.[0]?.ask.length, 500)
  assert.equal(parseLookAroundReply(printed(JSON.stringify({ suggestions: [one] }), { is_error: true })), null)
  assert.equal(parseLookAroundReply('not json'), null)
})
