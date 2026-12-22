// Oyakata on a phone, away from home: the relay. The computer and the phone each open a WebSocket to
// the relay, and the relay passes what one sends on to the other. It cannot read it: the phone and
// the computer agree on keys of their own (X25519) and seal everything with them (AES-256-GCM)
// before it leaves. Inside, the phone asks the computer just what it asks it at home over HTTP
// (see mobile.ts), one request at a time, with the same token; the computer answers in parts, so a
// stream (the sessions, a chat) can go on for as long as the phone keeps it open.
//
// This is what the three of them agree on: what the relay sees, how the two ends meet and seal, and
// what goes inside. It uses only Web Crypto, so the computer (Node), the phone's page and the relay
// (a Cloudflare Worker) run the same code.

/** The version in the relay's paths and in the keys' derivation: a change to either makes a new one. */
export const RELAY_VERSION = 'v1'

/** What the relay allows, so it cannot be used as a pipe for anything else. */
export const RELAY_LIMITS = {
  /** Phones open on one computer at a time. */
  phonesPerComputer: 4,
  /** The largest frame, either way (sealed, with its tag). */
  frameBytes: 1024 * 1024,
  /** Quiet this long, a phone makes room for a new one when there are as many as may be: one whose network changed leaves its old connection behind, and a phone in use is never this quiet. */
  phoneQuietMs: 45_000,
  /** Frames one phone may send in a minute. */
  framesPerMinute: 1200,
  /** How long a phone has to say hello before it is let go. */
  helloMs: 10_000,
} as const

// --- What the relay sees ---------------------------------------------------------------------------------

/** A computer's or a phone's way in, as the relay names it: the computer's id, from its QR code. */
export const relayPcPath = (pcId: string) => `/${RELAY_VERSION}/pc/${pcId}`
export const relayPhonePath = (pcId: string) => `/${RELAY_VERSION}/phone/${pcId}`

/** The header a computer names itself with, beside the invitation in Authorization (see relayPcPath). */
export const RELAY_PC_SECRET_HEADER = 'x-oyakata-pc-secret'
/** Sent by a computer that says which phones it knows (see RelayEnvelope's `known`); without it, the relay treats them all alike. */
export const RELAY_PC_KNOWS_HEADER = 'x-oyakata-pc-knows'

/** Why the relay closed a computer's or a phone's WebSocket, so its settings can say so. */
export const RELAY_CLOSE = {
  /** The invitation is not one the relay was given. */
  invitation: 4401,
  /** The phone's computer is not connected. */
  noComputer: 4404,
  /** The phone did not say hello in time (see RELAY_LIMITS.helloMs). */
  noHello: 4408,
  /** The id belongs to another computer (its secret is not this one's). */
  takenId: 4409,
  /** Too many phones, frames too large or too many. */
  tooMuch: 4429,
  /** The same computer connected again, so this older connection was let go. */
  replaced: 4000,
} as const

/**
 * Whether the relay is there: the computer sends RELAY_PING every 15 seconds and the relay answers
 * RELAY_PONG on its own (without waking up); with no answer in 25 seconds the computer connects again.
 */
export const RELAY_PING = '{"t":"ping"}'
export const RELAY_PONG = '{"t":"pong"}'

/** An id or a secret: 16 to 64 bytes of base64url. */
export const relayIdOk = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{22,86}$/.test(id)

/**
 * What goes between the relay and the computer, as text: a phone came (`open`), sent a sealed frame
 * (`data`, in base64) or went (`close`). The computer sends `data` and `close` back, and `known` once
 * a phone has shown it is paired (a relay from before that takes no notice). A phone and the relay
 * send each other just the sealed frames, as binary.
 */
export type RelayEnvelope = { t: 'open'; c: number } | { t: 'data'; c: number; d: string } | { t: 'close'; c: number } | { t: 'known'; c: number }

export function parseRelayEnvelope(text: string): RelayEnvelope | null {
  let x: unknown
  try {
    x = JSON.parse(text)
  } catch {
    return null
  }
  if (!x || typeof x !== 'object') return null
  const { t, c, d } = x as Record<string, unknown>
  if (typeof c !== 'number' || !Number.isSafeInteger(c) || c < 0) return null
  if (t === 'open' || t === 'close' || t === 'known') return { t, c }
  if (t === 'data' && typeof d === 'string') return { t, c, d }
  return null
}

// --- base64url ------------------------------------------------------------------------------------------

export function toBase64Url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null
  try {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** A new random id or secret (see relayIdOk). */
export function relayRandomId(bytes = 16): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)))
}

// --- What the QR code carries ----------------------------------------------------------------------------

/**
 * What a phone is given to reach a computer through the relay: the QR code is the relay's own page,
 * `<relay>/#pc=<id>&k=<key>&c=<code>`. What follows `#` is never sent by a browser, so the relay
 * does not see the code or the key; the page reaches the relay's WebSocket at the same place.
 */
export interface RelayInvite {
  /** The relay, as `https://…` (its WebSockets are the same place with `wss://`). */
  relay: string
  pcId: string
  /** The computer's lasting public key (X25519, 32 bytes, base64url). */
  key: string
  /** The one-time pairing code, as at home (left out once the phone holds a token). */
  code?: string
}

/** Whether a relay's address may be used: HTTPS, or HTTP on this computer for trying it out. */
export function relayOriginOk(relay: string): string | null {
  let url: URL
  try {
    url = new URL(relay)
  } catch {
    return null
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.origin : null
}

/** The address the QR code shows. */
export function relayInviteUrl(invite: RelayInvite): string {
  const p = new URLSearchParams({ pc: invite.pcId, k: invite.key })
  if (invite.code) p.set('c', invite.code)
  return `${invite.relay}/#${p.toString()}`
}

/** The invitation in a page's address (its origin is the relay), or null when it holds none. */
export function parseRelayInvite(address: string): RelayInvite | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  const relay = relayOriginOk(url.origin)
  const p = new URLSearchParams(url.hash.replace(/^#/, ''))
  const pcId = p.get('pc') ?? ''
  const key = p.get('k') ?? ''
  const code = p.get('c') ?? ''
  if (!relay || !relayIdOk(pcId) || fromBase64Url(key)?.length !== 32) return null
  return { relay, pcId, key, ...(code ? { code } : {}) }
}

// --- Keys and sealing ------------------------------------------------------------------------------------

const X25519 = { name: 'X25519' } as const

/** A computer's lasting key pair: the public half goes in the QR code, the private half stays on it. */
export async function newRelayKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey(X25519, true, ['deriveBits'])) as CryptoKeyPair
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const priv = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  return { publicKey: toBase64Url(pub), privateKey: toBase64Url(priv) }
}

async function importPublic(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, X25519, false, [])
}

async function importPrivate(pkcs8: string): Promise<CryptoKey> {
  const bytes = fromBase64Url(pkcs8)
  if (!bytes) throw new Error('not a key')
  return crypto.subtle.importKey('pkcs8', bytes, X25519, false, ['deriveBits'])
}

async function shared(privateKey: CryptoKey, publicKey: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: publicKey }, privateKey, 256))
}

const text = new TextEncoder()

/** The two keys, one each way, from both agreements (see relayPhoneHello). */
async function channelKeys(lasting: Uint8Array, once: Uint8Array, pcId: string, phoneOnce: Uint8Array, pcOnce: Uint8Array): Promise<{ toPc: CryptoKey; toPhone: CryptoKey }> {
  const ikm = new Uint8Array(64)
  ikm.set(lasting, 0)
  ikm.set(once, 32)
  // Both one-time public keys are in what the keys are made from, so they belong to this meeting only.
  const label = text.encode(`oyakata relay ${RELAY_VERSION}`)
  const info = new Uint8Array(label.length + 64)
  info.set(label, 0)
  info.set(phoneOnce, label.length)
  info.set(pcOnce, label.length + 32)
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: text.encode(pcId), info }, base, 512))
  const key = (b: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', b, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return { toPc: await key(bits.slice(0, 32)), toPhone: await key(bits.slice(32, 64)) }
}

/**
 * One phone's sealed channel with the computer. Each way counts its frames, and the count is the
 * nonce, so a frame the relay dropped, repeated or reordered fails to open, and the channel is over.
 * Seals and opens are done one at a time each way, in the order they were asked for, so a caller
 * may seal or open each frame as it comes without waiting for the one before, and sends the sealed
 * frames in the order their promises settle.
 */
export class RelayChannel {
  private sent = 0
  private read = 0
  private broken = false
  private sealing: Promise<unknown> = Promise.resolve()
  private opening: Promise<unknown> = Promise.resolve()
  private readonly sealKey: CryptoKey
  private readonly openKey: CryptoKey

  constructor(sealKey: CryptoKey, openKey: CryptoKey) {
    this.sealKey = sealKey
    this.openKey = openKey
  }

  private static nonce(n: number): Uint8Array<ArrayBuffer> {
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setBigUint64(4, BigInt(n))
    return iv
  }

  seal(plain: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
    const done = this.sealing.then(async () => {
      if (this.broken) throw new Error('the channel is closed')
      const iv = RelayChannel.nonce(this.sent++)
      return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.sealKey, plain))
    })
    this.sealing = done.catch(() => {})
    return done
  }

  /** The frame opened, or null when it does not open (then nothing after it will either). */
  open(sealed: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
    const done = this.opening.then(async () => {
      if (this.broken) return null
      try {
        const iv = RelayChannel.nonce(this.read)
        const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, this.openKey, sealed))
        this.read++
        return plain
      } catch {
        this.broken = true
        return null
      }
    })
    this.opening = done
    return done
  }

  async sealJson(message: RelayMessage): Promise<Uint8Array<ArrayBuffer>> {
    return this.seal(text.encode(JSON.stringify(message)))
  }

  async openJson(sealed: Uint8Array<ArrayBuffer>): Promise<RelayMessage | null> {
    const plain = await this.open(sealed)
    return plain ? parseRelayMessage(new TextDecoder().decode(plain)) : null
  }
}

/**
 * The phone's side of meeting: it makes a key for this time only and sends its public half (32
 * bytes) as its first frame; the computer's first frame is the public half of its own (see
 * relayPcAccept). Only the computer holds the private half of the key in the QR code, so only it
 * can make the same keys: that is how the phone knows it reached its computer.
 */
export async function relayPhoneHello(invite: Pick<RelayInvite, 'pcId' | 'key'>): Promise<{ hello: Uint8Array<ArrayBuffer>; finish(reply: Uint8Array<ArrayBuffer>): Promise<RelayChannel | null> }> {
  const pcKeyRaw = fromBase64Url(invite.key)
  if (pcKeyRaw?.length !== 32) throw new Error('not a key')
  const pcLasting = await importPublic(pcKeyRaw)
  const mine = (await crypto.subtle.generateKey(X25519, true, ['deriveBits'])) as CryptoKeyPair
  const hello = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey))
  return {
    hello,
    async finish(reply) {
      if (reply.length !== 32) return null
      try {
        const pcOnce = await importPublic(reply)
        const keys = await channelKeys(await shared(mine.privateKey, pcLasting), await shared(mine.privateKey, pcOnce), invite.pcId, hello, reply)
        return new RelayChannel(keys.toPc, keys.toPhone)
      } catch {
        return null
      }
    },
  }
}

/** The computer's side of meeting a phone (see relayPhoneHello): its reply, and the channel; null when the hello is not one. */
export async function relayPcAccept(lastingPrivateKey: string, pcId: string, hello: Uint8Array<ArrayBuffer>): Promise<{ reply: Uint8Array<ArrayBuffer>; channel: RelayChannel } | null> {
  if (hello.length !== 32) return null
  try {
    const lasting = await importPrivate(lastingPrivateKey)
    const phone = await importPublic(hello)
    const once = (await crypto.subtle.generateKey(X25519, true, ['deriveBits'])) as CryptoKeyPair
    const reply = new Uint8Array(await crypto.subtle.exportKey('raw', once.publicKey))
    const keys = await channelKeys(await shared(lasting, phone), await shared(once.privateKey, phone), pcId, hello, reply)
    return { reply, channel: new RelayChannel(keys.toPhone, keys.toPc) }
  } catch {
    return null
  }
}

// --- Inside: the phone's HTTP requests, one frame at a time ---------------------------------------------

/**
 * A request (`m` and `p`, with `h` and `b`), the start of its answer (`s` and `h`), a part of the
 * answer (`b`), its end (`end`), or the phone letting it go (`abort`). All of one request share its
 * `id`, which the phone numbers.
 */
export type RelayMessage =
  | { id: number; m: 'GET' | 'POST'; p: string; h?: Record<string, string>; b?: string }
  | { id: number; s: number; h?: Record<string, string> }
  | { id: number; b: string }
  | { id: number; end: true }
  | { id: number; abort: true }

/** A path the phone may ask for: under /api/, with no step up or back, plain or escaped. */
export function relayPathOk(p: string): boolean {
  if (!p.startsWith('/api/') || p.includes('\\')) return false
  const path = p.split(/[?#]/, 1)[0] ?? ''
  let plain: string
  try {
    plain = decodeURIComponent(path)
  } catch {
    return false
  }
  return !plain.includes('\\') && !plain.split('/').some((seg) => seg === '..' || seg === '.')
}

const headersOk = (h: unknown): h is Record<string, string> => !!h && typeof h === 'object' && !Array.isArray(h) && Object.values(h).every((v) => typeof v === 'string')

export function parseRelayMessage(json: string): RelayMessage | null {
  let x: unknown
  try {
    x = JSON.parse(json)
  } catch {
    return null
  }
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  const id = o.id
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) return null
  if (o.h !== undefined && !headersOk(o.h)) return null
  const h = o.h as Record<string, string> | undefined
  if (o.m !== undefined) {
    if (o.m !== 'GET' && o.m !== 'POST') return null
    // Only the phone's own paths, as at home, and none that could step out of them.
    if (typeof o.p !== 'string' || !relayPathOk(o.p)) return null
    if (o.b !== undefined && typeof o.b !== 'string') return null
    return { id, m: o.m, p: o.p, ...(h ? { h } : {}), ...(typeof o.b === 'string' ? { b: o.b } : {}) }
  }
  if (typeof o.s === 'number' && Number.isInteger(o.s) && o.s >= 100 && o.s < 600) return { id, s: o.s, ...(h ? { h } : {}) }
  if (o.end === true) return { id, end: true }
  if (o.abort === true) return { id, abort: true }
  if (typeof o.b === 'string') return { id, b: o.b }
  return null
}
