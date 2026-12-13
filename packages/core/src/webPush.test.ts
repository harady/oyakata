import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromBase64Url, toBase64Url } from './relay.ts'
import { encryptPushPayload, newVapidKeys, parsePushSubscription, pushRequest, pushServiceKnown, pushSubscriptionGone, vapidAuthorization, PUSH_PAYLOAD_MAX } from './webPush.ts'

const b64 = (s: string) => fromBase64Url(s)!
const text = new TextEncoder()

// RFC 8291, Appendix A.
const example = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}
const subscription = { endpoint: 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV', keys: { p256dh: example.uaPublic, auth: example.authSecret } }

/** What the browser does with a message: opens it with its own private key (RFC 8291, section 3). */
async function browserOpens(body: Uint8Array<ArrayBuffer>, uaPrivate: string, uaPublic: string, authSecret: string): Promise<string> {
  const salt = body.slice(0, 16)
  const idlen = body[20]!
  const senderPublic = body.slice(21, 21 + idlen)
  const jwk = { kty: 'EC', crv: 'P-256', d: uaPrivate, x: toBase64Url(b64(uaPublic).slice(1, 33)), y: toBase64Url(b64(uaPublic).slice(33)) }
  const priv = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const pub = await crypto.subtle.importKey('raw', senderPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256))
  const hkdf = async (s: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8))
  const ua = b64(uaPublic)
  const info = new Uint8Array([...text.encode('WebPush: info\0'), ...ua, ...senderPublic])
  const ikm = await hkdf(b64(authSecret), ecdh, info, 32)
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12)
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt'])
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + idlen)))
  assert.equal(plain[plain.length - 1], 2, 'the last record ends with 2')
  return new TextDecoder().decode(plain.slice(0, -1))
}

test('a message is sealed exactly as in the RFC 8291 example', async () => {
  const body = await encryptPushPayload(subscription, text.encode(example.plaintext), {
    senderPrivate: b64(example.asPrivate),
    senderPublic: b64(example.asPublic),
    salt: b64(example.salt),
  })
  assert.equal(toBase64Url(body), example.body)
})

test('a message sealed with new keys opens in the browser, and each one is sealed differently', async () => {
  const a = await encryptPushPayload(subscription, text.encode('Agent waits: approve a command'))
  const b = await encryptPushPayload(subscription, text.encode('Agent waits: approve a command'))
  assert.notEqual(toBase64Url(a), toBase64Url(b))
  assert.equal(await browserOpens(a, example.uaPrivate, example.uaPublic, example.authSecret), 'Agent waits: approve a command')
  assert.equal(new DataView(a.buffer).getUint32(16), 4096)
})

test('a message too long for a push service is refused', async () => {
  await assert.rejects(encryptPushPayload(subscription, new Uint8Array(PUSH_PAYLOAD_MAX + 1)))
  const body = await encryptPushPayload(subscription, new Uint8Array(PUSH_PAYLOAD_MAX))
  assert.ok(body.length <= 4096)
})

test('only a real subscription is taken', () => {
  assert.deepEqual(parsePushSubscription({ ...subscription, expirationTime: null }), subscription)
  assert.equal(parsePushSubscription(null), null)
  assert.equal(parsePushSubscription({ ...subscription, endpoint: 'http://push.example.net/x' }), null)
  assert.equal(parsePushSubscription({ ...subscription, endpoint: 'not an address' }), null)
  assert.equal(parsePushSubscription({ ...subscription, keys: { p256dh: example.uaPublic.slice(0, 40), auth: example.authSecret } }), null)
  assert.equal(parsePushSubscription({ ...subscription, keys: { p256dh: example.uaPublic, auth: 'AAAA' } }), null)
  assert.equal(parsePushSubscription({ endpoint: subscription.endpoint }), null)
})

test('only the browsers’ own push services are sent to', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])
    assert.ok(pushServiceKnown(ok), ok)
  for (const no of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://user@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com.example.net/x',
    'https://127.0.0.1/push',
    'https://192.168.1.10/push',
    'https://localhost/push',
    'https://push.example.net/x',
    'not an address',
  ])
    assert.ok(!pushServiceKnown(no), no)
})

test('the computer names itself with a token the push service can check', async () => {
  const keys = await newVapidKeys()
  assert.equal(b64(keys.publicKey).length, 65)
  assert.equal(b64(keys.privateKey).length, 32)
  const now = Date.UTC(2026, 11, 14)
  const header = await vapidAuthorization(subscription.endpoint, keys, 'https://github.com/harady/oyakata', now)
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)
  assert.ok(m, header)
  const [, head, claims, signature, k] = m
  assert.equal(k, keys.publicKey)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64(head!))), { typ: 'JWT', alg: 'ES256' })
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64(claims!))), { aud: 'https://push.example.net', exp: now / 1000 + 12 * 3600, sub: 'https://github.com/harady/oyakata' })
  const verify = await crypto.subtle.importKey('raw', b64(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verify, b64(signature!), text.encode(`${head}.${claims}`)))
  await assert.rejects(vapidAuthorization(subscription.endpoint, { publicKey: keys.publicKey, privateKey: 'AAAA' }, 'x'))
})

test('a push request carries what a push service needs', async () => {
  const keys = await newVapidKeys()
  const { headers, body } = await pushRequest(subscription, '{"session":"s1"}', keys, { subject: 'https://github.com/harady/oyakata', topic: 'waits-s1' })
  assert.match(headers.authorization!, /^vapid t=/)
  assert.equal(headers['content-encoding'], 'aes128gcm')
  assert.equal(headers.ttl, '3600')
  assert.equal(headers.urgency, 'high')
  assert.equal(headers.topic, 'waits-s1')
  assert.equal(await browserOpens(body, example.uaPrivate, example.uaPublic, example.authSecret), '{"session":"s1"}')
  assert.ok(pushSubscriptionGone(410) && pushSubscriptionGone(404) && !pushSubscriptionGone(429))
})
