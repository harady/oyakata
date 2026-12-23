import assert from 'node:assert/strict'
import { test } from 'node:test'
const { timingsFromLog } = (await import(new URL('../e2e/timings-update.mjs', import.meta.url).href)) as {
  timingsFromLog: (old: Record<string, number>, log: string, checks: string[]) => Record<string, number>
}

const log = [
  '2026-01-01T00:00:00Z === chat.e2e.mjs: passed in 40s',
  'x === files.e2e.mjs: failed in 9s',
  'x === files.e2e.mjs: passed in 12s',
  'x === new-one.e2e.mjs: passed in 3s',
].join('\n')

test('the seconds of the checks that passed replace the old, those not run stay, those gone go', () => {
  const next = timingsFromLog({ chat: 60, files: 30, kept: 5, gone: 7 }, log, ['chat', 'files', 'kept', 'new-one', 'untimed'])
  assert.deepEqual(next, { chat: 40, files: 12, kept: 5, 'new-one': 3 })
})
