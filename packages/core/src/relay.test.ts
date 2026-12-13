import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fromBase64Url,
  newRelayKeyPair,
  parseRelayEnvelope,
  parseRelayInvite,
  parseRelayMessage,
  relayIdOk,
  relayInviteUrl,
  relayPcAccept,
  relayPhoneHello,
  relayRandomId,
  toBase64Url,
} from './relay.ts'

const bytes = (s: string) => new TextEncoder().encode(s)
const words = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null)

async function meet() {
  const pc = await newRelayKeyPair()
  const pcId = relayRandomId()
  const phone = await relayPhoneHello({ pcId, key: pc.publicKey })
  const accepted = await relayPcAccept(pc.privateKey, pcId, phone.hello)
  assert.ok(accepted)
  const channel = await phone.finish(accepted.reply)
  assert.ok(channel)
  return { pc, pcId, phone: channel, computer: accepted.channel }
}

test('a phone and its computer meet and read each other, both ways and in turn', async () => {
  const { phone, computer } = await meet()
  assert.equal(words(await computer.open(await phone.seal(bytes('first')))), 'first')
  assert.equal(words(await computer.open(await phone.seal(bytes('second')))), 'second')
  assert.equal(words(await phone.open(await computer.seal(bytes('answer')))), 'answer')
})

test('what goes through cannot be read without the keys, and the same words seal differently each time', async () => {
  const { phone } = await meet()
  const a = await phone.seal(bytes('the same words'))
  const b = await phone.seal(bytes('the same words'))
  assert.notDeepEqual(a, b)
  assert.ok(!words(a)?.includes('the same words'))
})

test('a frame dropped, repeated, reordered or changed on the way does not open, and nothing after it does', async () => {
  const { phone, computer } = await meet()
  const one = await phone.seal(bytes('one'))
  const two = await phone.seal(bytes('two'))
  assert.equal(await computer.open(two), null)
  assert.equal(await computer.open(one), null)

  const again = await meet()
  const first = await again.phone.seal(bytes('one'))
  assert.equal(words(await again.computer.open(first)), 'one')
  assert.equal(await again.computer.open(first), null)

  const third = await meet()
  const changed = await third.phone.seal(bytes('one'))
  changed[0] = (changed[0] ?? 0) ^ 1
  assert.equal(await third.computer.open(changed), null)
})

test('a phone given another key than its computer\'s cannot read the computer, so the relay cannot stand in for it', async () => {
  const real = await newRelayKeyPair()
  const other = await newRelayKeyPair()
  const pcId = relayRandomId()
  // The relay answers the hello with keys of its own, as if it were the computer.
  const phone = await relayPhoneHello({ pcId, key: real.publicKey })
  const fake = await relayPcAccept(other.privateKey, pcId, phone.hello)
  assert.ok(fake)
  const channel = await phone.finish(fake.reply)
  assert.ok(channel)
  const fromPhone = await channel.seal(bytes('hi'))
  assert.equal(await channel.open(await fake.channel.seal(bytes('hi'))), null)
  assert.equal(await fake.channel.open(fromPhone), null)
  // Once a frame did not open, the channel is over: nothing more is sealed on it.
  await assert.rejects(channel.seal(bytes('more')))
})

test('frames sealed and opened all at once, without waiting for the one before, come out whole and in order', async () => {
  const { phone, computer } = await meet()
  const parts = Array.from({ length: 20 }, (_, i) => `part ${i}`)
  const sealed = await Promise.all(parts.map((p) => phone.seal(bytes(p))))
  const opened = await Promise.all(sealed.map((f) => computer.open(f)))
  assert.deepEqual(opened.map(words), parts)
  // The same the other way, with seals and opens asked for in between each other.
  const back = parts.map((p) => computer.seal(bytes(p)).then((f) => phone.open(f)))
  assert.deepEqual((await Promise.all(back)).map(words), parts)
})

test('a hello or a reply that is not a key is turned down', async () => {
  const pc = await newRelayKeyPair()
  const pcId = relayRandomId()
  assert.equal(await relayPcAccept(pc.privateKey, pcId, new Uint8Array(31)), null)
  const phone = await relayPhoneHello({ pcId, key: pc.publicKey })
  assert.equal(await phone.finish(new Uint8Array(5)), null)
})

test('the requests and answers inside are read back as sent, and nothing else is', async () => {
  const { phone, computer } = await meet()
  const ask = { id: 1, m: 'POST' as const, p: '/api/act', h: { authorization: 'Bearer t' }, b: '{"a":1}' }
  assert.deepEqual(await computer.openJson(await phone.sealJson(ask)), ask)
  assert.deepEqual(await phone.openJson(await computer.sealJson({ id: 1, s: 200, h: { 'content-type': 'application/json' } })), { id: 1, s: 200, h: { 'content-type': 'application/json' } })
  assert.deepEqual(parseRelayMessage('{"id":1,"b":"x"}'), { id: 1, b: 'x' })
  assert.deepEqual(parseRelayMessage('{"id":1,"end":true}'), { id: 1, end: true })
  assert.deepEqual(parseRelayMessage('{"id":1,"abort":true}'), { id: 1, abort: true })
  // Only the phone's paths, a number for an id, and headers that are words.
  assert.equal(parseRelayMessage('{"id":1,"m":"GET","p":"/index.html"}'), null)
  assert.equal(parseRelayMessage('{"id":1,"m":"DELETE","p":"/api/x"}'), null)
  // A request of another kind is turned down, not read as a part of an answer.
  assert.equal(parseRelayMessage('{"id":1,"m":"PUT","p":"/api/act","b":"x"}'), null)
  // No stepping out of /api/, plain, escaped or with a backslash.
  for (const p of ['/api/../x', '/api/./x', '/api/%2e%2e/x', '/api/%2E%2E/x', '/api/a%2f..%2fx', '/api\\..\\x', '/api/a%5c..', '/api/%zz']) {
    assert.equal(parseRelayMessage(JSON.stringify({ id: 1, m: 'GET', p })), null, p)
  }
  assert.ok(parseRelayMessage('{"id":1,"m":"GET","p":"/api/chat?session=a&from=0"}'))
  assert.equal(parseRelayMessage('{"id":"1","end":true}'), null)
  assert.equal(parseRelayMessage('{"id":1,"m":"GET","p":"/api/x","h":{"a":1}}'), null)
  assert.equal(parseRelayMessage('{"id":1,"s":99}'), null)
  assert.equal(parseRelayMessage('not json'), null)
})

test('what the relay and the computer say to each other is read only in its three forms', () => {
  assert.deepEqual(parseRelayEnvelope('{"t":"open","c":3}'), { t: 'open', c: 3 })
  assert.deepEqual(parseRelayEnvelope('{"t":"data","c":3,"d":"AAA"}'), { t: 'data', c: 3, d: 'AAA' })
  assert.deepEqual(parseRelayEnvelope('{"t":"close","c":3}'), { t: 'close', c: 3 })
  assert.equal(parseRelayEnvelope('{"t":"data","c":3}'), null)
  assert.equal(parseRelayEnvelope('{"t":"open","c":-1}'), null)
  assert.equal(parseRelayEnvelope('{"t":"other","c":1}'), null)
  assert.equal(parseRelayEnvelope('['), null)
})

test('the QR code\'s address is read back, and a relay without HTTPS, a bad id or a bad key is not', async () => {
  const { publicKey } = await newRelayKeyPair()
  const pcId = relayRandomId()
  const invite = { relay: 'https://relay.example.dev', pcId, key: publicKey, code: 'ABCD-1234' }
  const url = relayInviteUrl(invite)
  assert.ok(url.startsWith('https://relay.example.dev/#pc='))
  assert.deepEqual(parseRelayInvite(url), invite)
  const noCode = { relay: 'https://relay.example.dev', pcId, key: publicKey }
  assert.deepEqual(parseRelayInvite(relayInviteUrl(noCode)), noCode)
  assert.ok(parseRelayInvite(relayInviteUrl({ ...noCode, relay: 'http://127.0.0.1:8787' })))
  assert.equal(parseRelayInvite(relayInviteUrl({ ...noCode, relay: 'http://relay.example.dev' })), null)
  assert.equal(parseRelayInvite(relayInviteUrl({ ...noCode, pcId: 'short' })), null)
  assert.equal(parseRelayInvite(relayInviteUrl({ ...noCode, key: toBase64Url(new Uint8Array(16)) })), null)
  assert.equal(parseRelayInvite('https://relay.example.dev/'), null)
})

test('ids are long enough and base64url, and base64url reads back', () => {
  assert.ok(relayIdOk(relayRandomId()))
  assert.ok(!relayIdOk('abc'))
  assert.ok(!relayIdOk('a/b+c='.repeat(5)))
  const b = crypto.getRandomValues(new Uint8Array(33))
  assert.deepEqual(fromBase64Url(toBase64Url(b)), b)
  assert.equal(fromBase64Url('not base64!'), null)
})
