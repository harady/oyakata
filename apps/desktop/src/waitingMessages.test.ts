import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initMobile, newPairing, startMobile, stopMobile, type MobileHooks } from './main/mobile.ts'
import { withoutMessage } from './renderer/src/chatDraft.ts'
import { MessagesFrom, messagesFrom, WAITED_MOST_MS } from './main/messagesFrom.ts'
import { takeLeftWaiting, WaitingMessages, type StoppedWhy } from './renderer/src/mobile/waitingMessages.ts'
import type { Delivery } from './renderer/src/mobile/messagesOnce.ts'

const MINUTE = 60_000
const settle = () => new Promise((r) => setTimeout(r, 5))

test('a message that waited goes only if nothing else was said since it was last seen', () => {
  let now = 1_000_000
  const from = new MessagesFrom(() => now)
  const may = (ago: number, seen = ago, asking = false) => from.mayGo('s', 'phone', ago, seen, asking)
  now += 60 * MINUTE
  assert.equal(may(5 * MINUTE), null)
  from.fromPhone('s', 'phone')
  from.submitted('s', 'phone')
  from.submitted('elsewhere', 'composer')
  assert.equal(may(5 * MINUTE), null, "the phone's own message is not another's")
  for (const source of ['composer', 'terminal', 'mail', 'schedule', undefined] as const) {
    const other = new MessagesFrom(() => now)
    now += 10 * MINUTE
    other.submitted('s', source)
    now += MINUTE
    assert.equal(other.mayGo('s', 'phone', 0, 2 * MINUTE, false), 'other', `${source}: before it was written, but not seen`)
    assert.equal(other.mayGo('s', 'phone', 0, MINUTE / 2, false), null, `${source}: seen`)
  }
  from.fromPhone('s', 'other phone')
  assert.equal(may(MINUTE), 'other')
  now += 2 * MINUTE
  assert.equal(may(MINUTE), null)
  assert.equal(may(MINUTE, MINUTE, true), 'asking')
  assert.equal(may(WAITED_MOST_MS + 1), 'late')
  assert.equal(from.mayGo('s', 'phone', MINUTE, 300 * MINUTE, false), 'unknown', 'last seen before the app started')
})

type Said = { go: true } | { go: false; why: StoppedWhy } | null

function phone(over: { can?: boolean; says?: Said[]; sends?: (Delivery | Promise<Delivery>)[]; store?: { kept: unknown; broken?: true } } = {}) {
  const store = over.store ?? { kept: undefined as unknown }
  const p = { connected: false, can: over.can ?? true, now: 1_000_000, sent: [] as string[], went: [] as string[], elsewhere: [] as string[], asked: [] as number[][], says: [...(over.says ?? [])], sends: [...(over.sends ?? [])], store }
  const list = new WaitingMessages({
    connected: () => p.connected,
    heardAt: () => 990_000,
    can: () => p.can,
    check: async (_s, ago, seen) => (p.asked.push([ago, seen]), p.says.length ? p.says.shift()! : { go: true }),
    send: async (_s, text) => (p.sent.push(text), p.sends.shift() ?? { answer: 'sent' }),
    went: (m) => p.went.push(m.text),
    wentElsewhere: (m) => p.elsewhere.push(m.text),
    load: () => store.kept,
    save: (all) => {
      if (!store.broken) store.kept = all ? JSON.parse(JSON.stringify(all)) : undefined
    },
    now: () => p.now,
  })
  const reach = async () => {
    p.connected = true
    list.runAll()
    await settle()
  }
  return Object.assign(p, { list, reach, shown: () => list.of('s').map((m) => `${m.text}: ${m.state}${m.why ? ` ${m.why}` : ''}`) })
}

test('messages written while away go in order once the computer is reached', async () => {
  const p = phone()
  assert.ok(p.list.waits('s'))
  p.list.add('s', 'One')
  p.list.add('s', 'Two')
  await settle()
  assert.deepEqual([p.sent, p.shown()], [[], ['One: waiting', 'Two: waiting']])
  p.now += MINUTE
  await p.reach()
  assert.deepEqual([p.sent, p.went, p.shown()], [['One', 'Two'], ['One', 'Two'], []])
  assert.deepEqual(p.asked[0], [MINUTE, MINUTE + 10_000], 'how long ago it was written, and the computer last heard from')
  assert.ok(!p.list.waits('s'))
  assert.equal(p.store.kept, undefined)
})

test('one that is stopped holds back those after it, until the person deals with it', async () => {
  const p = phone({ says: [{ go: false, why: 'other' }] })
  for (const text of ['One', 'Two', 'Three']) p.list.add('s', text)
  await p.reach()
  assert.deepEqual([p.sent, p.shown()], [[], ['One: stopped other', 'Two: waiting', 'Three: waiting']])
  assert.ok(p.list.waits('s'), 'one written now goes after them')
  await p.reach()
  assert.deepEqual(p.sent, [], 'reached again, it still waits for the person')
  await p.list.sendNow(p.list.of('s')[1]!)
  assert.deepEqual(p.sent, [], 'only the first can be sent')
  await p.list.sendNow(p.list.of('s')[0]!)
  await settle()
  assert.deepEqual(p.sent, ['One', 'Two', 'Three'])

  const q = phone({ says: [{ go: false, why: 'late' }] })
  for (const text of ['One', 'Two']) q.list.add('s', text)
  await q.reach()
  q.list.drop(q.list.of('s')[0]!)
  await settle()
  assert.deepEqual(q.sent, ['Two'], 'taken out, the next goes')
})

test('an app that cannot say so has nothing sent by itself', async () => {
  const p = phone({ can: false })
  p.list.add('s', 'One')
  await p.reach()
  assert.deepEqual([p.sent, p.asked, p.shown()], [[], [], ['One: stopped older']])
  p.sends = [{ answer: 'lost' }]
  await p.list.sendNow(p.list.of('s')[0]!)
  assert.deepEqual([p.sent, p.shown()], [['One'], ['One: stopped unsure']], 'its answer lost, it may have gone')
})

test('with the answer lost it is asked about, and not sent again', async () => {
  const p = phone({ sends: [{ answer: 'lost', open: 'id1' }] })
  p.list.add('s', 'One')
  p.list.add('s', 'Two')
  await p.reach()
  assert.deepEqual([p.sent, p.shown()], [['One'], ['One: asking', 'Two: waiting']])
  await p.reach()
  assert.deepEqual(p.sent, ['One'])
  assert.ok(!p.list.mayChange(p.list.of('s')[0]!))
  assert.ok(p.list.settled('id1', 'sent'))
  assert.ok(!p.list.settled('id1', 'sent'))
  await settle()
  assert.deepEqual(p.sent, ['One', 'Two'])

  const not = phone()
  not.connected = true
  not.list.add('s', 'One', { sentAs: 'id2' })
  await settle()
  assert.deepEqual(not.sent, [])
  not.list.settled('id2', 'not')
  await settle()
  assert.deepEqual(not.sent, ['One'], 'it had not gone: it goes now')

  const unsure = phone()
  unsure.connected = true
  unsure.list.add('s', 'One', { sentAs: 'id3' })
  unsure.list.settled('id3', 'unsure')
  await settle()
  assert.deepEqual([unsure.sent, unsure.shown()], [[], ['One: stopped unsure']])

  const told = phone()
  told.connected = true
  told.list.add('s', 'One', { unsure: true })
  await settle()
  assert.deepEqual([told.sent, told.shown()], [[], ['One: stopped unsure']])
})

test('no answer to whether it may go leaves it waiting; a failure stops it', async () => {
  const p = phone({ says: [null], sends: [{ answer: 'not' }] })
  p.list.add('s', 'One')
  await p.reach()
  assert.deepEqual([p.sent, p.shown()], [[], ['One: waiting']])
  await p.reach()
  assert.deepEqual([p.sent, p.shown()], [['One'], ['One: stopped failed']])
})

test('one being changed is not sent, and goes as it was changed', async () => {
  const p = phone()
  p.list.add('s', 'One')
  const m = p.list.of('s')[0]!
  const done = p.list.keepWhileChanging(m)
  await p.reach()
  assert.deepEqual(p.sent, [])
  assert.ok(!p.list.edit(m, '  '))
  assert.ok(p.list.edit(m, 'One, better'))
  done()
  await settle()
  assert.deepEqual(p.sent, ['One, better'])
})

test('a page opened again takes what waited, and the page it was written in does not send it', async () => {
  const store = { kept: undefined as unknown }
  const p = phone({ store })
  p.list.add('s', 'One')
  p.list.add('s', 'Two')
  p.list.add('t', 'Other')
  assert.deepEqual([...takeLeftWaiting({ load: () => store.kept, save: (all) => (store.kept = all ?? undefined) })], [['s', ['One', 'Two']], ['t', ['Other']]])
  await p.reach()
  assert.deepEqual([p.sent, p.shown()], [[], []])
  assert.equal(takeLeftWaiting({ load: () => store.kept, save: () => assert.fail('nothing to take') }).size, 0)

  let done = (_: Delivery) => {}
  const going = phone({ store, sends: [new Promise((r) => (done = r))] })
  going.list.add('s', 'Three')
  await going.reach()
  takeLeftWaiting({ load: () => store.kept, save: (all) => (store.kept = all ?? undefined) })
  done({ answer: 'sent' })
  await settle()
  assert.deepEqual([going.elsewhere, going.went], [['Three'], []], 'on its way then, it is taken out of the box it was put in')
})

test('two pages keep theirs apart, and a storage that takes nothing loses none', async () => {
  const store = { kept: undefined as unknown }
  const [a, b] = [phone({ store }), phone({ store })]
  a.list.add('s', 'From a')
  b.list.add('s', 'From b')
  await a.reach()
  await b.reach()
  assert.deepEqual([a.sent, b.sent, store.kept], [['From a'], ['From b'], undefined])
  const p = phone({ store: { kept: undefined, broken: true } })
  p.list.add('s', 'One')
  await p.reach()
  assert.deepEqual(p.sent, ['One'])
})

test('the phone leaving the computer, nothing of them is kept', async () => {
  const p = phone()
  p.list.add('s', 'One')
  p.list.forget()
  await p.reach()
  assert.deepEqual([p.sent, p.shown(), p.store.kept], [[], [], undefined])
})

test('a message found to have gone is taken out of the draft it was put in, and nothing else is', () => {
  assert.equal(withoutMessage('One', 'One'), '')
  assert.equal(withoutMessage('One\n\nTwo\n\nThree', 'One'), 'Two\n\nThree')
  assert.equal(withoutMessage('One\n\nTwo\n\nThree', 'Two'), 'One\n\nThree')
  assert.equal(withoutMessage('One\n\nTwo\n\nThree', 'Three'), 'One\n\nTwo')
  assert.equal(withoutMessage('One more', 'One'), null)
  assert.equal(withoutMessage('One', ' '), null)
})

test('the computer says whether one may go, to a paired phone', async (t) => {
  // The clock stands still but where it is moved on here: how long the requests take is not looked at.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-waits-'))
  let asking = false
  initMobile({
    userData: dir,
    pageDir: dir,
    onDevices: () => {},
    snapshot: () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } }),
    hooks: { act: async () => true, asksPerson: () => asking } as unknown as MobileHooks,
    testTailscale: { installed: false },
  })
  const { port } = await startMobile(0)
  t.after(async () => {
    stopMobile()
    await rm(dir, { recursive: true, force: true })
  })
  const pair = async () => ((await (await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: newPairing()!.code, name: 'Test phone' }) })).json()) as { token: string }).token
  const [phone, other] = [await pair(), await pair()]
  const ask = async (path: string, body: unknown, token = phone) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    return res.ok ? await res.json() : res.status
  }
  const may = (token = phone) => ask('/api/message-waited', { session: 's_waits', ago: 0, seen: 0 }, token)
  t.mock.timers.tick(5)
  assert.deepEqual(await may(), { go: true })
  asking = true
  assert.deepEqual(await may(), { go: false, why: 'asking' })
  asking = false
  t.mock.timers.tick(2500)
  await ask('/api/act', { session: 's_waits', act: { kind: 'message', text: 'Mine' } })
  const seen = { session: 's_waits', ago: 0, seen: 2000 }
  assert.deepEqual([await ask('/api/message-waited', seen), await ask('/api/message-waited', seen, other)], [{ go: true }, { go: false, why: 'other' }])
  messagesFrom.submitted('s_waits', 'composer')
  assert.deepEqual(await ask('/api/message-waited', seen), { go: false, why: 'other' })
  for (const bad of [{}, { session: 's', ago: -1, seen: 0 }, { session: 's', ago: 0 }]) assert.equal(await ask('/api/message-waited', bad), 400)
  assert.equal(await ask('/api/message-waited', seen, 'wrong'), 401)
})
