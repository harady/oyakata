// A phone's message goes once, whatever becomes of its answer: what the computer remembers, what the
// phone asks, and the two together, also with one of them from before messages had an ID.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, newPairing, removeMobileDevice, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'
import { PhoneMessagesOnce, REMEMBERED_MOST, REMEMBERED_MS } from './main/phoneMessagesOnce.ts'
import { ASK_AT_ONCE_MS, MessagesOnce, type MessageAnswer, type OpenMessage } from './renderer/src/mobile/messagesOnce.ts'

const id = (n: number) => n.toString(16).padStart(32, '0')
const MINUTE = 60_000

test('the computer does each message once, and tells what became of it', async () => {
  let now = 1_000_000_000
  const once = new PhoneMessagesOnce(() => now)
  now += 10 * MINUTE
  let sent = 0
  let finish = (_ok: boolean | 'unsure') => {}
  const how = () => (sent++, new Promise<boolean | 'unsure'>((r) => (finish = r)))
  const first = once.send('phone', id(1), 's', how)
  const again = once.send('phone', id(1), 's', how)
  const asked = once.settle('phone', id(1), 's', 0, 0)
  finish(true)
  assert.deepEqual(await Promise.all([first, again, asked]), ['sent', 'sent', 'sent'])
  assert.equal(sent, 1)
  // The same ID from another phone is another message; for another session it is a mistake.
  assert.equal(await once.send('other phone', id(1), 's', async () => (sent++, true)), 'sent')
  assert.equal(await once.send('phone', id(1), 'another', async () => (sent++, true)), 'not')
  assert.equal(sent, 2)
  assert.equal(await once.send('phone', id(2), 's', async () => 'unsure'), 'unsure')
  assert.equal(await once.send('phone', id(3), 's', async () => { throw new Error('gone') }), 'unsure')
})

test('one asked about before it came is not taken when it comes', async () => {
  let now = 1_000_000_000
  const once = new PhoneMessagesOnce(() => now)
  now += 10 * MINUTE
  assert.equal(await once.settle('phone', id(1), 's', 5_000, 0), 'not')
  assert.equal(await once.send('phone', id(1), 's', () => assert.fail('sent')), 'not')
})

test('of what it cannot know, it says so', async () => {
  let now = 1_000_000_000
  const once = new PhoneMessagesOnce(() => now)
  now += 10 * MINUTE
  assert.equal(await once.settle('phone', id(1), 's', 11 * MINUTE, 0), 'unsure', 'from before the app was started')
  assert.equal(await once.settle('phone', id(2), 's', 2 * MINUTE, now - MINUTE), 'unsure', 'from before the phone was paired')
})

test('what is remembered has a limit, for each phone and in time', async () => {
  let now = 1_000_000_000
  const once = new PhoneMessagesOnce(() => now)
  now += 10 * MINUTE
  let end = (_ok: boolean) => {}
  const going = once.send('phone', id(9999), 's', () => new Promise((r) => (end = r)))
  for (let i = 0; i < REMEMBERED_MOST + 50; i++) {
    now += 1000
    await once.send('phone', id(i), 's', async () => true)
  }
  await once.send('other phone', id(1), 's', async () => true)
  assert.ok(once.count('phone') <= REMEMBERED_MOST + 1, String(once.count('phone')))
  assert.equal(once.count('other phone'), 1)
  assert.equal(await once.settle('phone', id(0), 's', (REMEMBERED_MOST + 50) * 1000, 0), 'unsure', 'one let go is not said to have failed')
  end(true)
  assert.equal(await going, 'sent')
  assert.equal(await once.settle('phone', id(9999), 's', 0, 0), 'sent', 'one still going is not let go')
  now += REMEMBERED_MS + MINUTE
  await once.send('phone', id(5000), 's', async () => true)
  assert.equal(once.count('phone'), 1)
  once.removed('phone')
  assert.equal(once.count('phone'), 0)
})

/** The phone's side, with a computer whose answers can be lost. */
function phoneSide(over: { can?: boolean; send?: MessageAnswer[]; settle?: (MessageAnswer | Promise<MessageAnswer>)[]; kept?: OpenMessage[] }) {
  const sends: { text: string; id?: string }[] = []
  const arrived: string[] = []
  const settled: string[] = []
  let kept: unknown = over.kept
  const answers = { send: [...(over.send ?? [])], settle: [...(over.settle ?? [])] }
  const messages = new MessagesOnce({
    can: () => over.can ?? true,
    send: async (_session, text, _photos, id) => (sends.push({ text, ...(id ? { id } : {}) }), answers.send.shift() ?? 'sent'),
    settle: async (m) => (settled.push(m.id), answers.settle.shift() ?? 'lost'),
    load: () => kept,
    save: (open) => (kept = JSON.parse(JSON.stringify(open))),
    settled: () => false,
    arrived: (m) => arrived.push(m.text),
  })
  return { messages, sends, arrived, settled, answers, kept: () => kept as OpenMessage[] }
}

test('with the answer lost, the phone asks and does not send again', async () => {
  const went = phoneSide({ send: ['lost'], settle: ['sent'] })
  assert.equal(await went.messages.send('s', 'Go on'), true)
  assert.equal(went.sends.length, 1)
  assert.match(went.sends[0]!.id!, /^[a-f0-9]{32}$/)
  assert.deepEqual([went.arrived, went.kept()], [[], []])
  const did = phoneSide({ send: ['lost'], settle: ['not'] })
  assert.equal(await did.messages.send('s', 'Go on'), false)
  assert.deepEqual(did.kept(), [])
})

test('given back while the computer is away, it is asked about once it is reached', async () => {
  const p = phoneSide({ send: ['lost'], settle: ['lost', 'lost', 'sent'] })
  assert.equal(await p.messages.send('s', 'Go on'), false)
  assert.equal(p.kept().length, 1)
  await p.messages.reached()
  assert.deepEqual(p.arrived, [])
  await p.messages.reached()
  assert.deepEqual([p.arrived, p.kept()], [['Go on'], []])
})

test('the phone leaving the computer, nothing is kept of its messages', async () => {
  const p = phoneSide({ send: ['lost'], settle: ['lost', 'sent'] })
  await p.messages.send('s', 'Go on')
  p.messages.forget()
  assert.deepEqual(p.kept(), [])
  await p.messages.reached()
  assert.deepEqual([p.settled.length, p.arrived], [1, []])
})

test('sent again from the box, one that had gone is not sent twice', async () => {
  const p = phoneSide({ send: ['lost'], settle: ['lost', 'sent'] })
  assert.equal(await p.messages.send('s', 'Go on'), false)
  assert.equal(await p.messages.send('s', 'Go on'), true)
  assert.equal(p.sends.length, 1)
  // Said once more on purpose, it goes.
  assert.equal(await p.messages.send('s', 'Go on'), true)
  assert.equal(p.sends.length, 2)
  // Other words go after it, and with the computer still away nothing does.
  const q = phoneSide({ send: ['lost'], settle: ['lost', 'lost', 'sent'] })
  await q.messages.send('s', 'Go on')
  assert.equal(await q.messages.send('s', 'Stop'), false)
  assert.equal(await q.messages.send('s', 'Stop'), true)
  assert.deepEqual(q.sends.map((s) => s.text), ['Go on', 'Stop'])
})

test('an answer that comes late is taken as it comes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let say = (_a: MessageAnswer) => {}
  const p = phoneSide({ send: ['lost'], settle: [new Promise((r) => (say = r))] })
  const sending = p.messages.send('s', 'Go on')
  for (let i = 0; i < 10; i++) await Promise.resolve()
  t.mock.timers.tick(ASK_AT_ONCE_MS)
  assert.equal(await sending, false)
  say('sent')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([p.arrived, p.kept(), p.settled.length], [['Go on'], [], 1])
})

test('what was open is asked about by a page opened again', async () => {
  const p = phoneSide({ settle: ['sent'], kept: [{ id: id(7), sessionId: 's', text: 'Go on', photos: [], at: 1 }] })
  await p.messages.reached()
  assert.deepEqual([p.arrived, p.settled, p.kept()], [['Go on'], [id(7)], []])
})

test('with an older app, the phone sends as it did, with no ID and no question', async () => {
  const p = phoneSide({ can: false, send: ['lost', 'sent'] })
  assert.equal(await p.messages.send('s', 'Go on'), false)
  await p.messages.reached()
  assert.equal(await p.messages.send('s', 'Go on'), true)
  assert.deepEqual([p.sends, p.settled], [[{ text: 'Go on' }, { text: 'Go on' }], []])
})

test('the computer takes messages with an ID and, from an older page, without', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-once-'))
  const acts: string[] = []
  let answer: boolean | 'unsure' = true
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    hooks: { act: async (session: string, act: { text?: string }) => (acts.push(`${session}: ${act.text}`), answer) } as unknown as MobileHooks,
    testTailscale: { installed: false },
  })
  const { port } = await startMobile(0)
  t.after(async () => {
    stopMobile()
    await rm(dir, { recursive: true, force: true })
  })
  const pair = async () => (await (await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: newPairing()!.code, name: 'Test phone' }) })).json()) as { token: string; device: string }
  const [phone, other] = [await pair(), await pair()]
  const ask = async (path: string, body: unknown, token = phone.token) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    return res.ok ? await res.json() : res.status
  }
  const message = (text: string, more = {}) => ({ session: 's_1', act: { kind: 'message', text }, ...more })
  // An older page: each comes as it is, the same words twice too.
  assert.deepEqual([await ask('/api/act', message('old')), await ask('/api/act', message('old'))], [{ ok: true }, { ok: true }])
  assert.deepEqual([await ask('/api/act', message('new', { id: id(1) })), await ask('/api/act', message('new', { id: id(1) }))], [{ ok: true }, { ok: true }])
  assert.deepEqual(await ask('/api/act', message('new', { id: id(1) }), other.token), { ok: true })
  assert.deepEqual(acts, ['s_1: old', 's_1: old', 's_1: new', 's_1: new'])
  assert.deepEqual(await ask('/api/message-settle', { session: 's_1', id: id(1), ago: 10 }), { outcome: 'sent' })
  answer = 'unsure'
  assert.deepEqual(await ask('/api/act', message('maybe', { id: id(2) })), { ok: false, unsure: true })
  assert.deepEqual(await ask('/api/message-settle', { session: 's_1', id: id(2), ago: 10 }), { outcome: 'unsure' })
  for (const bad of ['', 'x'.repeat(32), 5, null]) assert.equal(await ask('/api/act', message('bad', { id: bad })), 400)
  assert.equal(await ask('/api/act', { session: 's_1', act: { kind: 'escape' }, id: id(3) }), 400)
  for (const bad of [-1, 'x', undefined]) assert.equal(await ask('/api/message-settle', { session: 's_1', id: id(4), ago: bad }), 400)
  removeMobileDevice(phone.device)
  assert.equal(await ask('/api/message-settle', { session: 's_1', id: id(1), ago: 10 }), 401)
})
