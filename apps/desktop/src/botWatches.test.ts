import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readBotWatches, SessionWatches, writeBotWatches } from './main/botWatches.ts'

test('what bots watch and started to report is kept; what other sessions do, and sessions gone, are not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-watches-'))
  const file = join(dir, 'bot-watches.json')
  assert.deepEqual(readBotWatches(file, () => true), { watches: new Map(), reports: new Map() })
  assert.ok(!existsSync(file))
  writeBotWatches(file, {
    watches: new Map([['s_1', new Set(['bot_a', 's_x'])], ['s_2', new Set(['s_x'])], ['s_gone', new Set(['bot_a'])]]),
    reports: new Map([['s_3', 'bot_a'], ['s_4', 's_x'], ['s_gone', 'bot_a']]),
  })
  assert.deepEqual(readBotWatches(file, (id) => id !== 's_gone'), { watches: new Map([['s_1', new Set(['bot_a'])]]), reports: new Map([['s_3', 'bot_a']]) })
  writeFileSync(file, '{"watches":{"s_1":"bot_a","s_2":[1,"bot_b"]},"reports":[]}')
  assert.deepEqual(readBotWatches(file, () => true), { watches: new Map([['s_2', new Set(['bot_b'])]]), reports: new Map() })
  rmSync(dir, { recursive: true, force: true })
})

test('a word is to come to one that watches a running session or started one at work, and to the watcher of one', () => {
  const watches = new SessionWatches()
  const yes = () => true
  const no = () => false
  assert.equal(watches.wordToCome('s_1', yes, yes), false)
  watches.watch('s_2', 's_1')
  assert.equal(watches.wordToCome('s_1', yes, no), true)
  assert.equal(watches.wordToCome('s_1', no, no), false, 'the one it watches does not run')
  assert.equal(watches.wordToCome('s_2', no, no), true, 'stopped, its watcher would be told it stopped')
  watches.take('s_2')
  watches.report('s_3', 's_1')
  assert.equal(watches.wordToCome('s_1', yes, yes), true)
  assert.equal(watches.wordToCome('s_1', yes, no), false, 'the one it started has reported')
  assert.equal(watches.wordToCome('s_3', yes, yes), false)
})

test('a bot taken to be told stays in the file until it is, whatever else is kept meanwhile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-watches-'))
  const file = join(dir, 'bot-watches.json')
  const kept = () => [...readBotWatches(file, () => true).watches].map(([target, by]) => [target, ...by])
  const watches = new SessionWatches()
  watches.restore(file, [])
  watches.watch('s_1', 'bot_a')
  watches.watch('s_1', 's_x')
  assert.deepEqual(watches.take('s_1'), ['bot_a', 's_x'])
  assert.equal(watches.watched('s_1'), false)
  assert.deepEqual(watches.take('s_1'), [], 'a second turn over meanwhile tells nobody twice')
  watches.watch('s_2', 'bot_a')
  assert.deepEqual(kept(), [['s_2', 'bot_a'], ['s_1', 'bot_a']])
  // The app went then: the next one tells it after the next turn.
  const next = new SessionWatches()
  next.restore(file, [{ id: 's_1' }, { id: 's_2' }])
  assert.deepEqual(next.take('s_1'), ['bot_a'])
  watches.told('s_1', 'bot_a')
  assert.deepEqual(kept(), [['s_2', 'bot_a']])
  // Watched again while it is told of the last turn, it goes on being watched.
  watches.take('s_2')
  watches.watch('s_2', 'bot_a')
  watches.told('s_2', 'bot_a')
  assert.deepEqual(kept(), [['s_2', 'bot_a']])
  // Its next turn over before it was told of the last: in the file until told of both.
  watches.take('s_2')
  watches.watch('s_2', 'bot_a')
  watches.take('s_2')
  watches.told('s_2', 'bot_a')
  assert.deepEqual(kept(), [['s_2', 'bot_a']])
  watches.told('s_2', 'bot_a')
  assert.deepEqual(kept(), [])
  watches.watch('s_2', 'bot_a')
  watches.take('s_2')
  watches.botRemoved('bot_a')
  assert.deepEqual(kept(), [])
  rmSync(dir, { recursive: true, force: true })
})

test('a watch on a session not started again is kept, and does not count toward the limit', () => {
  const watches = new SessionWatches()
  for (const target of ['s_1', 's_2', 's_3']) watches.watch(target, 'bot_a')
  assert.deepEqual([...watches.counts(() => true)], [['bot_a', 3]])
  assert.deepEqual([...watches.counts((id) => id === 's_2')], [['bot_a', 1]])
  assert.ok(watches.watched('s_1'))
})

test('a saved state with no list of sessions, or one not as it should be, does not stop the start', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-watches-'))
  const file = join(dir, 'bot-watches.json')
  for (const sessions of [undefined, null, 'x', [null, 3, {}]]) assert.doesNotThrow(() => new SessionWatches().restore(file, sessions))
  writeBotWatches(file, { watches: new Map([['s_1', new Set(['bot_a'])]]), reports: new Map() })
  const watches = new SessionWatches()
  watches.restore(file, undefined)
  assert.equal(watches.watched('s_1'), true)
  rmSync(dir, { recursive: true, force: true })
})
