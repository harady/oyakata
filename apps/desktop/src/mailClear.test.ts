// `session send --clear` (src/main/sessionMail.ts): a conversation is cleared only while nothing in
// it would be lost, looked at again right before /clear; what else reaches it goes first, and the
// clear is then given up.

import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import type { AppState, SessionStatus } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-mail-clear-'))
after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
loadAsBuilt({ electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`, './telemetry': 'export const countUsage = () => {}' })

type Mail = typeof import('./main/sessionMail.ts')
let runs = 0
/** The app started, with `target` at rest in a conversation of agents' messages alone. */
async function started(t: TestContext, vendor = 'claude', file?: string, conversation?: string) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const mail = (await import(`./main/sessionMail.ts?run=${++runs}`)) as Mail
  const sessions = ['a', 'b', 'target'].map((id) => ({ id, title: id, vendor: id === 'target' ? vendor : 'claude', ...(vendor === 'codex' && id === 'target' ? { view: 'chat', chatOnly: true } : {}), cwd: dir, vendorSessionId: `conversation-${id}`, launch: { permission: 'acceptEdits' } }))
  // As it is after the app starts again, its chat begun anew.
  if (conversation) sessions.find((s) => s.id === 'target')!.vendorSessionId = conversation
  const status = new Map<string, SessionStatus>([['a', 'waiting'], ['b', 'waiting'], ['target', 'waiting']])
  const typed: { to: string; text: string }[] = []
  /** What the app knows of the target, as the test has it change. */
  const knows = { personAt: 0, plans: false as boolean | undefined, asked: false, whileAsked: () => {} }
  const startedByAgent: string[] = []
  const box = { free: true, begins: true }
  const codex = { before: { permission: 'workspace-write', network: false } as { permission: string; network: boolean } | 'background', opened: conversation ? { threadId: conversation, permission: 'full-access', network: true } : { threadId: 'conversation-target', permission: 'workspace-write', network: false } }
  mail.startSessionMail({
    state: () => ({ sessions, workbenches: [] }) as unknown as AppState,
    status: (id) => status.get(id),
    agentEnded: () => false,
    archiveBlock: () => null,
    delegated: () => {},
    midTurn: () => false,
    type: async (to, text) => { typed.push({ to, text }); return true },
    command: async (to, text) => { typed.push({ to, text }); return true },
    clearable: async () => { knows.whileAsked(); return box.free },
    codexClearable: async () => codex.before,
    codexOpenedNow: () => codex.opened,
    newConversation: async (to) => { typed.push({ to, text: '/new' }); return box.begins },
    plansLater: () => knows.plans,
    askedPerson: () => knows.asked,
    personAt: () => knows.personAt,
    startedByAgent: (id) => void startedByAgent.push(id),
  }, file ?? join(dir, `${runs}.json`))
  const kept = file ?? join(dir, `${runs}.json`)
  // Its sessions ran on over the app's going, where it read back what was held.
  await mail.restoreHeldMail(file ? sessions.map((s) => s.id) : undefined)
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      t.mock.timers.tick(1000)
      // What it writes and reads meanwhile is real: given time to finish on a slow machine too.
      for (let i = 0; i < 5; i++) {
        await new Promise((done) => setImmediate(done))
        await stat(dir)
      }
    }
  }
  /** The time each message sent lets go on, also where a test does not wait for its answer. */
  const going: Promise<void>[] = []
  const send = async (by: string, message: string, clear = false) => {
    const reply = mail.sessionsCommand(by, { kind: 'session-send', to: 'target', message, ...(clear ? { clear: true as const } : {}) })
    // The answer may wait on the files written meanwhile: time goes on until it is there.
    let answered = false
    void reply.finally(() => (answered = true))
    const time = (async () => {
      await pass(8)
      for (let more = 0; more < 8 && !answered; more++) await pass(1)
    })()
    going.push(time)
    await time
    return reply
  }
  /** Lets the time of every message sent and what is being written to disk finish, so that nothing of this test runs after it. */
  const written = async () => {
    await Promise.all(going)
    for (let i = 0; i < 20; i++) await stat(dir)
  }
  const to = (id: string) => typed.filter((m) => m.to === id).map((m) => m.text)
  const got = (id: string, words: string) => to(id).filter((text) => text.includes(words)).length
  return { mail, status, knows, pass, send, to, got, startedByAgent, box, codex, written, kept }
}

test('a conversation a person typed in within a day is not cleared', async (t) => {
  const app = await started(t)
  app.knows.personAt = Date.now() - 23 * 3_600_000
  const reply = await app.send('a', '<work>', true)
  assert.equal(reply.ok, false)
  assert.match(reply.message, /in the last 24 hours/)
  assert.deepEqual(app.to('target'), [])
  app.mail.keepMailForNextStart()
})

test('what happens while the window is asked is seen before /clear', async (t) => {
  for (const change of ['person', 'asked'] as const) {
    const app = await started(t)
    app.status.set('target', 'working')
    assert.equal((await app.send('a', '<work>', true)).ok, true)
    app.knows.whileAsked = () => { if (change === 'person') app.knows.personAt = Date.now(); else app.knows.asked = true }
    app.status.set('target', 'waiting')
    app.mail.mailStatusChanged('target', 'waiting')
    await app.pass(10)
    assert.deepEqual(app.to('target'), [], change)
    if (change === 'person') assert.equal(app.got('a', 'was not cleared and your message was not delivered'), 1)
    app.mail.keepMailForNextStart()
    t.mock.timers.reset()
  }
})

test('another message goes first and the clear is given up', async (t) => {
  const app = await started(t)
  app.status.set('target', 'working')
  await app.send('a', '<work>', true)
  await app.send('b', '<news>')
  app.status.set('target', 'waiting')
  app.mail.mailStatusChanged('target', 'waiting')
  await app.pass(40)
  assert.equal(app.got('target', '<news>'), 1)
  assert.equal(app.got('target', '/clear'), 0)
  assert.equal(app.got('target', '<work>'), 0)
  assert.equal(app.got('a', 'was not cleared and your message was not delivered'), 1)
  app.mail.keepMailForNextStart()
})

test('of two asking to clear, the first alone is taken', async (t) => {
  const app = await started(t)
  app.status.set('target', 'working')
  assert.equal((await app.send('a', '<first>', true)).ok, true)
  const second = await app.send('b', '<second>', true)
  assert.equal(second.ok, false)
  assert.match(second.message, /something else is on its way/)
  app.mail.keepMailForNextStart()
})

test('not knowing whether it planned to wake up, it is not cleared until it says', async (t) => {
  const app = await started(t)
  app.knows.plans = undefined
  const before = await app.send('a', '<work>', true)
  assert.equal(before.ok, false)
  assert.match(before.message, /since Oyakata started/)
  app.knows.plans = false
  const reply = app.send('a', '<work>', true)
  for (let i = 0; i < 40 && !app.to('target').length; i++) await app.pass(1)
  assert.deepEqual(app.to('target'), ['/clear'])
  app.mail.mailCleared('target')
  await app.pass(10)
  assert.equal((await reply).ok, true)
  assert.equal(app.got('target', '<work>'), 1)
  app.mail.keepMailForNextStart()
})

test('a person’s words from more than a day ago do not keep it', async (t) => {
  const app = await started(t)
  app.knows.personAt = Date.now() - 25 * 3_600_000
  const reply = app.send('a', '<work>', true)
  for (let i = 0; i < 40 && !app.to('target').length; i++) await app.pass(1)
  assert.deepEqual(app.to('target'), ['/clear'])
  app.mail.mailCleared('target')
  await app.pass(10)
  assert.equal((await reply).ok, true)
  assert.equal(app.got('target', '<work>'), 1)
  app.mail.keepMailForNextStart()
})

test('a session another agent starts, with a first message or none, is known as its start', async (t) => {
  const app = await started(t)
  app.mail.sessionStarted('new', 'a', { agent: 'claude' })
  app.mail.sessionStarted('tasked', 'a', { agent: 'claude', message: 'go' })
  app.mail.sessionStarted('left', 'a', { agent: 'claude', callerEnded: true })
  assert.deepEqual(app.startedByAgent, ['new', 'tasked'])
  app.mail.keepMailForNextStart()
})

for (const [what, why] of [['item', /asked the person/], ['background', /in the background/], ['draft', /not sent/]] as const) {
  test(`nor is one cleared that is held back by: ${what}`, async (t) => {
    const app = await started(t)
    if (what === 'item') app.knows.asked = true
    if (what === 'background') app.status.set('target', 'background')
    if (what === 'draft') app.box.free = false
    const reply = await app.send('a', '<work>', true)
    assert.equal(reply.ok, false, what)
    assert.match(reply.message, why)
    assert.deepEqual(app.to('target'), [], what)
    app.mail.keepMailForNextStart()
    await app.written()
  })
}

for (const [permission, goes] of [['read-only', true], ['workspace-write', true], ['full-access', false], [undefined, false]] as const) {
  test(`a Codex chat begun anew with ${permission ?? 'no permission it says'} is ${goes ? '' : 'not '}sent to`, async (t) => {
    const app = await started(t, 'codex')
    const reply = app.send('a', '<work>', true)
    for (let i = 0; i < 40 && !app.to('target').length; i++) await app.pass(1)
    assert.deepEqual(app.to('target'), ['/new'])
    app.codex.opened = { threadId: 'next', permission: permission!, network: false }
    await app.pass(10)
    assert.equal(app.got('target', '<work>'), goes ? 1 : 0, String(permission))
    await reply
    if (!goes) assert.equal(app.got('a', 'no more permission than before'), 1)
    app.mail.keepMailForNextStart()
    await app.written()
  })
}

for (const [before, why] of [['background', /in the background/], [{ permission: 'custom', network: false }, /permission it runs with/]] as const) {
  test(`a Codex chat is left as it is where: ${typeof before === 'string' ? before : 'its permission cannot be read'}`, async (t) => {
    const app = await started(t, 'codex')
    app.codex.before = before
    const reply = await app.send('a', '<work>', true)
    assert.equal(reply.ok, false)
    assert.match(reply.message, why)
    assert.deepEqual(app.to('target'), [])
    app.mail.keepMailForNextStart()
    await app.written()
  })
}

test('a Codex chat that no longer has its old conversation is not sent to on the app’s word alone', async (t) => {
  const app = await started(t, 'codex')
  void app.send('a', '<work>', true)
  for (let i = 0; i < 40 && !app.to('target').length; i++) await app.pass(1)
  assert.deepEqual(app.to('target'), ['/new'])
  app.mail.keepMailForNextStart()
  await app.written()
  t.mock.timers.reset()
  // The app starts again before the new conversation was seen: it comes back able to do more.
  const again = await started(t, 'codex', app.kept, 'next')
  again.mail.mailStatusChanged('target', 'waiting')
  await again.pass(40)
  assert.equal(again.got('target', '<work>'), 0)
  assert.equal(again.got('a', 'no more permission than before'), 1)
  again.mail.keepMailForNextStart()
  await again.written()
})

test('what came to run in a Codex chat while the window was asked keeps it', async (t) => {
  const app = await started(t, 'codex')
  app.status.set('target', 'working')
  assert.equal((await app.send('a', '<work>', true)).ok, true)
  app.knows.whileAsked = () => (app.codex.before = 'background')
  app.status.set('target', 'waiting')
  app.mail.mailStatusChanged('target', 'waiting')
  await app.pass(10)
  assert.deepEqual(app.to('target'), [])
  app.mail.keepMailForNextStart()
  await app.written()
})

test('a Codex chat that would not begin anew is given what comes next, and then not begun anew', async (t) => {
  const app = await started(t, 'codex')
  app.box.begins = false
  void app.send('a', '<work>', true)
  for (let i = 0; i < 40 && !app.to('target').length; i++) await app.pass(1)
  app.box.begins = true
  // At work before it is asked again, so that the other message is waiting with it.
  app.status.set('target', 'working')
  await app.send('b', '<news>')
  app.status.set('target', 'waiting')
  app.mail.mailStatusChanged('target', 'waiting')
  await app.pass(60)
  assert.equal(app.got('target', '<news>'), 1)
  assert.equal(app.got('target', '/new'), 1)
  assert.equal(app.got('target', '<work>'), 0)
  assert.equal(app.got('a', 'was not cleared and your message was not delivered'), 1)
  app.mail.keepMailForNextStart()
  await app.written()
})
