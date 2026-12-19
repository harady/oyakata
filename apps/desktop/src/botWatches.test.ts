import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readBotWatches, writeBotWatches } from './main/botWatches.ts'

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
