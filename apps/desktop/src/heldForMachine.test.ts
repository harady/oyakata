// What waited for a session on another machine while the app was closed (src/main/sessionMail.ts, and
// the page's src/renderer/src/terminalGoOn.ts): given once the machine it waited for is known to be
// that one, and not to another that answers to its name.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AppState } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-held-there-'))
after(() => rmSync(dir, { recursive: true, force: true }))
loadAsBuilt({ electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`, './telemetry': 'export const countUsage = () => {}' })
const mail = await import('./main/sessionMail.ts')

test('a message held for a session goes in once its machine is known, and never into another', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const file = join(dir, 'held.json')
  const at = Date.now() - 1000
  const from = { id: 's_from', title: 'Lead' }
  writeFileSync(file, JSON.stringify({ messages: [{ to: 's_same', from, text: 'for the same', at, id: 'm1' }, { to: 's_other', from, text: 'for the other', at, id: 'm2' }] }))
  const sessions = ['s_from', 's_same', 's_other'].map((id) => ({ id, title: id, vendor: 'grok', cwd: 'ssh://dev/work' }))
  const status = new Map<string, 'waiting'>()
  const on = new Map<string, 'this' | 'another' | 'unknown'>([['s_same', 'unknown'], ['s_other', 'unknown']])
  const typed: string[] = []
  mail.startSessionMail({
    state: () => ({ sessions, workbenches: [] }) as unknown as AppState,
    status: (id) => status.get(id),
    agentEnded: () => false,
    delegated: () => {},
    meantFor: (id) => on.get(id) ?? 'this',
    type: async (id, text) => { typed.push(`${id}: ${text}`); return true },
  }, file)
  await mail.restoreHeldMail()
  const settled = () => new Promise((done) => setImmediate(done))
  for (const id of ['s_from', 's_same', 's_other']) { status.set(id, 'waiting'); mail.mailStatusChanged(id, 'waiting') }
  await settled()
  assert.equal(typed.length, 0)
  on.set('s_same', 'this').set('s_other', 'another')
  t.mock.timers.tick(2000)
  await settled()
  await settled()
  assert.deepEqual(typed.filter((what) => what.includes('for the')), ['s_same: for the same'])
  // Its sender is told, as for one whose session stopped first.
  assert.ok(typed.some((what) => /^s_from: .*"s_other" was not delivered/.test(what)), typed.join('\n'))
})

test('one cut off on another machine is not asked to go on, and one on the same is once its turn comes', async () => {
  const says: Record<string, (boolean | 'never')[]> = { s_other: [false, 'never'], s_same: [false, true] }
  ;(globalThis as unknown as { window: unknown }).window = { oyakata: { goOnTurn: async (id: string) => says[id]!.shift() ?? false } }
  const { goOnNow } = await import('./renderer/src/terminalGoOn.ts')
  const { entries } = await import('./renderer/src/terminalState.ts')
  for (const [id, last] of [['s_other', 'never'], ['s_same', true]] as const) {
    entries.set(id, {} as never)
    const got: unknown[] = []
    for (let i = 0; i < 3; i++) {
      got.push(goOnNow(id))
      await new Promise((done) => setImmediate(done))
    }
    assert.deepEqual(got, [false, false, last])
  }
})
