import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memoryEntries, memoryTidyDue, parseMemoryTidyReply, planMemoryTidy, MEMORY_TIDY_MIN_ENTRIES } from './botMemoryTidy.ts'

const memory = (n: number) => `# Memory\n\nWhat I keep.\n${Array.from({ length: n }, (_, i) => `- fact ${i + 1}`).join('\n')}\n`
const reply = (result: unknown) => JSON.stringify({ result: typeof result === 'string' ? result : JSON.stringify(result) })
const at = (hour: number, day = 10) => new Date(2026, 11, day, hour, 30).getTime()

test('only bullet lines are entries', () => {
  assert.deepEqual(memoryEntries('# Memory\n\n- a\ntext\n  - b\n-c\n').map((e) => [e.line, e.text]), [[2, '- a'], [4, '  - b']])
})

test('a tidy is due in the small hours, once a day, with enough entries', () => {
  assert.equal(memoryTidyDue(at(4), undefined, MEMORY_TIDY_MIN_ENTRIES), true)
  assert.equal(memoryTidyDue(at(4), undefined, MEMORY_TIDY_MIN_ENTRIES - 1), false)
  assert.equal(memoryTidyDue(at(12), undefined, 99), false)
  assert.equal(memoryTidyDue(at(8), undefined, 99), false)
  assert.equal(memoryTidyDue(at(5), at(3), 99), false, 'already today')
  assert.equal(memoryTidyDue(at(5), at(3, 9), 99), true)
})

test('the answer is taken only in the set form', () => {
  assert.deepEqual(parseMemoryTidyReply(reply({ actions: [{ do: 'merge', keep: 1, drop: [2] }, { do: 'retire', lines: [3] }, { do: 'move', topic: 'deploy', lines: [4] }] })), [
    { do: 'merge', keep: 1, drop: [2] }, { do: 'retire', lines: [3] }, { do: 'move', topic: 'deploy', lines: [4] },
  ])
  assert.deepEqual(parseMemoryTidyReply(reply('```json\n{"actions":[]}\n```')), [])
  for (const bad of ['not json', reply({ actions: [{ do: 'rewrite', lines: [1] }] }), reply({ actions: [{ do: 'move', topic: '../x', lines: [1] }] }), reply({ actions: [{ do: 'retire', lines: [0] }] }), reply({ actions: [{ do: 'retire', lines: [] }] }), reply({ nothing: 1 }), JSON.stringify({ is_error: true, result: '{"actions":[]}' })]) assert.equal(parseMemoryTidyReply(bad), null, bad)
})

test('entries merge, retire and move without any of them being changed', () => {
  const plan = planMemoryTidy(memory(40), [
    { do: 'merge', keep: 1, drop: [2, 3] },
    { do: 'retire', lines: [4] },
    { do: 'move', topic: 'deploy', lines: [6, 5] },
  ])
  assert.ok(plan)
  assert.equal(plan.removed, 5)
  assert.deepEqual(plan.moved, { deploy: ['- fact 5', '- fact 6'] })
  const lines = plan.text.split('\n')
  assert.equal(lines.filter((l) => l.startsWith('- ')).length, 40 - 5 + 1)
  assert.ok(lines.includes('- fact 1') && !lines.includes('- fact 2') && !lines.includes('- fact 4'))
  assert.ok(lines.indexOf('- More on deploy is in memory/deploy.md') < lines.indexOf('- fact 7'))
  assert.ok(plan.text.startsWith('# Memory\n\nWhat I keep.\n') && plan.text.endsWith('- fact 40\n'))
})

test('an answer asking for too much, or for what is not there, is dropped whole', () => {
  assert.equal(planMemoryTidy(memory(40), [{ do: 'retire', lines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }]), null, 'more than a quarter')
  assert.ok(planMemoryTidy(memory(40), [{ do: 'retire', lines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }]))
  assert.equal(planMemoryTidy(memory(40), [{ do: 'retire', lines: [41] }]), null, 'no such entry')
  assert.equal(planMemoryTidy(memory(40), [{ do: 'retire', lines: [1] }, { do: 'merge', keep: 2, drop: [1] }]), null, 'one entry twice')
  assert.equal(planMemoryTidy(memory(40), []), null, 'nothing to do')
})

test('a topic file already named gets no second pointer', () => {
  const text = memory(40) + '- See memory/deploy.md\n'
  const plan = planMemoryTidy(text, [{ do: 'move', topic: 'deploy', lines: [1] }])
  assert.ok(plan && !plan.text.includes('More on deploy'))
})

test('an entry goes with the lines under it, never in half', () => {
  const memory = ['# Notes', '- Production', '  - never deploy on Friday', '- Staging (gone)', '  - deploy any time', '  more about staging', '- Last', ...Array.from({ length: 5 }, (_, i) => `- filler ${i}`)].join('\n')
  const entries = memoryEntries(memory)
  assert.equal(entries[1]!.text, '- Staging (gone)\n  - deploy any time\n  more about staging')
  assert.equal(entries[0]!.lines, 2)
  const plan = planMemoryTidy(memory, [{ do: 'retire', lines: [2] }])
  assert.ok(plan)
  assert.equal(plan!.text.includes('deploy any time'), false)
  assert.equal(plan!.text.includes('more about staging'), false)
  assert.equal(plan!.text.includes('never deploy on Friday'), true)
})

test('a pointer is added when the line that named the file goes in the same answer', () => {
  const memory = ['- More on deploy is in memory/deploy.md', ...Array.from({ length: 11 }, (_, i) => `- entry ${i}`)].join('\n')
  const plan = planMemoryTidy(memory, [{ do: 'retire', lines: [1] }, { do: 'move', topic: 'deploy', lines: [2, 3] }])
  assert.ok(plan)
  assert.equal(plan!.text.split('\n').filter((l) => l.includes('memory/deploy.md')).length, 1)
  assert.deepEqual(plan!.moved.deploy, ['- entry 0', '- entry 1'])
})
