// What waited for a session on another machine while the app was closed (src/main/sessionMail.ts, and
// the page's src/renderer/src/terminalGoOn.ts): given once the machine it waited for is known to be
// that one, and not to another that answers to its name.

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AppState } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-held-there-'))
after(async () => {
  // As the app goes: a write of what is held still on its way is let go. The last step of one may come yet:
  // not waited for in one go, which would keep that step from coming.
  mail.keepMailForNextStart()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})
loadAsBuilt({ electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`, './telemetry': 'export const countUsage = () => {}' })
const mail = await import('./main/sessionMail.ts')

test('a message held for a session goes in once its machine is known, and never into another', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const file = join(dir, 'held.json')
  const at = Date.now() - 1000
  const from = { id: 's_from', title: 'Lead' }
  writeFileSync(file, JSON.stringify({ messages: [{ to: 's_same', from, text: 'for the same', at, id: 'm1' }, { to: 's_other', from, text: 'for the other', at, id: 'm2' }, { to: 's_silent', from, text: 'for the silent', at, id: 'm3' }, { to: 's_busy', from: { id: 's_other', title: 'Other' }, text: 'for the busy', at, id: 'm4' }] }))
  const sessions = ['s_from', 's_same', 's_other', 's_silent', 's_busy'].map((id) => ({ id, title: id, vendor: 'grok', cwd: 'ssh://dev/work' }))
  const status = new Map<string, 'waiting' | 'working'>()
  const on = new Map<string, 'this' | 'another' | 'unknown'>([['s_same', 'unknown'], ['s_other', 'unknown'], ['s_silent', 'unknown']])
  const typed: string[] = []
  const lostTasks: string[] = []
  mail.startSessionMail({
    state: () => ({ sessions, workbenches: [] }) as unknown as AppState,
    status: (id) => status.get(id),
    agentEnded: () => false,
    archiveBlock: () => null,
    delegated: () => {},
    taskPromptLost: (task, id) => { lostTasks.push(`${task} ${id}`) },
    meantFor: (id) => on.get(id) ?? 'this',
    type: async (id, text) => { typed.push(`${id}: ${text}`); return true },
  }, file)
  await mail.restoreHeldMail()
  const settled = () => new Promise((done) => setImmediate(done))
  for (const id of ['s_from', 's_same', 's_other', 's_silent']) { status.set(id, 'waiting'); mail.mailStatusChanged(id, 'waiting') }
  status.set('s_busy', 'working')
  mail.mailStatusChanged('s_busy', 'working')
  await settled()
  assert.equal(typed.length, 0)
  on.set('s_same', 'this').set('s_other', 'another')
  t.mock.timers.tick(2000)
  await settled()
  await settled()
  assert.deepEqual(typed.filter((what) => what.includes('for the')), ['s_same: for the same'])
  // Its sender is told, as for one whose session stopped first.
  assert.ok(typed.some((what) => /^s_from: .*"s_other" was not delivered/.test(what)), typed.join('\n'))
  // One that never says is not waited for without end.
  const silent = () => typed.some((what) => what.includes('"s_silent" was not delivered'))
  for (let s = 0; s < 80 && !silent(); s += 2) {
    assert.ok(s < 70, 'its sender was not told')
    t.mock.timers.tick(2000)
    await settled()
  }
  assert.ok(!typed.some((what) => what.startsWith('s_silent')))
  // A later wait for the same session is as long, whatever became of the one before.
  t.mock.timers.tick(5 * 60_000)
  await settled()
  on.set('s_other', 'unknown')
  mail.holdTaskPrompt({ id: 't1', name: 'Nightly', vendor: 'grok', cwd: 'ssh://dev/work', prompt: 'the task' }, 's_other')
  const toOther = () => typed.some((what) => /^s_other: .*"s_busy" was not delivered/.test(what))
  mail.mailSessionStopped('s_busy')
  for (let s = 0; s < 10; s += 2) {
    t.mock.timers.tick(2000)
    await settled()
  }
  assert.equal(mail.heldTaskPrompts().length, 1)
  assert.equal(toOther(), false)
  on.set('s_other', 'this')
  t.mock.timers.tick(2000)
  await settled()
  assert.ok(typed.includes('s_other: the task'), typed.join('\n'))
  // The task starts a turn of its own: what is held with it goes in after that turn.
  for (const now of ['working', 'waiting'] as const) { status.set('s_other', now); mail.mailStatusChanged('s_other', now) }
  t.mock.timers.tick(2000)
  await settled()
  assert.ok(toOther(), typed.join('\n'))
  // A scheduled task whose prompt is let go hears of it once, as a sender does.
  on.set('s_other', 'unknown')
  mail.holdTaskPrompt({ id: 't1', name: 'Nightly', vendor: 'grok', cwd: 'ssh://dev/work', prompt: 'the task' }, 's_other')
  await settled()
  assert.equal(mail.heldTaskPrompts().length, 1)
  on.set('s_other', 'another')
  t.mock.timers.tick(2000)
  await settled()
  assert.equal(mail.heldTaskPrompts().length, 0)
  assert.deepEqual(lostTasks, ['t1 s_other'])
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
