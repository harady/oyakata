import { test } from 'node:test'
import assert from 'node:assert/strict'
import { relayRandomId, RELAY_CLOSE, RELAY_LIMITS, RELAY_PC_KNOWS_HEADER, RELAY_PC_SECRET_HEADER, toBase64Url } from '../../../packages/core/src/relay.ts'
import { handleRelayRequest, RelayRoomCore, type RelayEnv, type RelayRuntime } from './relay.ts'

// Stand-ins for what Cloudflare gives: WebSockets that note what they were sent and how they closed,
// and a Durable Object's state that finds them by tag. As there, one that was closed is still found:
// here its other end never answers the close.

class FakeSocket implements CfWebSocket {
  sent: (string | Uint8Array)[] = []
  closed: number | null = null
  get readyState(): number {
    return this.closed === null ? 1 : 2
  }
  /** Taken with accept(), which keeps a room awake until the other end answers the close. */
  accepted = false
  private note: unknown = null
  send(message: string | ArrayBuffer | ArrayBufferView): void {
    if (this.closed !== null) throw new Error('closed')
    this.sent.push(typeof message === 'string' ? message : new Uint8Array(message as ArrayBuffer))
  }
  close(code?: number): void {
    if (this.closed !== null) throw new Error('closed already')
    this.closed = code ?? 1000
  }
  accept(): void {
    this.accepted = true
  }
  serializeAttachment(value: unknown): void {
    this.note = structuredClone(value)
  }
  deserializeAttachment(): unknown {
    return structuredClone(this.note)
  }
  json(): unknown[] {
    return this.sent.filter((m): m is string => typeof m === 'string').map((m) => JSON.parse(m))
  }
}

function fakeState() {
  const store = new Map<string, unknown>()
  const sockets: { ws: FakeSocket; tags: string[] }[] = []
  let alarm: number | null = null
  const state: CfDurableObjectState = {
    storage: {
      get: async <T,>(key: string) => store.get(key) as T | undefined,
      put: async (key, value) => void store.set(key, value),
      getAlarm: async () => alarm,
      setAlarm: async (at) => void (alarm = at),
    },
    acceptWebSocket: (ws, tags = []) => void sockets.push({ ws: ws as FakeSocket, tags }),
    getWebSockets: (tag) => sockets.filter((s) => !tag || s.tags.includes(tag)).map((s) => s.ws),
    getTags: (ws) => sockets.find((s) => s.ws === ws)?.tags ?? [],
    setWebSocketAutoResponse: () => {},
  }
  return { state, store, alarm: () => alarm }
}

function fakeRuntime() {
  const rt = {
    clock: 1_000_000,
    servers: [] as FakeSocket[],
    pair(): [CfWebSocket, CfWebSocket] {
      const server = new FakeSocket()
      rt.servers.push(server)
      return [new FakeSocket(), server]
    },
    upgrade: () => new Response(null, { status: 200 }),
    autoResponse: () => null,
    now: () => rt.clock,
  }
  return rt satisfies RelayRuntime
}

const pcId = relayRandomId()
const secret = relayRandomId()
const req = (side: 'pc' | 'phone', headers: Record<string, string> = {}, id = pcId) =>
  new Request(`https://relay.example.dev/v1/${side}/${id}`, { headers: { upgrade: 'websocket', ...headers } })
const pcHeaders = (invitation = 'invite-one', s = secret) => ({ authorization: `Bearer ${invitation}`, [RELAY_PC_SECRET_HEADER]: s })

/** A room with its computer connected: the room, the computer's socket, and a way to connect a phone. */
async function room(headers: Record<string, string> = pcHeaders()) {
  const rt = fakeRuntime()
  const st = fakeState()
  const core = new RelayRoomCore(st.state, rt)
  await core.fetch(req('pc', headers))
  const pc = rt.servers.at(-1)!
  const phone = async () => {
    await core.fetch(req('phone'))
    return rt.servers.at(-1)!
  }
  return { rt, st, core, pc, phone }
}

const env = (invites = 'invite-one\ninvite-two', handed: Request[] = []): RelayEnv => ({
  RELAY_INVITES: invites,
  RELAY_ROOMS: { idFromName: (name) => name, get: () => ({ fetch: async (r) => (handed.push(r), new Response('room')) }) },
})

test('a computer with an invitation and a secret is let through to its room; without them it is closed as not invited', async () => {
  const rt = fakeRuntime()
  const handed: Request[] = []
  assert.equal(await (await handleRelayRequest(req('pc', pcHeaders('invite-two')), env(undefined, handed), rt)).text(), 'room')
  assert.equal(handed.length, 1)
  for (const headers of [pcHeaders('someone-else'), pcHeaders(''), { [RELAY_PC_SECRET_HEADER]: secret }, pcHeaders('invite-one', 'short')]) {
    await handleRelayRequest(req('pc', headers), env(undefined, handed), rt)
    assert.equal(rt.servers.at(-1)?.closed, RELAY_CLOSE.invitation)
  }
  // No invitations set up: nobody is invited.
  await handleRelayRequest(req('pc', pcHeaders()), env(''), rt)
  assert.equal(rt.servers.at(-1)?.closed, RELAY_CLOSE.invitation)
  assert.equal(handed.length, 1)
})

test('anything but a WebSocket to a computer\'s or a phone\'s way in, with a proper id, is not found', async () => {
  const rt = fakeRuntime()
  assert.equal((await handleRelayRequest(new Request('https://relay.example.dev/'), env(), rt)).status, 404)
  assert.equal((await handleRelayRequest(new Request(`https://relay.example.dev/v1/phone/${pcId}`), env(), rt)).status, 426)
  assert.equal((await handleRelayRequest(req('phone', {}, 'bad'), env(), rt)).status, 404)
  assert.equal((await handleRelayRequest(req('phone', {}, `${pcId}/x`), env(), rt)).status, 404)
})

test('the phone\'s page and its own files are served, and nothing else of the build', async () => {
  const rt = fakeRuntime()
  const asked: string[] = []
  const e = { ...env(), ASSETS: { fetch: async (r: Request) => (asked.push(new URL(r.url).pathname), new Response('file')) } }
  for (const path of ['/', '/mobile.html', '/mobile.webmanifest', '/assets/mobile-abc.js', '/icons/icon-192.png']) {
    assert.equal((await handleRelayRequest(new Request(`https://relay.example.dev${path}`), e, rt)).status, 200, path)
  }
  assert.deepEqual(asked, ['/mobile.html', '/mobile.html', '/mobile.webmanifest', '/assets/mobile-abc.js', '/icons/icon-192.png'])
  // With the same headers as at home: no framing by another site, no guessing, nothing told on.
  const page = await handleRelayRequest(new Request('https://relay.example.dev/'), e, rt)
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(page.headers.get('cache-control'), 'no-cache')
  const script = await handleRelayRequest(new Request('https://relay.example.dev/assets/mobile-abc.js'), e, rt)
  assert.match(script.headers.get('cache-control') ?? '', /immutable/)
  assert.match(script.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
  // A file that is not there is not remembered, so it is asked for again once it is.
  const missing = { ...e, ASSETS: { fetch: async () => new Response('gone', { status: 404 }) } }
  for (const path of ['/assets/mobile-abc.js', '/icons/icon-192.png']) {
    const gone = await handleRelayRequest(new Request(`https://relay.example.dev${path}`), missing, rt)
    assert.equal(gone.status, 404)
    assert.equal(gone.headers.get('cache-control'), 'no-store', path)
  }
  // What keeps its name from build to build is looked at again each time.
  for (const path of ['/mobile.webmanifest', '/icons/icon-192.png']) {
    assert.equal((await handleRelayRequest(new Request(`https://relay.example.dev${path}`), e, rt)).headers.get('cache-control'), 'no-cache', path)
  }
  // The service worker (the notes) is looked at again each time, so a new build takes its place.
  const worker = await handleRelayRequest(new Request('https://relay.example.dev/mobile-sw.js'), e, rt)
  assert.equal(worker.status, 200)
  assert.equal(worker.headers.get('cache-control'), 'no-cache')
  for (const path of ['/index.html', '/assets/a/b.js', '/other']) {
    assert.equal((await handleRelayRequest(new Request(`https://relay.example.dev${path}`), e, rt)).status, 404, path)
  }
  assert.equal((await handleRelayRequest(new Request('https://relay.example.dev/', { method: 'POST' }), e, rt)).status, 404)
  // A relay set up without the page serves none.
  assert.equal((await handleRelayRequest(new Request('https://relay.example.dev/'), env(), rt)).status, 404)
})

test('a phone\'s frames go to the computer as text, and the computer\'s go back to that phone only', async () => {
  const { core, pc, phone } = await room()
  const one = await phone()
  const two = await phone()
  assert.deepEqual(pc.json(), [{ t: 'open', c: 0 }, { t: 'open', c: 1 }])
  core.webSocketMessage(one, new Uint8Array([1, 2, 3]).buffer)
  assert.deepEqual(pc.json().at(-1), { t: 'data', c: 0, d: toBase64Url(new Uint8Array([1, 2, 3])) })
  core.webSocketMessage(pc, JSON.stringify({ t: 'data', c: 1, d: toBase64Url(new Uint8Array([9])) }))
  assert.deepEqual(two.sent, [new Uint8Array([9])])
  assert.deepEqual(one.sent, [])
  // What the computer sends that is not one of its forms, or for a phone not there, goes nowhere.
  core.webSocketMessage(pc, 'nonsense')
  core.webSocketMessage(pc, JSON.stringify({ t: 'data', c: 7, d: 'AA' }))
  assert.deepEqual(one.sent, [])
})

test('the computer closes a phone, and a phone that goes is told to the computer', async () => {
  const { core, pc, phone } = await room()
  const one = await phone()
  const two = await phone()
  core.webSocketMessage(pc, JSON.stringify({ t: 'close', c: 0 }))
  assert.equal(one.closed, 1000)
  two.close(1001)
  core.webSocketClose(two)
  assert.deepEqual(pc.json().at(-1), { t: 'close', c: 1 })
})

test('a phone finds no computer, and the phones go when their computer goes', async () => {
  const rt = fakeRuntime()
  const st = fakeState()
  const core = new RelayRoomCore(st.state, rt)
  await core.fetch(req('phone'))
  assert.equal(rt.servers.at(-1)?.closed, RELAY_CLOSE.noComputer)

  const { core: c2, pc, phone } = await room()
  const one = await phone()
  pc.close(1006)
  c2.webSocketClose(pc)
  assert.equal(one.closed, RELAY_CLOSE.noComputer)
})

test('the same computer connecting again replaces the older connection; another with the same id is turned away', async () => {
  const { core, rt, st, pc, phone } = await room()
  const one = await phone()
  await core.fetch(req('pc', pcHeaders()))
  const newer = rt.servers.at(-1)!
  assert.equal(pc.closed, RELAY_CLOSE.replaced)
  assert.equal(one.closed, RELAY_CLOSE.noComputer)
  assert.equal(newer.closed, null)
  // The older one's close comes after: it does not take the newer one's phones with it.
  const two = await phone()
  core.webSocketClose(pc)
  assert.equal(two.closed, null)
  assert.deepEqual(newer.json(), [{ t: 'open', c: 1 }])

  await core.fetch(req('pc', pcHeaders('invite-one', relayRandomId())))
  assert.equal(rt.servers.at(-1)?.closed, RELAY_CLOSE.takenId)
  assert.equal(newer.closed, null)
  // Only the hash of the secret is kept.
  assert.ok(![...st.store.values()].includes(secret))
})

test('no more phones than the limit, no frame larger than the limit, and no more frames a minute than the limit', async () => {
  const { core, rt, pc, phone } = await room()
  const phones = []
  for (let i = 0; i < RELAY_LIMITS.phonesPerComputer; i++) phones.push(await phone())
  const extra = await phone()
  assert.equal(extra.closed, RELAY_CLOSE.tooMuch)

  const [big, chatty, text] = phones as [FakeSocket, FakeSocket, FakeSocket]
  core.webSocketMessage(big, new ArrayBuffer(RELAY_LIMITS.frameBytes + 1))
  assert.equal(big.closed, RELAY_CLOSE.tooMuch)
  core.webSocketMessage(text, 'words')
  assert.equal(text.closed, 1003)

  for (let i = 0; i < RELAY_LIMITS.framesPerMinute; i++) core.webSocketMessage(chatty, new ArrayBuffer(1))
  assert.equal(chatty.closed, null)
  core.webSocketMessage(chatty, new ArrayBuffer(1))
  assert.equal(chatty.closed, RELAY_CLOSE.tooMuch)

  // A frame from the computer too large for a phone closes that phone.
  const fourth = phones[3]!
  core.webSocketMessage(pc, JSON.stringify({ t: 'data', c: 3, d: toBase64Url(new Uint8Array(RELAY_LIMITS.frameBytes + 1)) }))
  assert.equal(fourth.closed, RELAY_CLOSE.tooMuch)
})

test('a room turns a caller away without being kept awake by it, and does nothing with what it still sends', async () => {
  const empty = fakeRuntime()
  const st = fakeState()
  const noComputer = new RelayRoomCore(st.state, empty)
  await noComputer.fetch(req('phone'))
  const { core, rt, pc, phone } = await room()
  await core.fetch(req('pc', pcHeaders('invite-one', relayRandomId())))
  const takenId = rt.servers.at(-1)!
  for (let i = 0; i < RELAY_LIMITS.phonesPerComputer; i++) await phone()
  const before = pc.sent.length
  const tooMany = await phone()
  const refused = [
    [noComputer, empty.servers.at(-1)!, RELAY_CLOSE.noComputer],
    [core, takenId, RELAY_CLOSE.takenId],
    [core, tooMany, RELAY_CLOSE.tooMuch],
  ] as const
  for (const [room, ws, code] of refused) {
    assert.equal(ws.closed, code)
    assert.equal(ws.accepted, false)
    room.webSocketMessage(ws, new ArrayBuffer(1))
    room.webSocketClose(ws)
  }
  assert.equal(pc.sent.length, before)
  assert.equal(pc.closed, null)
})

test('a phone left quiet makes room for a new one; those in use do not', async () => {
  const { core, rt, pc, phone } = await room()
  const phones: Awaited<ReturnType<typeof phone>>[] = []
  for (let i = 0; i < RELAY_LIMITS.phonesPerComputer; i++) phones.push(await phone())
  for (const p of phones) core.webSocketMessage(p, new ArrayBuffer(1))
  rt.clock += RELAY_LIMITS.phoneQuietMs
  // All but the second say something: its network changed, and nothing closed its connection.
  for (const p of phones) if (p !== phones[1]) core.webSocketMessage(p, new ArrayBuffer(1))
  const newer = await phone()
  assert.equal(newer.closed, null)
  assert.equal(phones[1]!.closed, RELAY_CLOSE.tooMuch)
  assert.deepEqual(phones.map((p) => p.closed !== null), [false, true, false, false])
  // The computer lets it go too, and then meets the new one.
  assert.deepEqual(pc.json().slice(-2), [{ t: 'close', c: 1 }, { t: 'open', c: 4 }])
})

test('a full room gives the place of the oldest phone its computer does not know, and no place of one it knows', async () => {
  const { core, pc, phone } = await room({ ...pcHeaders(), [RELAY_PC_KNOWS_HEADER]: '1' })
  const phones: FakeSocket[] = []
  for (let i = 0; i < RELAY_LIMITS.phonesPerComputer; i++) phones.push(await phone())
  for (const p of phones) core.webSocketMessage(p, new ArrayBuffer(1))
  core.webSocketMessage(pc, JSON.stringify({ t: 'known', c: 0 }))
  const newer = await phone()
  assert.equal(newer.closed, null)
  assert.deepEqual(phones.map((p) => p.closed), [null, RELAY_CLOSE.tooMuch, null, null])
  assert.deepEqual(pc.json().slice(-2), [{ t: 'close', c: 1 }, { t: 'open', c: 4 }])
  // Still known after more frames; and with every phone known, a new one is turned away.
  core.webSocketMessage(phones[0]!, new ArrayBuffer(1))
  for (const c of [2, 3, 4]) core.webSocketMessage(pc, JSON.stringify({ t: 'known', c }))
  assert.equal((await phone()).closed, RELAY_CLOSE.tooMuch)
  assert.deepEqual([phones[0], phones[2], phones[3], newer].map((p) => p!.closed), [null, null, null, null])
})

test('a closed connection counts no more, though its other end has not answered the close', async () => {
  const { core, rt, pc, phone } = await room({ ...pcHeaders(), [RELAY_PC_KNOWS_HEADER]: '1' })
  const most = RELAY_LIMITS.phonesPerComputer
  const phones: FakeSocket[] = []
  const open = () => phones.filter((p) => p.closed === null).length
  for (let i = 0; i < most * 3; i++) {
    phones.push(await phone())
    assert.equal(open(), Math.min(i + 1, most))
  }
  // All known, and one closed by the computer: its place is free, and what it still sends goes nowhere.
  for (let c = most * 2; c < most * 3; c++) core.webSocketMessage(pc, JSON.stringify({ t: 'known', c }))
  core.webSocketMessage(pc, JSON.stringify({ t: 'close', c: most * 2 }))
  const before = pc.sent.length
  core.webSocketMessage(phones[most * 2]!, new ArrayBuffer(1))
  assert.equal(pc.sent.length, before)
  const newer = await phone()
  assert.equal(newer.closed, null)
  assert.equal(open(), most - 1)
  // The computer connected again: phones and frames go to its new connection.
  await core.fetch(req('pc', pcHeaders()))
  const again = rt.servers.at(-1)!
  const after = await phone()
  core.webSocketMessage(after, new ArrayBuffer(1))
  assert.deepEqual(again.json().map((m) => (m as { t: string }).t), ['open', 'data'])
})

test('the count of frames starts again each minute', async () => {
  const { core, rt, phone } = await room()
  const one = await phone()
  for (let i = 0; i < RELAY_LIMITS.framesPerMinute; i++) core.webSocketMessage(one, new ArrayBuffer(1))
  rt.clock += 60_000
  core.webSocketMessage(one, new ArrayBuffer(1))
  assert.equal(one.closed, null)
})

test('a phone that says nothing in time is let go; one that said hello stays', async () => {
  const { core, rt, st, phone } = await room()
  const quiet = await phone()
  rt.clock += 5_000
  const talker = await phone()
  core.webSocketMessage(talker, new ArrayBuffer(32))
  const late = await phone()
  // The first phone's time stays the alarm's: a later phone does not put it off.
  assert.equal(st.alarm(), rt.clock - 5_000 + RELAY_LIMITS.helloMs)
  rt.clock += RELAY_LIMITS.helloMs - 5_000
  await core.alarm()
  assert.equal(quiet.closed, RELAY_CLOSE.noHello)
  assert.equal(talker.closed, null)
  assert.equal(late.closed, null)
  // The one still to say hello is looked at again when its time is up.
  assert.equal(st.alarm(), rt.clock + 5_000)
})
