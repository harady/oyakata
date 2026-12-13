// Telling a phone that an agent waits, while its page is closed: the computer sends a Web Push
// message to the phone browser's push service (the address the browser gave when the page
// subscribed), and the browser shows it. The message is sealed for that browser alone (RFC 8291, with
// the browser's key and secret from the subscription), so the push service carries it without
// reading it, and the computer names itself with a key of its own (VAPID, RFC 8292), so only it can
// send to that subscription. It does not go through the relay.
//
// Only Web Crypto is used, as in relay.ts.

import { fromBase64Url, toBase64Url } from './relay.ts'

/** What a browser gives when the page subscribes (PushSubscription.toJSON()), as the computer keeps it. */
export interface PushSubscriptionInfo {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** Whether a subscription is one: an HTTPS address, a P-256 public key (65 bytes) and a 16-byte secret. */
export function parsePushSubscription(raw: unknown): PushSubscriptionInfo | null {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  const keys = o?.keys && typeof o.keys === 'object' ? (o.keys as Record<string, unknown>) : null
  if (!o || typeof o.endpoint !== 'string' || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null
  let url: URL
  try {
    url = new URL(o.endpoint)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || o.endpoint.length > 2000) return null
  if (fromBase64Url(keys.p256dh)?.length !== 65 || fromBase64Url(keys.auth)?.length !== 16) return null
  return { endpoint: o.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
}

/**
 * The push services of the browsers a phone runs (Chrome and other Chromium browsers, Firefox,
 * Safari, Edge). A subscription comes from the phone, so the computer sends only to these: never
 * to an address on its own network that a page could name.
 */
const PUSH_SERVICES = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/]

/** Whether an endpoint is at a known push service, over HTTPS on its usual port. */
export function pushServiceKnown(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  return url.protocol === 'https:' && url.port === '' && !url.username && !url.password && PUSH_SERVICES.some((p) => p.test(url.hostname))
}

/** The most a message may hold: a push service takes 4096 bytes, less the header and the seal. */
export const PUSH_PAYLOAD_MAX = 3800

const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const
const text = new TextEncoder()

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8))
}

/** A P-256 private key from its raw 32 bytes and its public key (65 bytes), as JWK wants both. */
async function importP256Private(d: Uint8Array, publicRaw: Uint8Array, algorithm: EcKeyImportParams, usages: KeyUsage[]): Promise<CryptoKey> {
  const jwk = { kty: 'EC', crv: 'P-256', d: toBase64Url(d), x: toBase64Url(publicRaw.slice(1, 33)), y: toBase64Url(publicRaw.slice(33, 65)), ext: true }
  return crypto.subtle.importKey('jwk', jwk, algorithm, false, usages)
}

/**
 * Seals a message for one subscription (RFC 8291, "aes128gcm"): the body to send. `sender` and
 * `salt` are made new each time; they are given only to check against the RFC's example.
 */
export async function encryptPushPayload(
  subscription: PushSubscriptionInfo,
  payload: Uint8Array<ArrayBuffer>,
  fixed?: { senderPrivate: Uint8Array; senderPublic: Uint8Array; salt: Uint8Array<ArrayBuffer> },
): Promise<Uint8Array<ArrayBuffer>> {
  if (payload.length > PUSH_PAYLOAD_MAX) throw new Error('message too long')
  const uaPublic = fromBase64Url(subscription.keys.p256dh)
  const authSecret = fromBase64Url(subscription.keys.auth)
  if (uaPublic?.length !== 65 || authSecret?.length !== 16) throw new Error('not a subscription')

  let senderPrivate: CryptoKey
  let senderPublic: Uint8Array<ArrayBuffer>
  if (fixed) {
    senderPrivate = await importP256Private(fixed.senderPrivate, fixed.senderPublic, P256, ['deriveBits'])
    senderPublic = new Uint8Array(fixed.senderPublic)
  } else {
    const pair = (await crypto.subtle.generateKey(P256, true, ['deriveBits'])) as CryptoKeyPair
    senderPrivate = pair.privateKey
    senderPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  }
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))

  const ua = await crypto.subtle.importKey('raw', uaPublic, P256, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: ua }, senderPrivate, 256))
  const ikm = await hkdf(authSecret, ecdh, concat(text.encode('WebPush: info\0'), uaPublic, senderPublic), 32)
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12)

  // One record: the message, then 2 (the last record), no padding.
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))))
  const header = new Uint8Array(16 + 4 + 1 + 65)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, 4096)
  header[20] = 65
  header.set(senderPublic, 21)
  return concat(header, sealed)
}

// --- The computer's name (VAPID) ------------------------------------------------------------------------

/** The computer's key for naming itself to push services: the public half goes to the page, which subscribes with it. */
export async function newVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return { publicKey: toBase64Url(pub), privateKey: jwk.d ?? '' }
}

/**
 * The Authorization header for sending to `endpoint` (RFC 8292): a token signed with the computer's
 * key, good for 12 hours, for that push service only. `subject` is how the push service may reach
 * whoever runs the sender; a project page is enough.
 */
export async function vapidAuthorization(endpoint: string, keys: { publicKey: string; privateKey: string }, subject: string, now = Date.now()): Promise<string> {
  const publicRaw = fromBase64Url(keys.publicKey)
  const d = fromBase64Url(keys.privateKey)
  if (publicRaw?.length !== 65 || d?.length !== 32) throw new Error('not a key')
  const key = await importP256Private(d, publicRaw, { name: 'ECDSA', namedCurve: 'P-256' }, ['sign'])
  const part = (o: unknown) => toBase64Url(text.encode(JSON.stringify(o)))
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`
  // Web Crypto gives the signature as r and s, 32 bytes each: the form a JWT wants.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(unsigned)))
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${keys.publicKey}`
}

/** What to send to the subscription's endpoint (with `fetch`, POST): the headers and the sealed body. */
export async function pushRequest(
  subscription: PushSubscriptionInfo,
  message: string,
  keys: { publicKey: string; privateKey: string },
  options: { subject: string; ttlSeconds?: number; urgency?: 'normal' | 'high'; topic?: string },
): Promise<{ headers: Record<string, string>; body: Uint8Array<ArrayBuffer> }> {
  const body = await encryptPushPayload(subscription, text.encode(message))
  return {
    headers: {
      authorization: await vapidAuthorization(subscription.endpoint, keys, options.subject),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(options.ttlSeconds ?? 3600),
      urgency: options.urgency ?? 'high',
      // A newer message with the same topic takes the place of one not yet delivered.
      ...(options.topic ? { topic: options.topic } : {}),
    },
    body,
  }
}

/** Whether a push service's answer means the subscription is gone (the browser unsubscribed): stop sending to it. */
export const pushSubscriptionGone = (status: number) => status === 404 || status === 410
