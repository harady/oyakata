// The relay: a Cloudflare Worker and one Durable Object for each computer. A computer connects out to
// it with an invitation the relay was given, and the phones paired with that computer connect to the
// same Durable Object. It passes frames between them and keeps to the limits; it cannot read them
// (see packages/core/src/relay.ts) and keeps nothing but the computer's secret, as a hash.
//
// What only Cloudflare has (making a WebSocket pair, answering with one, the automatic answer to a
// ping) comes in as a `RelayRuntime`, so this file also runs under Node for its tests.

import { fromBase64Url, parseRelayEnvelope, relayIdOk, RELAY_CLOSE, RELAY_LIMITS, RELAY_PC_KNOWS_HEADER, RELAY_PC_SECRET_HEADER, RELAY_VERSION, toBase64Url } from '../../../packages/core/src/relay.ts'

export interface RelayEnv {
  /** The invitations a computer may connect with, one to a line (a Worker secret, never in the repository). */
  RELAY_INVITES?: string
  RELAY_ROOMS: CfDurableObjectNamespace
  /** The phone's page (the desktop app's built renderer), when the relay serves it too. */
  ASSETS?: { fetch(request: Request): Promise<Response> }
}

/**
 * What the computer sends with the page at home (see apps/desktop/src/main/mobile.ts), sent here too:
 * no other site may put the page in a frame (only this header stops that, not the page's own
 * policy), and nothing is guessed or told on.
 */
export const PHONE_PAGE_HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

/**
 * The phone's page, as the computer serves it at home: `/` is the page, and only its own files are
 * served beside it (the rest of the built renderer is the desktop window's).
 */
async function phonePage(request: Request, env: RelayEnv): Promise<Response> {
  const url = new URL(request.url)
  if (!env.ASSETS || (request.method !== 'GET' && request.method !== 'HEAD')) return new Response('Not found', { status: 404 })
  const path = url.pathname === '/' ? '/mobile.html' : url.pathname
  const allowed = path === '/mobile.html' || path === '/mobile.webmanifest' || path === '/mobile-sw.js' || /^\/(assets|icons)\/[^/]+$/.test(path)
  if (!allowed) return new Response('Not found', { status: 404 })
  const file = await env.ASSETS.fetch(new Request(new URL(path, url), request))
  const headers = new Headers(file.headers)
  for (const [name, value] of Object.entries(PHONE_PAGE_HEADERS)) headers.set(name, value)
  // Only the files under assets/ are named by their contents. The page, its service worker, its manifest and
  // its icons keep their names, so they are looked at again each time and the latest build takes their place.
  // Only a file that came is kept: "not there", while a new build takes the old one's place, would be
  // remembered for the year too, and leave that phone's page blank.
  const came = file.status === 200 || file.status === 304
  headers.set('cache-control', !came ? 'no-store' : path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  return new Response(file.body, { status: file.status, statusText: file.statusText, headers })
}

export interface RelayRuntime {
  /** A new WebSocket pair: the end for the caller, and the end kept here. */
  pair(): [CfWebSocket, CfWebSocket]
  /** The answer that hands the caller its end. */
  upgrade(client: CfWebSocket): Response
  /** The automatic answer to RELAY_PING (see RelayRoom). */
  autoResponse(): unknown
  now(): number
}

const PATH = new RegExp(`^/${RELAY_VERSION}/(pc|phone)/([^/]+)$`)

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

/** Whether `given` is one of the invitations, compared by hash so the time taken tells nothing. */
async function invited(invitations: string | undefined, given: string): Promise<boolean> {
  if (!given) return false
  const mine = await sha256(given)
  let found = false
  for (const line of (invitations ?? '').split(/\r?\n/)) {
    const invitation = line.trim()
    if (invitation && sameBytes(mine, await sha256(invitation))) found = true
  }
  return found
}

/** The Worker's refusal: takes the WebSocket and closes it at once with `code`, so the caller knows why (a room has its own, see RelayRoomCore). */
function refuse(rt: RelayRuntime, code: number, reason: string): Response {
  const [client, server] = rt.pair()
  server.accept()
  server.close(code, reason)
  return rt.upgrade(client)
}

/** The Worker: checks the way in, the invitation and the ids, and hands the connection to the computer's Durable Object. */
export async function handleRelayRequest(request: Request, env: RelayEnv, rt: RelayRuntime): Promise<Response> {
  const match = PATH.exec(new URL(request.url).pathname)
  if (!match) return phonePage(request, env)
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
  const [, side, pcId] = match
  if (!relayIdOk(pcId)) return new Response('Not found', { status: 404 })
  if (side === 'pc') {
    const invitation = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!(await invited(env.RELAY_INVITES, invitation))) return refuse(rt, RELAY_CLOSE.invitation, 'not invited')
    if (!relayIdOk(request.headers.get(RELAY_PC_SECRET_HEADER))) return refuse(rt, RELAY_CLOSE.invitation, 'no secret')
  }
  return env.RELAY_ROOMS.get(env.RELAY_ROOMS.idFromName(pcId as string)).fetch(request)
}

/** What the relay keeps on each phone's WebSocket (it outlives the Durable Object's sleep). */
interface PhoneNote {
  c: number
  at: number
  hello: boolean
  minute: number
  frames: number
  /** When its last frame came. */
  heard?: number
  /** The computer said it is paired. */
  known?: true
}

const PC = 'pc'
/** Beside PC, on a computer that says which phones it knows. */
const KNOWS = 'knows'
const PHONE = 'phone'
const REFUSED = 'refused'
/** A WebSocket's readyState while it is open. */
const OPEN = 1
const phoneTag = (c: number) => `c:${c}`

/** One computer's Durable Object: its WebSocket, and its phones'. */
export class RelayRoomCore {
  private readonly state: CfDurableObjectState
  private readonly rt: RelayRuntime

  constructor(state: CfDurableObjectState, rt: RelayRuntime) {
    this.state = state
    this.rt = rt
    // A ping from the computer is answered without waking this up.
    state.setWebSocketAutoResponse(rt.autoResponse())
  }

  /** The open ones: the state goes on listing one closed here until its other end answers the close. */
  private open(tag: string): CfWebSocket[] {
    return this.state.getWebSockets(tag).filter((ws) => ws.readyState === OPEN)
  }

  private pc(except?: CfWebSocket): CfWebSocket | undefined {
    return this.open(PC).find((ws) => ws !== except)
  }

  private phones(): CfWebSocket[] {
    return this.open(PHONE)
  }

  /**
   * Turns a caller away as `refuse` does, but through the state: a WebSocket taken with accept() keeps
   * the whole room awake, and paid for, until the caller answers the close, and a phone that lost its
   * network never does.
   */
  private refuse(code: number, reason: string): Response {
    const [client, server] = this.rt.pair()
    this.state.acceptWebSocket(server, [REFUSED])
    server.close(code, reason)
    return this.rt.upgrade(client)
  }

  async fetch(request: Request): Promise<Response> {
    const match = PATH.exec(new URL(request.url).pathname)
    if (!match) return new Response('Not found', { status: 404 })
    return match[1] === 'pc' ? this.computer(request.headers.get(RELAY_PC_SECRET_HEADER) ?? '', request.headers.has(RELAY_PC_KNOWS_HEADER)) : this.phone()
  }

  /** A computer: the first to come with this id names its secret, and only that secret may come again. */
  private async computer(secret: string, knows: boolean): Promise<Response> {
    const hash = toBase64Url(await sha256(secret))
    const known = await this.state.storage.get<string>('pcSecret')
    if (known === undefined) await this.state.storage.put('pcSecret', hash)
    else if (!sameBytes(fromBase64Url(known) ?? new Uint8Array(), fromBase64Url(hash) ?? new Uint8Array(1))) return this.refuse(RELAY_CLOSE.takenId, 'id taken')
    // The same computer again (it lost its connection, or started again): the older one goes, and its phones with it.
    for (const old of this.open(PC)) closeQuietly(old, RELAY_CLOSE.replaced, 'replaced')
    for (const phone of this.phones()) closeQuietly(phone, RELAY_CLOSE.noComputer, 'computer replaced')
    const [client, server] = this.rt.pair()
    this.state.acceptWebSocket(server, knows ? [PC, KNOWS] : [PC])
    return this.rt.upgrade(client)
  }

  private async phone(): Promise<Response> {
    const pc = this.pc()
    if (!pc) return this.refuse(RELAY_CLOSE.noComputer, 'computer not connected')
    if (this.phones().length >= RELAY_LIMITS.phonesPerComputer && !this.letUnknownGo(pc) && !this.letQuietestGo(pc)) return this.refuse(RELAY_CLOSE.tooMuch, 'too many phones')
    const c = (await this.state.storage.get<number>('nextPhone')) ?? 0
    await this.state.storage.put('nextPhone', c + 1)
    const [client, server] = this.rt.pair()
    this.state.acceptWebSocket(server, [PHONE, phoneTag(c)])
    const now = this.rt.now()
    server.serializeAttachment({ c, at: now, hello: false, minute: now, frames: 0 } satisfies PhoneNote)
    pc.send(JSON.stringify({ t: 'open', c }))
    // An earlier alarm, for a phone that came before, is kept: it looks at this one too.
    const due = now + RELAY_LIMITS.helloMs
    const set = await this.state.storage.getAlarm()
    if (set === null || set > due) await this.state.storage.setAlarm(due)
    return this.rt.upgrade(client)
  }

  /** Closes the oldest phone the computer has not said it knows, if it says so of any; whether one was. A paired phone is known moments after it comes. */
  private letUnknownGo(pc: CfWebSocket): boolean {
    if (!this.state.getTags(pc).includes(KNOWS)) return false
    let oldest: { ws: CfWebSocket; note: PhoneNote } | null = null
    for (const ws of this.phones()) {
      const note = ws.deserializeAttachment() as PhoneNote | null
      if (note && !note.known && (!oldest || note.c < oldest.note.c)) oldest = { ws, note }
    }
    if (!oldest) return false
    closeQuietly(oldest.ws, RELAY_CLOSE.tooMuch, 'not known, and another phone came')
    pc.send(JSON.stringify({ t: 'close', c: oldest.note.c }))
    return true
  }

  /** Closes the phone that has been quiet the longest, when that is long enough to take it for gone; whether one was. */
  private letQuietestGo(pc: CfWebSocket): boolean {
    let quietest: { ws: CfWebSocket; note: PhoneNote; heard: number } | null = null
    for (const ws of this.phones()) {
      const note = ws.deserializeAttachment() as PhoneNote | null
      if (!note) continue
      const heard = note.heard ?? note.at
      if (!quietest || heard < quietest.heard) quietest = { ws, note, heard }
    }
    if (!quietest || this.rt.now() - quietest.heard < RELAY_LIMITS.phoneQuietMs) return false
    closeQuietly(quietest.ws, RELAY_CLOSE.tooMuch, 'quiet, and another phone came')
    pc.send(JSON.stringify({ t: 'close', c: quietest.note.c }))
    return true
  }

  webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): void {
    // Closed here, and still sending before it answers the close: nothing is done with that.
    if (ws.readyState !== OPEN) return
    const tags = this.state.getTags(ws)
    if (tags.includes(PC)) this.fromComputer(message)
    else if (tags.includes(PHONE)) this.fromPhone(ws, message)
  }

  private fromComputer(message: string | ArrayBuffer): void {
    if (typeof message !== 'string') return
    const envelope = parseRelayEnvelope(message)
    if (!envelope || envelope.t === 'open') return
    const phone = this.open(phoneTag(envelope.c))[0]
    if (!phone) return
    if (envelope.t === 'close') return closeQuietly(phone, 1000, 'closed by the computer')
    if (envelope.t === 'known') return phone.serializeAttachment({ ...(phone.deserializeAttachment() as PhoneNote), known: true } satisfies PhoneNote)
    const frame = fromBase64Url(envelope.d)
    if (!frame || frame.length > RELAY_LIMITS.frameBytes) return closeQuietly(phone, RELAY_CLOSE.tooMuch, 'frame too large')
    phone.send(frame)
  }

  private fromPhone(ws: CfWebSocket, message: string | ArrayBuffer): void {
    const note = ws.deserializeAttachment() as PhoneNote
    if (typeof message === 'string') return closeQuietly(ws, 1003, 'frames are binary')
    if (message.byteLength > RELAY_LIMITS.frameBytes) return closeQuietly(ws, RELAY_CLOSE.tooMuch, 'frame too large')
    const now = this.rt.now()
    if (now - note.minute >= 60_000) {
      note.minute = now
      note.frames = 0
    }
    if (++note.frames > RELAY_LIMITS.framesPerMinute) return closeQuietly(ws, RELAY_CLOSE.tooMuch, 'too many frames')
    note.hello = true
    note.heard = now
    ws.serializeAttachment(note)
    const pc = this.pc()
    if (!pc) return closeQuietly(ws, RELAY_CLOSE.noComputer, 'computer not connected')
    pc.send(JSON.stringify({ t: 'data', c: note.c, d: toBase64Url(new Uint8Array(message)) }))
  }

  webSocketClose(ws: CfWebSocket): void {
    closeQuietly(ws, 1000, '')
    if (this.state.getTags(ws).includes(PC)) {
      // Its phones go with it, unless a newer connection of the same computer took its place.
      if (!this.pc(ws)) for (const phone of this.phones()) closeQuietly(phone, RELAY_CLOSE.noComputer, 'computer gone')
      return
    }
    const note = ws.deserializeAttachment() as PhoneNote | null
    if (note) this.pc()?.send(JSON.stringify({ t: 'close', c: note.c }))
  }

  webSocketError(ws: CfWebSocket): void {
    this.webSocketClose(ws)
  }

  /** Lets go of the phones that have not said hello in time, and wakes again for the rest. */
  async alarm(): Promise<void> {
    const now = this.rt.now()
    let next = Infinity
    for (const phone of this.phones()) {
      const note = phone.deserializeAttachment() as PhoneNote | null
      if (!note || note.hello) continue
      if (now - note.at >= RELAY_LIMITS.helloMs) closeQuietly(phone, RELAY_CLOSE.noHello, 'no hello')
      else next = Math.min(next, note.at + RELAY_LIMITS.helloMs)
    }
    if (next !== Infinity) await this.state.storage.setAlarm(next)
  }
}

function closeQuietly(ws: CfWebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason)
  } catch {
    // Already closed.
  }
}
