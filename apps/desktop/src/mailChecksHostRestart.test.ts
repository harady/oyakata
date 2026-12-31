// A message given to a session in the middle of its turn is checked for in its conversation when
// it ends without finishing that turn (src/main/sessionMail.ts). Ending with the session host, to
// start again, is such an end: the check is not dropped, and its sender is told if it was not read.

import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import type { AppState, SessionStatus } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const realTimeout = globalThis.setTimeout

const dir = mkdtempSync(join(tmpdir(), 'oyakata-mail-host-restart-'))
after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
const projects = join(dir, 'claude', 'projects', 'p')
mkdirSync(projects, { recursive: true })
loadAsBuilt({ electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`, './telemetry': 'export const countUsage = () => {}' })

type Mail = typeof import('./main/sessionMail.ts')
let runs = 0
const conversations = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']

async function started(t: TestContext, name: string, conversation: string) {
  const transcript = join(projects, `${conversation}.jsonl`)
  writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: 'start' } }) + '\n')
  const mail = (await import(`./main/sessionMail.ts?run=${++runs}`)) as Mail
  const sessions = [
    { id: 'a', title: 'a', vendor: 'claude', cwd: dir, launch: { permission: 'acceptEdits' } },
    { id: 'b', title: 'b', vendor: 'claude', cwd: dir, vendorSessionId: conversation, launch: { permission: 'acceptEdits' } },
  ]
  const status = new Map<string, SessionStatus>([['a', 'working'], ['b', 'working']])
  const typed: { to: string; text: string }[] = []
  const lost: string[] = []
  mail.startSessionMail({
    taskPromptLost: (id) => lost.push(id),
    state: () => ({ sessions, workbenches: [] }) as unknown as AppState,
    status: (id) => status.get(id),
    agentEnded: () => false,
    archiveBlock: () => null,
    delegated: () => {},
    midTurn: () => true,
    steer: async (to, text) => { typed.push({ to, text }); return 'taken' },
    type: async (to, text) => { typed.push({ to, text }); return true },
  }, join(dir, `${name}.json`))
  await mail.restoreHeldMail()
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      t.mock.timers.tick(1000)
      for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
    }
  }
  /** The host restarted under b: it ended, and started again. */
  const hostRestarted = async () => {
    mail.mailHostRestarting(['b'])
    mail.mailStatusChanged('b', 'exited')
    mail.mailSessionStopped('b')
    mail.mailHostRestarted()
    // Reading the conversation is the file system's, not the clock's: given the while it takes.
    for (let i = 0; i < 20; i++) {
      await pass(1)
      await new Promise((done) => realTimeout(done, 10))
    }
  }
  const told = () => typed.filter((m) => m.to === 'a' && /seems to have ended before reading your message/.test(m.text))
  return { mail, status, typed, lost, transcript, pass, hostRestarted, told }
}

test('task prompts survive an exit just before the host stops, but not an isolated exit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const { mail, status, typed, lost, pass } = await started(t, 'early', conversations[0]!)
  for (const id of ['a', 'b']) {
    assert.ok(mail.holdTaskPrompt({ id, name: 'Daily', vendor: 'claude', cwd: dir, prompt: 'check ' + id }, id))
    mail.mailMayEndWithHost(id, 1000)
    status.delete(id)
    mail.mailStatusChanged(id, 'exited')
    mail.mailSessionStopped(id)
  }
  t.mock.timers.tick(70)
  mail.mailHostRestarting(['b'])
  mail.mailHostRestarted()
  await pass(2)
  assert.deepEqual(mail.heldTaskPrompts().map((m) => m.sessionId), ['b'])
  assert.deepEqual(lost, ['a'])
  assert.equal(typed.length, 0)
  status.set('b', 'waiting')
  mail.mailStatusChanged('b', 'waiting')
  await pass(2)
  assert.deepEqual(typed.map((m) => m.to), ['b'])
  assert.deepEqual(mail.heldTaskPrompts(), [])
  mail.keepMailForNextStart()
})

test('a message given mid-turn and never read before the host restarted: its sender is told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const app = await started(t, 'unread', conversations[0]!)
  assert.match((await app.mail.sessionsCommand('a', { kind: 'session-send', to: 'b', message: '<m1>' })).message, /^Sent to "b", into the turn/)
  await app.pass(1)
  await app.hostRestarted()
  assert.equal(app.told().length, 1)
  app.mail.keepMailForNextStart()
})

test('one read before the host restarted: nobody is told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const app = await started(t, 'read', conversations[1]!)
  await app.mail.sessionsCommand('a', { kind: 'session-send', to: 'b', message: '<m1>' })
  await app.pass(1)
  const given = app.typed.find((m) => m.to === 'b')!.text
  appendFileSync(app.transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: given } }) + '\n')
  await app.hostRestarted()
  assert.equal(app.told().length, 0)
  app.mail.keepMailForNextStart()
})
