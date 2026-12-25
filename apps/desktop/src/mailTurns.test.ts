// Messages over the minute's number (src/main/sessionMail.ts): held, given their turn in the order
// they were sent, once each, also across a restart; never more in a minute than may go.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import type { AppState, SessionStatus } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-mail-turns-'))
after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
loadAsBuilt({ electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`, './telemetry': 'export const countUsage = () => {}' })

type Mail = typeof import('./main/sessionMail.ts')
let runs = 0
/** The app started: its sessions, and what was typed into each, when. */
async function started(t: TestContext, name: string, ids: string[]) {
  // A run of the app of its own: what the one before knew is only in the file.
  const mail = (await import(`./main/sessionMail.ts?run=${++runs}`)) as Mail
  const sessions = ids.map((id) => ({ id, title: id, vendor: 'claude', cwd: dir, launch: { permission: 'acceptEdits' } }))
  const status = new Map<string, SessionStatus>(ids.map((id) => [id, 'working']))
  const typed: { to: string; text: string; at: number }[] = []
  mail.startSessionMail({
    state: () => ({ sessions, workbenches: [] }) as unknown as AppState,
    status: (id) => status.get(id),
    agentEnded: () => false,
    archiveBlock: () => null,
    delegated: () => {},
    midTurn: () => true,
    steer: async (to, text) => { typed.push({ to, text, at: Date.now() }); return 'taken' },
    type: async (to, text) => { typed.push({ to, text, at: Date.now() }); return true },
  }, join(dir, `${name}.json`))
  await mail.restoreHeldMail()
  /** Runs what is due, a second at a time. */
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      t.mock.timers.tick(1000)
      for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
    }
  }
  const send = (by: string, to: string, message: string, more: { waitSeconds?: number } = {}) => mail.sessionsCommand(by, { kind: 'session-send', to, message, ...more })
  /** The messages typed in, in order: those of sessions, not the app's own words. */
  const words = (to?: string) => typed.filter((m) => !to || m.to === to).flatMap((m) => [...m.text.matchAll(/<(\w+)>/g)].map((w) => w[1]!))
  return { mail, status, typed, pass, send, words }
}

test('a message over the number is held, says when it goes, and goes once, in order', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const app = await started(t, 'order', ['a', 'b', 'c'])
  for (const n of [1, 2, 3]) assert.match((await app.send('a', 'b', `<m${n}>`)).message, /^Sent to "b", into the turn/)
  await app.pass(20)
  const held = await app.send('a', 'b', '<m4>')
  assert.equal(held.ok, true)
  assert.match(held.message, /^Held for "b": goes in about 40 seconds, .*no need to send it again; this session is told/)
  // Another session's goes by it, and one more of its own to another session waits behind it.
  assert.match((await app.send('c', 'b', '<c1>')).message, /^Sent/)
  assert.match((await app.send('a', 'c', '<m5>')).message, /^Held for "c": goes in about 40 seconds/)
  await app.pass(39)
  assert.deepEqual(app.words(), ['m1', 'm2', 'm3', 'c1'])
  await app.pass(3)
  assert.deepEqual(app.words(), ['m1', 'm2', 'm3', 'c1', 'm4', 'm5'])
  assert.ok(app.typed.some((m) => m.to === 'a' && /your message to the session "b" .*has been typed in there now/.test(m.text)))
  await app.pass(200)
  assert.equal(app.words().length, 6)
  app.mail.keepMailForNextStart()
})

test('a sixth waiting is refused, and says when to try again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const app = await started(t, 'sixth', ['a', 'b'])
  for (let n = 1; n <= 8; n++) assert.equal((await app.send('a', 'b', `<m${n}>`)).ok, true)
  const ninth = await app.send('a', 'b', '<m9>')
  assert.equal(ninth.ok, false)
  assert.match(ninth.message, /^oyakata: 5 messages of this session wait for their turn already .*not sent; try again in about 60 seconds$/)
  await app.pass(130)
  assert.deepEqual(app.words(), ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'])
  app.mail.keepMailForNextStart()
})

test('what waits for its turn is there after a restart, goes in order, once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const before = await started(t, 'restart', ['a', 'b'])
  for (let n = 1; n <= 7; n++) await before.send('a', 'b', `<m${n}>`)
  before.mail.keepMailForNextStart()
  assert.equal(JSON.parse(readFileSync(join(dir, 'restart.json'), 'utf8')).messages.filter((m: { overLimit?: true }) => m.overLimit).length, 4)
  await before.pass(5)
  assert.deepEqual(before.words(), ['m1', 'm2', 'm3'])
  const app = await started(t, 'restart', ['a', 'b'])
  await app.pass(1)
  assert.deepEqual(app.words(), ['m4', 'm5', 'm6'])
  assert.match((await app.send('a', 'b', '<m8>')).message, /^Held for "b": goes in about \d+ seconds/)
  await app.pass(70)
  assert.deepEqual(app.words(), ['m4', 'm5', 'm6', 'm7', 'm8'])
  app.mail.keepMailForNextStart()
})

test('its session ending first, the sender is told, and nothing goes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const app = await started(t, 'ended', ['a', 'b'])
  for (let n = 1; n <= 3; n++) await app.send('a', 'b', `<m${n}>`)
  await app.send('a', 'b', '<m4>')
  const waited = app.send('a', 'b', '<m5>', { waitSeconds: 600 })
  await app.pass(1)
  assert.equal(app.mail.mailOnItsWay('b'), true)
  app.status.delete('b')
  app.mail.mailSessionStopped('b')
  assert.equal((await waited).ok, false)
  await app.pass(100)
  assert.deepEqual(app.words(), ['m1', 'm2', 'm3'])
  assert.equal(app.typed.filter((m) => m.to === 'a' && /"b" was not delivered/.test(m.text)).length, 1)
  app.mail.keepMailForNextStart()
})

test('two that answer each other without end never pass the number of a minute, nor do many', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const ids = Array.from({ length: 10 }, (_, i) => `s${i}`)
  const app = await started(t, 'loop', ids)
  // Each answers its partner twice a second.
  for (let s = 0; s < 130; s++) {
    for (const [i, id] of ids.entries()) for (let n = 0; n < 2; n++) void app.send(id, ids[i ^ 1]!, `<w${s}>`)
    await app.pass(1)
  }
  const at = app.typed.flatMap((m) => [...m.text.matchAll(/<w\d+>/g)].map(() => m.at))
  assert.ok(at.length > 40, `${at.length} went in`)
  const most = Math.max(...at.map((from) => at.filter((x) => x >= from && x < from + 60_000).length))
  assert.ok(most <= 20, `${most} in a minute`)
  // The two alone: three each.
  const pair = app.typed.filter((m) => m.to === 's0').flatMap((m) => [...m.text.matchAll(/<w\d+>/g)].map(() => m.at))
  assert.ok(Math.max(...pair.map((from) => pair.filter((x) => x >= from && x < from + 60_000).length)) <= 3)
  app.mail.keepMailForNextStart()
})
