// The phone's way in through a relay, for a phone away from this computer's tailnet (see
// mobile.ts). This computer keeps one WebSocket open to the relay, outward, and the relay passes
// each phone's frames to it. What the frames hold is sealed between the phone and this computer
// (see relay.ts in @oyakata/core): the relay passes them on and cannot read them. Inside, the phone
// asks the phone's page here what it asks it over Tailscale, with the same token.
//
// Only where a relay is set up on this computer (relay.json in the data folder: the relay's address
// and the invitation it takes), and only once turned on in the settings; otherwise nothing is shown
// and nothing connects.

import { subscribe } from 'node:diagnostics_channel'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type ClientRequest } from 'node:http'
import { dirname, join } from 'node:path'
import type { WebSocket } from 'undici'
import {
  fromBase64Url,
  newRelayKeyPair,
  parseRelayEnvelope,
  relayIdOk,
  relayOriginOk,
  relayPcAccept,
  relayPcPath,
  relayRandomId,
  toBase64Url,
  RELAY_CLOSE,
  RELAY_PC_KNOWS_HEADER,
  RELAY_PC_SECRET_HEADER,
  RELAY_PING,
  RELAY_PONG,
  type RelayChannel,
  type RelayMessage,
} from '@oyakata/core'
import type { RelayStatus } from '../shared/api.ts'
import { isUnread, readJsonKeepingUnreadable, renameSyncInTime, writeWholeSync } from './fileInPlace.ts'
import { undiciFor } from './netRoute.ts'

/** The relay this computer uses, as set up in relay.json: `{ "url": "https://…", "invite": "…" }`. */
interface RelayConfig {
  /** Its origin, as `https://…`. */
  url: string
  invite: string
}

/** This computer's name and keys at the relay, made once and kept. */
interface Identity {
  pcId: string
  /** Proves to the relay that this computer is the one that took `pcId` first. */
  pcSecret: string
  /** X25519, as the core makes them: the public half goes in the QR code. */
  publicKey: string
  privateKey: string
}

/** A phone connected through the relay, by the relay's number for it. */
interface Phone {
  c: number
  /** Made by the phone's hello, its first frame. */
  channel: RelayChannel | null
  /** Its frames, opened one after another, and what is said to it, sealed one after another. */
  queue: Promise<void>
  requests: Map<number, ClientRequest>
  /** What it last showed to be a paired phone (its Authorization), and until it does, the time it has left. */
  shown: string | null
  letGo?: ReturnType<typeof setTimeout>
}

/** A request from the phone, inside the channel. */
type Ask = Extract<RelayMessage, { m: 'GET' | 'POST' }>

const PING_MS = 15_000
/** A ping has been out this long with no answer: the connection is gone without saying so. */
const PONG_LATE_MS = 25_000
/** The longest wait before trying the relay again, and while it says it is too busy. */
const RETRY_MOST_MS = 15_000
const BUSY_RETRY_MOST_MS = 60_000
/** Not connected for this long: the line says what may be in the way and what to do, not only that it is trying. */
const SAY_WHY_AFTER_MS = 30_000
/** A phone that has met this computer shows within this long that it is paired, or is let go: it holds one of the relay's few places. */
const SHOW_PAIRED_MS = 15_000
/** Most requests a phone has open at once (its streams among them). */
const MOST_REQUESTS = 16
/** What a response's body has gathered for this long goes in one frame, so a busy stream is a few frames a second. */
const GATHER_MS = 50
/** The most of a body in one frame, in characters... */
const PIECE = 128 * 1024
/** ...and in bytes, as sent (well under the relay's largest frame, with room for sealing and base64). */
const MOST_FRAME_BYTES = 512 * 1024

let userData = ''
let mobilePort: () => number = () => 0
let onChange: () => void = () => {}
let isPaired: (authorization: string | undefined) => boolean = () => false
let showPairedMs = SHOW_PAIRED_MS
let sayWhyAfterMs = SAY_WHY_AFTER_MS
let wanted = false
let socket: WebSocket | null = null
let state: RelayStatus['state'] = 'off'
let lastError = ''
let retries = 0
/** When the tries that have not connected began, or 0 while connected. */
let failingSince = 0
/** What the last try that failed was told, kept only to tell its kind: never shown or written down (it may hold the proxy's address). */
let lastFailure = ''

// A WebSocket's error event carries nothing of why it failed. undici tells it on this channel: a
// proxy's 407, a certificate not trusted, a refused connection. Only a failure to reach the relay's
// own host, while trying, is kept.
subscribe('undici:client:connectError', (message) => {
  const { connectParams, error } = message as { connectParams?: { hostname?: string }; error?: unknown }
  const config = wanted && state === 'connecting' ? relayConfig() : null
  if (!config || !connectParams?.hostname) return
  try {
    if (new URL(config.url).hostname.replace(/^\[|\]$/g, '') !== connectParams.hostname.replace(/^\[|\]$/g, '')) return
  } catch {
    return
  }
  lastFailure = failureText(error)
})
let retry: { timer: ReturnType<typeof setTimeout>; busy: boolean } | null = null
let nextOnlineTry = 0
let pingTimer: ReturnType<typeof setInterval> | null = null
let lastPong = 0
let identity: Identity | null = null
const phones = new Map<number, Phone>()

/** The relay set up on this computer, or null: relay.json in the data folder, with its address and an invitation. */
function relayConfig(): RelayConfig | null {
  const file = join(userData, 'relay.json')
  if (!userData || !existsSync(file)) return null
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { url?: unknown; invite?: unknown }
    const url = typeof raw.url === 'string' ? relayOriginOk(raw.url) : null
    if (!url || typeof raw.invite !== 'string' || !raw.invite.trim()) return null
    return { url, invite: raw.invite.trim() }
  } catch {
    return null
  }
}

function isIdentity(raw: unknown): raw is Identity {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Identity>
  return relayIdOk(r.pcId) && relayIdOk(r.pcSecret) && fromBase64Url(r.publicKey ?? '')?.length === 32 && typeof r.privateKey === 'string'
}

/** Said when the keys are there and could not be read: none are made over them. */
const KEYS_NOT_READ = "This computer's keys for the relay are there but could not be read. Restart Oyakata to try again."

/** This computer's name and keys at the relay, made the first time and kept in the data folder. */
async function loadIdentity(): Promise<Identity> {
  if (identity) return identity
  const file = join(userData, 'relay-identity.json')
  // One that is damaged or not whole is put aside, not written over (see fileInPlace.ts): a new one
  // is made, and phones paired through the old one pair again.
  const read = readJsonKeepingUnreadable(file, (raw) => (isIdentity(raw) ? 'usable' : 'unusable'))
  if (isIdentity(read)) {
    identity = read
    return identity
  }
  // There, and not readable in this run (held by another program): it is kept for the next start.
  if (isUnread(file)) throw new Error(KEYS_NOT_READ)
  const made: Identity = { pcId: relayRandomId(), pcSecret: relayRandomId(32), ...(await newRelayKeyPair()) }
  mkdirSync(dirname(file), { recursive: true })
  writeWholeSync(`${file}.tmp`, JSON.stringify(made, null, 2), 0o600)
  renameSyncInTime(`${file}.tmp`, file)
  identity = made
  return made
}

function changed(next: RelayStatus['state'], error = ''): void {
  state = next
  lastError = error
  onChange()
}

/** What may keep the relay from answering, by what the last try was told, and what to do: one line that fits a proxy and no proxy alike. */
export function relayNotReachedWhy(failure: string): string {
  if (/\b407\b/.test(failure)) return 'The proxy asks for a user name and password that Oyakata does not have. Put them in the proxy address (HTTPS_PROXY), or ask whoever runs the network.'
  if (/CERT|certificate|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/i.test(failure)) return "The relay's certificate is not trusted on this computer. If the network opens secure connections with its own certificate, that certificate needs to be installed on this computer."
  return 'The relay has not answered for a while. Check that this computer can reach the internet, and the proxy settings if the network goes through one.'
}

/** The messages and codes of an error and what caused it, to tell its kind. */
function failureText(err: unknown): string {
  const parts: string[] = []
  for (let e = err, depth = 0; e && typeof e === 'object' && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const { message, code } = e as { message?: unknown; code?: unknown }
    if (typeof message === 'string') parts.push(message)
    if (typeof code === 'string') parts.push(code)
  }
  return parts.join(' ')
}

/** Why the relay let this computer go, by the code it closed with; '' when it is worth trying again. */
function closedWhy(code: number): string {
  if (code === RELAY_CLOSE.invitation) return 'The relay did not take the invitation.'
  if (code === RELAY_CLOSE.takenId) return 'Another computer holds this name at the relay.'
  // Only another app with this computer's keys (a copied data folder) takes its place: trying
  // again would take it back, and so on.
  if (code === RELAY_CLOSE.replaced) return 'This computer connected to the relay from somewhere else.'
  return ''
}

function stopPinging(): void {
  if (pingTimer) clearInterval(pingTimer)
  pingTimer = null
}

/** Lets go of a connection found gone, and connects again now: its own close may take long to come, with no one at the other end. */
function lose(ws: WebSocket): void {
  if (socket !== ws) return
  socket = null
  stopPinging()
  for (const phone of [...phones.values()]) endPhone(phone, false)
  ws.close()
  connect()
}

function cancelRetry(): void {
  if (retry) clearTimeout(retry.timer)
  retry = null
}

/** Wi-Fi can come back after wake. Bring only an ordinary pending retry forward,
 * at most once per full retry interval across windows and brief changes of network. */
export function relayNetworkBack(): void {
  if (!wanted || socket || !retry || retry.busy) return
  const now = performance.now()
  if (now < nextOnlineTry) return
  nextOnlineTry = now + RETRY_MOST_MS
  cancelRetry()
  connect()
}

/** The computer woke from sleep: its connection is most likely gone, and the phone is waiting for a new one. */
export function relayAfterSleep(): void {
  if (!wanted || state === 'error') return
  retries = 0
  cancelRetry()
  if (socket) lose(socket)
  else connect()
}

function connect(): void {
  const config = relayConfig()
  if (!wanted || socket || !config) return
  changed('connecting', lastError)
  lastFailure = ''
  // The way the rest of the app goes to the relay: through the proxy of the system's settings, if any.
  void Promise.all([loadIdentity(), undiciFor(config.url)]).then(
    ([id, { undici, dispatcher }]) => {
      if (!wanted || socket) return
      // Set up anew while the way was asked (a PAC script can take a while): asked again for the new one.
      if (relayConfig()?.url !== config.url) return connect()
      const address = `${config.url.replace(/^http/, 'ws')}${relayPcPath(id.pcId)}`
      // undici's WebSocket takes headers (a browser's does not): the invitation and this computer's secret.
      const headers = { authorization: `Bearer ${config.invite}`, [RELAY_PC_SECRET_HEADER]: id.pcSecret, [RELAY_PC_KNOWS_HEADER]: '1' }
      const ws = new undici.WebSocket(address, { headers, dispatcher })
      socket = ws
      ws.onopen = () => {
        if (socket !== ws) return
        retries = 0
        failingSince = 0
        lastFailure = ''
        lastPong = Date.now()
        pingTimer = setInterval(() => {
          if (Date.now() - lastPong > PONG_LATE_MS) return lose(ws)
          ws.send(RELAY_PING)
        }, PING_MS)
        changed('connected')
      }
      ws.onmessage = (event) => {
        if (socket !== ws || typeof event.data !== 'string') return
        if (event.data === RELAY_PONG) {
          lastPong = Date.now()
          return
        }
        onEnvelope(event.data)
      }
      ws.onerror = (event) => {
        // Most often empty (see the channel above), so only taken when it says something.
        const said = failureText((event as unknown as { error?: unknown }).error)
        if (socket === ws && said) lastFailure = said
      }
      ws.onclose = (event) => {
        if (socket !== ws) return
        socket = null
        stopPinging()
        for (const phone of [...phones.values()]) endPhone(phone, false)
        if (!wanted) return changed('off')
        const why = closedWhy(event.code)
        // Refused for good: not tried again until turned off and on.
        if (why) return changed('error', why)
        const busy = event.code === RELAY_CLOSE.tooMuch
        if (!failingSince) failingSince = Date.now()
        const long = Date.now() - failingSince >= sayWhyAfterMs
        changed('connecting', busy ? 'The relay is too busy for this computer now.' : long ? relayNotReachedWhy(lastFailure) : '')
        const most = busy ? BUSY_RETRY_MOST_MS : RETRY_MOST_MS
        const wait = Math.min(most, 1000 * 2 ** Math.min(retries++, 6))
        const timer = setTimeout(() => {
          retry = null
          connect()
        }, wait)
        retry = { timer, busy }
      }
    },
    (err: Error) => changed('error', err.message === KEYS_NOT_READ ? err.message : `This computer's keys for the relay could not be made: ${err.message}`),
  )
}

function send(text: string): void {
  if (socket?.readyState === 1 /* OPEN */) socket.send(text)
}

function onEnvelope(text: string): void {
  const envelope = parseRelayEnvelope(text)
  if (!envelope) return
  if (envelope.t === 'open') {
    const known = phones.get(envelope.c)
    if (known) endPhone(known, false)
    phones.set(envelope.c, { c: envelope.c, channel: null, queue: Promise.resolve(), requests: new Map(), shown: null })
    return
  }
  const phone = phones.get(envelope.c)
  if (!phone || envelope.t === 'known') return
  if (envelope.t === 'close') return endPhone(phone, false)
  const sealed = fromBase64Url(envelope.d)
  if (!sealed) return endPhone(phone, true)
  phone.queue = phone.queue.then(() => onPhoneFrame(phone, sealed)).catch(() => endPhone(phone, true))
}

/** A phone's frame: its hello first, then its requests, each opened with the channel the hello made. */
async function onPhoneFrame(phone: Phone, sealed: Uint8Array<ArrayBuffer>): Promise<void> {
  if (phones.get(phone.c) !== phone) return
  if (!phone.channel) {
    const id = await loadIdentity()
    const met = await relayPcAccept(id.privateKey, id.pcId, sealed)
    if (!met) return endPhone(phone, true)
    // Let go of (the relay closed it) while the keys were made.
    if (phones.get(phone.c) !== phone) return
    phone.channel = met.channel
    awaitPaired(phone)
    send(JSON.stringify({ t: 'data', c: phone.c, d: toBase64Url(met.reply) }))
    onChange()
    return
  }
  const message = await phone.channel.openJson(sealed)
  // A frame that does not open: someone on the way changed, dropped or repeated one. The channel is over.
  if (!message) return endPhone(phone, true)
  if ('abort' in message) {
    const req = phone.requests.get(message.id)
    phone.requests.delete(message.id)
    req?.destroy()
    return
  }
  if ('m' in message) forward(phone, message)
}

/** Lets a phone go unless it shows in time that it is paired (see forward). */
function awaitPaired(phone: Phone): void {
  phone.shown = null
  clearTimeout(phone.letGo)
  phone.letGo = setTimeout(() => endPhone(phone, true), showPairedMs)
}

/** The paired phones changed: one that was removed no longer counts as paired. It has the same time again, in which it hears that it was. */
export function relayPhonesChanged(): void {
  for (const phone of phones.values()) if (phone.shown !== null && !isPaired(phone.shown)) awaitPaired(phone)
}

/** Says something to a phone, sealed, after what was said before. */
function tell(phone: Phone, message: RelayMessage): void {
  const channel = phone.channel
  if (!channel) return
  phone.queue = phone.queue
    .then(async () => {
      if (phones.get(phone.c) !== phone) return
      send(JSON.stringify({ t: 'data', c: phone.c, d: toBase64Url(await channel.sealJson(message)) }))
    })
    .catch(() => endPhone(phone, true))
}

/** A part of a body, in frames small enough for the relay however many bytes its characters take. */
function tellBody(phone: Phone, id: number, body: string): void {
  for (let at = 0; at < body.length; ) {
    let piece = body.slice(at, at + PIECE)
    while (piece.length > 1 && Buffer.byteLength(JSON.stringify({ id, b: piece })) > MOST_FRAME_BYTES) piece = piece.slice(0, Math.ceil(piece.length / 2))
    tell(phone, { id, b: piece })
    at += piece.length
  }
}

/** Passes a phone's request to the phone's page here, and its answer back, as it comes. */
function forward(phone: Phone, ask: Ask): void {
  const { id } = ask
  // A number the phone is still using: not one to answer under.
  if (phone.requests.has(id)) return
  const fail = (status: number, error: string) => {
    tell(phone, { id, s: status, h: { 'content-type': 'application/json; charset=utf-8' } })
    tell(phone, { id, b: JSON.stringify({ error }) })
    tell(phone, { id, end: true })
  }
  const port = mobilePort()
  if (!port) return fail(503, 'The phone page is closed on the computer.')
  if (phone.requests.size >= MOST_REQUESTS) return fail(429, 'Too many requests at once.')
  // Its token and what its body is, and no other header: none that would say it came through Tailscale.
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(ask.h ?? {})) {
    const key = name.toLowerCase()
    if (key === 'authorization' || key === 'content-type') headers[key] = value
  }
  if (phone.shown === null && isPaired(headers.authorization)) {
    phone.shown = headers.authorization ?? null
    clearTimeout(phone.letGo)
    send(JSON.stringify({ t: 'known', c: phone.c }))
  }
  // Once its answer has begun, a request ends with `end` however it ends (and only once): the
  // phone has its start, and waits for its end.
  let begun = false
  const ended = () => {
    if (phone.requests.get(id) !== req) return
    phone.requests.delete(id)
    tell(phone, { id, end: true })
  }
  const req = httpRequest({ host: '127.0.0.1', port, method: ask.m, path: ask.p, headers }, (res) => {
    begun = true
    const type = res.headers['content-type']
    tell(phone, { id, s: res.statusCode ?? 502, ...(type ? { h: { 'content-type': type } } : {}) })
    res.setEncoding('utf8')
    let gathered = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      if (timer) clearTimeout(timer)
      timer = null
      if (gathered && phone.requests.get(id) === req) tellBody(phone, id, gathered)
      gathered = ''
    }
    res.on('data', (chunk: string) => {
      gathered += chunk
      if (gathered.length >= PIECE) flush()
      else timer ??= setTimeout(flush, GATHER_MS)
    })
    // Ended, or cut off (the page closed in the middle of a stream): what came is passed on, then its end.
    res.on('close', () => {
      flush()
      ended()
    })
    res.on('error', () => {})
  })
  req.on('error', () => {
    if (begun) return ended()
    if (phone.requests.get(id) !== req) return
    phone.requests.delete(id)
    fail(502, 'The phone page did not answer.')
  })
  phone.requests.set(id, req)
  req.end(ask.b)
}

/** Lets a phone go: its requests stop (its streams with them), and the relay is told to close it when asked. */
function endPhone(phone: Phone, tellRelay: boolean): void {
  if (phones.get(phone.c) !== phone) return
  phones.delete(phone.c)
  clearTimeout(phone.letGo)
  const open = [...phone.requests.values()]
  phone.requests.clear()
  for (const req of open) req.destroy()
  if (tellRelay) send(JSON.stringify({ t: 'close', c: phone.c }))
  if (phone.channel) onChange()
}

/** Where relay.json and this computer's keys are, the phone page's port (0 while it is closed), whether a request's Authorization is a paired phone's, and whom to tell of a change. */
export function initRelay(options: { userData: string; mobilePort: () => number; isPaired: (authorization: string | undefined) => boolean; onChange: () => void; /** For a test: see SHOW_PAIRED_MS. */ showPairedMs?: number; /** For a test: see SAY_WHY_AFTER_MS. */ sayWhyAfterMs?: number }): void {
  userData = options.userData
  mobilePort = options.mobilePort
  isPaired = options.isPaired
  onChange = options.onChange
  showPairedMs = options.showPairedMs ?? SHOW_PAIRED_MS
  sayWhyAfterMs = options.sayWhyAfterMs ?? SAY_WHY_AFTER_MS
}

/** Connects to the relay, or lets go of it: connected while the phone page is open and the relay is turned on. */
export function setRelay(on: boolean): RelayStatus {
  const was = wanted
  wanted = on && relayConfig() !== null
  if (wanted) {
    // Turned on again after an error: tried again from the start.
    if (!was) {
      retries = 0
      failingSince = 0
      lastFailure = ''
      lastError = ''
    }
    connect()
  } else if (was || socket) {
    cancelRetry()
    stopPinging()
    const ws = socket
    socket = null
    for (const phone of [...phones.values()]) endPhone(phone, false)
    ws?.close(1000)
    changed('off')
  }
  return relayStatus()
}

/** What the settings show: whether a relay is set up here, the connection, and what the QR code needs. */
export function relayStatus(): RelayStatus {
  const config = relayConfig()
  if (!config) return { configured: false, state: 'off', phones: 0 }
  return {
    configured: true,
    state,
    ...(lastError ? { error: lastError } : {}),
    phones: [...phones.values()].filter((p) => p.channel).length,
    // What a phone needs to find this computer at the relay and know it; the pairing code goes with it (see relayInviteUrl).
    ...(state === 'connected' && identity ? { invite: { relay: config.url, pcId: identity.pcId, key: identity.publicKey } } : {}),
  }
}
