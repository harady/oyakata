import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { createServer as createTcpServer } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromBase64Url, relayPhoneHello, toBase64Url, type RelayChannel, type RelayMessage } from '@oyakata/core'
import { initRelay, relayAfterSleep, relayNetworkBack, relayNotReachedWhy, relayPhonesChanged, relayStatus, setRelay } from './main/relay.ts'

// The computer's side of the relay (see main/relay.ts), against a stand-in relay and a stand-in
// phone page: it connects with its invitation, meets a phone, and passes the phone's requests to
// the page and the answers back, sealed, without anything the relay could read.

/** A WebSocket connection to the stand-in relay, as the relay sees it: text frames only. */
interface RelaySide {
  path: string
  headers: IncomingHttpHeaders
  send(text: string): void
  close(code: number): void
  /** The next text from the computer that `want` takes, within a few seconds. */
  next(want: (text: string) => boolean): Promise<string>
}

/** The smallest WebSocket server that does: enough of RFC 6455 for one computer's text frames. */
function standInRelay(onConnect: (side: RelaySide) => void): Promise<{ server: Server; url: string }> {
  const server = createServer()
  server.on('upgrade', (req, socket: Socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    const texts: string[] = []
    const waiting: (() => void)[] = []
    let buffer = Buffer.alloc(0)
    const frame = (op: number, payload: Buffer) => {
      const n = payload.length
      const head = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.alloc(n < 65536 ? 4 : 10)
      if (n >= 126) {
        head[0] = 0x80 | op
        if (n < 65536) {
          head[1] = 126
          head.writeUInt16BE(n, 2)
        } else {
          head[1] = 127
          head.writeBigUInt64BE(BigInt(n), 2)
        }
      }
      if (!socket.destroyed) socket.write(Buffer.concat([head, payload]))
    }
    socket.on('data', (data: Buffer) => {
      buffer = Buffer.concat([buffer, data])
      for (;;) {
        if (buffer.length < 2) return
        const op = buffer[0]! & 0x0f
        let length = buffer[1]! & 0x7f
        let at = 2
        if (length === 126) {
          if (buffer.length < 4) return
          length = buffer.readUInt16BE(2)
          at = 4
        } else if (length === 127) {
          if (buffer.length < 10) return
          length = Number(buffer.readBigUInt64BE(2))
          at = 10
        }
        const mask = buffer.subarray(at, at + 4)
        at += 4
        if (buffer.length < at + length) return
        const payload = Buffer.from(buffer.subarray(at, at + length))
        for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!
        buffer = buffer.subarray(at + length)
        if (op === 1) {
          texts.push(payload.toString('utf8'))
          for (const wake of waiting.splice(0)) wake()
        } else if (op === 8) {
          frame(8, payload.subarray(0, 2))
          socket.end()
        } else if (op === 9) frame(10, payload)
      }
    })
    socket.on('error', () => {})
    onConnect({
      path: req.url ?? '',
      headers: req.headers,
      send: (text) => frame(1, Buffer.from(text)),
      close: (code) => {
        const payload = Buffer.alloc(2)
        payload.writeUInt16BE(code)
        frame(8, payload)
        socket.end()
      },
      next: (want) =>
        new Promise((done, fail) => {
          const timer = setTimeout(() => fail(new Error('Nothing came from the computer')), 5000)
          const look = () => {
            const i = texts.findIndex(want)
            if (i < 0) return void waiting.push(look)
            clearTimeout(timer)
            done(texts.splice(i, 1)[0]!)
          }
          look()
        }),
    })
  })
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })))
}

/** What the stand-in phone page was asked, and whether a stream it was giving was let go. */
const asked: { path: string; headers: IncomingHttpHeaders; body: string }[] = []
let streamLetGo = false
const BIG = 'あ'.repeat(300_000)

const page = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    asked.push({ path: req.url ?? '', headers: req.headers, body })
    if (req.url === '/api/events') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      const timer = setInterval(() => res.write('{"kind":"alive"}\n'), 20)
      res.on('close', () => {
        clearInterval(timer)
        streamLetGo = true
      })
      return
    }
    if (req.url === '/api/cut') {
      // Its answer begun, the page goes (as when the app quits in the middle of a stream).
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      res.write('{"kind":"first"}\n')
      setTimeout(() => res.socket?.destroy(), 100)
      return
    }
    if (req.url === '/api/big') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end(BIG)
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ path: req.url, body }))
  })
})
let pagePort = 0
const userData = mkdtempSync(join(tmpdir(), 'oyakata-relay-'))
const servers: Server[] = [page]
let changes = 0
/** The tokens of the phones paired. */
const paired = new Set(['Bearer phone-token'])
const start = (showPairedMs?: number, sayWhyAfterMs?: number) =>
  initRelay({ userData, mobilePort: () => pagePort, isPaired: (a) => !!a && paired.has(a), onChange: () => changes++, showPairedMs, sayWhyAfterMs })

after(() => {
  setRelay(false)
  for (const s of servers) {
    s.closeAllConnections()
    s.close()
  }
  rmSync(userData, { recursive: true, force: true })
})

async function until(check: () => boolean, what: string): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > 5000) throw new Error(`Never: ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** A phone met through the relay: what it asks, and the answers, opened in order. */
async function meetPhone(side: RelaySide, c: number): Promise<{ channel: RelayChannel; ask(message: RelayMessage): Promise<void>; answer(): Promise<RelayMessage> }> {
  const status = relayStatus()
  assert.ok(status.invite)
  const hello = await relayPhoneHello(status.invite)
  side.send(JSON.stringify({ t: 'open', c }))
  side.send(JSON.stringify({ t: 'data', c, d: toBase64Url(hello.hello) }))
  // What it tells the relay of this phone (`known`) is not for the phone.
  const isMine = (text: string) => (({ t, c: of }) => of === c && t !== 'known')(JSON.parse(text) as { t?: string; c?: number })
  const reply = JSON.parse(await side.next(isMine)) as { t: string; d: string }
  assert.equal(reply.t, 'data')
  const channel = await hello.finish(fromBase64Url(reply.d)!)
  assert.ok(channel, 'the phone made the same keys as the computer')
  return {
    channel,
    ask: async (message) => side.send(JSON.stringify({ t: 'data', c, d: toBase64Url(await channel.sealJson(message)) })),
    answer: async () => {
      const frame = JSON.parse(await side.next(isMine)) as { t: string; d: string }
      assert.equal(frame.t, 'data')
      const opened = await channel.openJson(fromBase64Url(frame.d)!)
      assert.ok(opened)
      return opened
    },
  }
}

/** Every answer to one request, to its end. */
async function wholeAnswer(answer: () => Promise<RelayMessage>): Promise<{ status: number; body: string; frames: number }> {
  const start = (await answer()) as { s: number }
  let body = ''
  let frames = 0
  for (;;) {
    const m = await answer()
    if ('end' in m) return { status: start.s, body, frames }
    body += (m as { b: string }).b
    frames++
  }
}

/** What is left of an answer once its start was read: up to its end. */
async function wholeAnswerRest(answer: () => Promise<RelayMessage>): Promise<void> {
  while (!('end' in (await answer())));
}

let side: RelaySide
let relayUrl = ''

test('nothing is shown or connected where no relay is set up', () => {
  start()
  assert.deepEqual(relayStatus(), { configured: false, state: 'off', phones: 0 })
  assert.equal(setRelay(true).state, 'off')
  // An address that is not HTTPS (and not on this computer) is not a relay.
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: 'http://relay.example', invite: 'x' }))
  assert.equal(relayStatus().configured, false)
})

test('the computer connects with its invitation and its own name, kept for next time', async () => {
  await new Promise<void>((done) => page.listen(0, '127.0.0.1', () => done()))
  pagePort = (page.address() as AddressInfo).port
  const sides: RelaySide[] = []
  const relay = await standInRelay((s) => sides.push(s))
  servers.push(relay.server)
  relayUrl = relay.url
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relayUrl, invite: 'the-invitation' }))
  assert.equal(relayStatus().configured, true)
  // One that is not whole is put aside, not written over, and a new one made.
  writeFileSync(join(userData, 'relay-identity.json'), '{"pcId":"not-whole"}')
  setRelay(true)
  await until(() => relayStatus().state === 'connected', 'connected')
  assert.equal(readFileSync(join(userData, 'relay-identity.json.unreadable'), 'utf8'), '{"pcId":"not-whole"}')
  side = sides[0]!
  const kept = JSON.parse(readFileSync(join(userData, 'relay-identity.json'), 'utf8')) as { pcId: string; pcSecret: string; publicKey: string }
  assert.equal(side.path, `/v1/pc/${kept.pcId}`)
  assert.equal(side.headers.authorization, 'Bearer the-invitation')
  assert.equal(side.headers['x-oyakata-pc-secret'], kept.pcSecret)
  // What the QR code needs: the relay, this computer's name and its public key (never its secret).
  assert.deepEqual(relayStatus().invite, { relay: relayUrl, pcId: kept.pcId, key: kept.publicKey })
  assert.ok(changes > 0)
})

test('a phone asks the phone page through the sealed channel, with its token and nothing else', async () => {
  const phone = await meetPhone(side, 1)
  await until(() => relayStatus().phones === 1, 'the phone counted')
  await phone.ask({ id: 1, m: 'GET', p: '/api/sessions', h: { Authorization: 'Bearer phone-token', 'tailscale-user-login': 'someone@example.com', cookie: 'a=b' } })
  const got = await wholeAnswer(phone.answer)
  assert.equal(got.status, 200)
  assert.deepEqual(JSON.parse(got.body), { path: '/api/sessions', body: '' })
  const seen = asked.at(-1)!
  assert.equal(seen.headers.authorization, 'Bearer phone-token')
  // Nothing that would say it came through Tailscale, nor anything else the phone made up.
  assert.equal(seen.headers['tailscale-user-login'], undefined)
  assert.equal(seen.headers.cookie, undefined)
  assert.equal(seen.headers.host, `127.0.0.1:${pagePort}`)

  await phone.ask({ id: 2, m: 'POST', p: '/api/act', h: { 'content-type': 'application/json' }, b: '{"say":"hello"}' })
  const posted = await wholeAnswer(phone.answer)
  assert.deepEqual(JSON.parse(posted.body), { path: '/api/act', body: '{"say":"hello"}' })
})

test('a large answer comes in frames the relay takes, and whole', async () => {
  const phone = await meetPhone(side, 2)
  await phone.ask({ id: 1, m: 'GET', p: '/api/big' })
  const got = await wholeAnswer(phone.answer)
  assert.equal(got.body, BIG)
  assert.ok(got.frames > 1, 'in more than one frame')
})

test('a stream goes on until the phone lets it go, and then the page stops giving it', async () => {
  const phone = await meetPhone(side, 3)
  streamLetGo = false
  await phone.ask({ id: 7, m: 'GET', p: '/api/events', h: { authorization: 'Bearer phone-token' } })
  assert.equal(((await phone.answer()) as { s: number }).s, 200)
  assert.match(((await phone.answer()) as { b: string }).b, /"alive"/)
  await phone.ask({ id: 7, abort: true })
  await until(() => streamLetGo, 'the stream let go')
})

test('a frame that does not open ends that phone, and the relay is told to close it', async () => {
  const phone = await meetPhone(side, 4)
  // Sealed for another count: as if the relay had dropped one.
  await phone.channel.sealJson({ id: 1, m: 'GET', p: '/api/sessions' })
  side.send(JSON.stringify({ t: 'data', c: 4, d: toBase64Url(await phone.channel.sealJson({ id: 2, m: 'GET', p: '/api/sessions' })) }))
  assert.deepEqual(JSON.parse(await side.next((t) => (JSON.parse(t) as { c?: number }).c === 4)), { t: 'close', c: 4 })
})

test('a hello that is not a key ends that phone', async () => {
  side.send(JSON.stringify({ t: 'open', c: 5 }))
  side.send(JSON.stringify({ t: 'data', c: 5, d: toBase64Url(new Uint8Array(7)) }))
  assert.deepEqual(JSON.parse(await side.next((t) => (JSON.parse(t) as { c?: number }).c === 5)), { t: 'close', c: 5 })
})

test('an answer cut off once begun ends once, with no second start', async () => {
  const phone = await meetPhone(side, 7)
  await phone.ask({ id: 1, m: 'GET', p: '/api/cut' })
  const said: RelayMessage[] = []
  for (;;) {
    const m = await phone.answer()
    said.push(m)
    if ('end' in m) break
  }
  assert.deepEqual(
    said.map((m) => ('s' in m ? `s${m.s}` : 'end' in m ? 'end' : 'b')),
    ['s200', 'b', 'end'],
  )
  // Nothing more for it after its end: the next answer is to the next request.
  await phone.ask({ id: 2, m: 'GET', p: '/api/sessions' })
  const next = (await phone.answer()) as { id: number; s: number }
  assert.deepEqual([next.id, next.s], [2, 200])
  await wholeAnswerRest(phone.answer)
  side.send(JSON.stringify({ t: 'close', c: 7 }))
})

test('with the phone page closed, a phone is told so', async () => {
  const phone = await meetPhone(side, 6)
  const port = pagePort
  pagePort = 0
  await phone.ask({ id: 1, m: 'GET', p: '/api/sessions' })
  const got = await wholeAnswer(phone.answer)
  pagePort = port
  assert.equal(got.status, 503)
})

test('a phone the relay lets go is no longer counted', async () => {
  const before = relayStatus().phones
  assert.ok(before > 0)
  for (const c of [1, 2, 3, 6]) side.send(JSON.stringify({ t: 'close', c }))
  await until(() => relayStatus().phones === 0, 'no phones')
})

test('an invitation the relay does not take is said, and not tried again', async () => {
  setRelay(false)
  assert.equal(relayStatus().state, 'off')
  const refused = await standInRelay((s) => s.close(4401))
  servers.push(refused.server)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: refused.url, invite: 'not-this-one' }))
  setRelay(true)
  await until(() => relayStatus().state === 'error', 'refused')
  relayNetworkBack()
  assert.equal(relayStatus().state, 'error')
  assert.equal(relayStatus().error, 'The relay did not take the invitation.')
  assert.equal(relayStatus().invite, undefined)
})

test('a connection that drops is tried again, and one taken by this computer elsewhere is not', async () => {
  setRelay(false)
  let tries = 0
  const sides: RelaySide[] = []
  const flaky = await standInRelay((s) => {
    // The first goes as a relay restarting would; the second stays.
    if (++tries === 1) s.close(1001)
    else sides.push(s)
  })
  servers.push(flaky.server)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: flaky.url, invite: 'the-invitation' }))
  setRelay(true)
  // The first is connected too, for the moment before it is closed: that one is not waited for.
  await until(() => tries === 2 && relayStatus().state === 'connected', 'connected on the second try')
  // The same computer connected again from somewhere else: taking it back would only go on and on.
  sides[0]!.close(4000)
  await until(() => relayStatus().state === 'error', 'let go for good')
  assert.equal(relayStatus().error, 'This computer connected to the relay from somewhere else.')
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(tries, 2, 'not tried again')
})

test('network changes bring forward one ordinary retry and leave a busy relay alone', async () => {
  setRelay(false)
  const sides: RelaySide[] = []
  const relay = await standInRelay((s) => sides.push(s))
  servers.push(relay.server)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'the-invitation' }))
  const online = () => {
    const before = changes
    for (let i = 0; i < 10; i++) relayNetworkBack()
    return changes - before
  }
  assert.equal(online(), 0, 'off')
  setRelay(true)
  await until(() => relayStatus().state === 'connected', 'connected')
  assert.equal(online(), 0, 'the live connection stays')
  sides[0]!.close(4429)
  await until(() => !!relayStatus().error, 'busy')
  assert.equal(online(), 0, 'keep the busy wait')
  await until(() => sides.length === 2 && relayStatus().state === 'connected', 'ordinary retry after busy')
  sides[1]!.close(1001)
  await until(() => relayStatus().state === 'connecting', 'waiting')
  assert.equal(online(), 1, 'one try now across all windows')
  await until(() => sides.length === 3 && relayStatus().state === 'connected', 'back online')
  sides[2]!.close(1001)
  await until(() => relayStatus().state === 'connecting', 'lost again')
  assert.equal(online(), 0, 'a flapping network cannot keep skipping the wait')
  await until(() => sides.length === 4 && relayStatus().state === 'connected', 'the normal timer still runs')
  setRelay(false)
})

test('the computer awake again connects anew at once, whatever became of the old connection', async () => {
  const sides: RelaySide[] = []
  const relay = await standInRelay((s) => sides.push(s))
  servers.push(relay.server)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'the-invitation' }))
  setRelay(false)
  relayAfterSleep()
  assert.equal(relayStatus().state, 'off', 'turned off, it stays off')
  setRelay(true)
  await until(() => relayStatus().state === 'connected', 'connected')
  await meetPhone(sides[0]!, 1)
  assert.equal(relayStatus().phones, 1)
  relayAfterSleep()
  assert.equal(relayStatus().phones, 0, 'the phones of the old connection are gone with it')
  await until(() => sides.length === 2 && relayStatus().state === 'connected', 'connected anew')
  // The old one closing late changes nothing.
  sides[0]!.close(4000)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(relayStatus().state, 'connected')
  await meetPhone(sides[1]!, 1)
})

test('a phone that does not show in time that it is paired is let go; one that did stays, until it is removed', async () => {
  const sides: RelaySide[] = []
  const relay = await standInRelay((s) => sides.push(s))
  servers.push(relay.server)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'the-invitation' }))
  start(300)
  setRelay(false)
  setRelay(true)
  await until(() => relayStatus().state === 'connected', 'connected')
  const at = sides[0]!
  const of = (c: number) => (text: string) => (JSON.parse(text) as { c?: number }).c === c
  const own = await meetPhone(at, 1)
  await own.ask({ id: 1, m: 'GET', p: '/api/sessions', h: { authorization: 'Bearer phone-token' } })
  assert.deepEqual(JSON.parse(await at.next(of(1))), { t: 'known', c: 1 })
  await wholeAnswerRest(own.answer)
  // Asking without a token, or with one not known, is not enough.
  const other = await meetPhone(at, 2)
  await other.ask({ id: 1, m: 'GET', p: '/api/sessions', h: { authorization: 'Bearer someone-else' } })
  await wholeAnswerRest(other.answer)
  assert.deepEqual(JSON.parse(await at.next(of(2))), { t: 'close', c: 2 })
  await new Promise((r) => setTimeout(r, 400))
  assert.equal(relayStatus().phones, 1, 'the paired one stays')
  // Another phone removed changes nothing for it; removed itself, it is answered once more, then let go.
  relayPhonesChanged()
  await new Promise((r) => setTimeout(r, 400))
  assert.equal(relayStatus().phones, 1)
  paired.clear()
  relayPhonesChanged()
  await own.ask({ id: 2, m: 'GET', p: '/api/sessions', h: { authorization: 'Bearer phone-token' } })
  await wholeAnswerRest(own.answer)
  assert.deepEqual(JSON.parse(await at.next(of(1))), { t: 'close', c: 1 })
  assert.equal(relayStatus().phones, 0)
  paired.add('Bearer phone-token')
  start()
})

test('turned off, it lets the relay go', async () => {
  const sides: RelaySide[] = []
  const relay = await standInRelay((s) => sides.push(s))
  servers.push(relay.server)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'the-invitation' }))
  setRelay(false)
  setRelay(true)
  await until(() => relayStatus().state === 'connected', 'connected again')
  // The same name and keys as before.
  assert.ok(existsSync(join(userData, 'relay-identity.json')))
  assert.equal(sides[0]!.path, `/v1/pc/${(JSON.parse(readFileSync(join(userData, 'relay-identity.json'), 'utf8')) as { pcId: string }).pcId}`)
  setRelay(false)
  assert.equal(relayStatus().state, 'off')
})

test('a relay not reached for a while says what may be in the way, and keeps trying', async () => {
  setRelay(false)
  // A port nothing listens on: every try fails at once.
  const gone = createServer()
  await new Promise<void>((r) => gone.listen(0, '127.0.0.1', () => r()))
  const port = (gone.address() as AddressInfo).port
  await new Promise((r) => gone.close(r))
  start(undefined, 0)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, invite: 'the-invitation' }))
  setRelay(true)
  await until(() => !!relayStatus().error, 'a reason')
  assert.equal(relayStatus().state, 'connecting')
  assert.equal(relayStatus().error, relayNotReachedWhy(''))
  setRelay(false)
  start()
})

test('why a try failed is read from what undici tells of it, for the relay only', async (t) => {
  setRelay(false)
  // Takes the connection and drops it: the WebSocket fails with no reason of its own.
  const dropping = createTcpServer((s) => s.destroy())
  await new Promise<void>((r) => dropping.listen(0, '127.0.0.1', () => r()))
  // Closed even when the test fails, or the open server keeps the run going.
  t.after(() => dropping.close())
  start(undefined, 0)
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: `http://127.0.0.1:${(dropping.address() as AddressInfo).port}`, invite: 'the-invitation' }))
  setRelay(true)
  const told = channel('undici:client:connectError')
  // Another host's failure is not the relay's.
  told.publish({ connectParams: { hostname: 'elsewhere.example' }, error: Object.assign(new Error('Proxy response (407) !== 200 when HTTP Tunneling'), { code: 'UND_ERR_ABORTED' }) })
  told.publish({ connectParams: { hostname: '127.0.0.1' }, error: Object.assign(new Error('self-signed certificate in certificate chain'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }) })
  await until(() => !!relayStatus().error, 'a reason')
  assert.match(relayStatus().error!, /certificate is not trusted/)
  setRelay(false)
  start()
})

test('the reason fits what the last try was told', () => {
  assert.match(relayNotReachedWhy('Proxy response (407) !== 200 when HTTP Tunneling'), /user name and password/)
  assert.match(relayNotReachedWhy('self-signed certificate in certificate chain SELF_SIGNED_CERT_IN_CHAIN'), /certificate is not trusted/)
  assert.match(relayNotReachedWhy('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), /certificate is not trusted/)
  assert.match(relayNotReachedWhy('connect ECONNREFUSED'), /has not answered for a while/)
  assert.match(relayNotReachedWhy(''), /proxy settings if the network goes through one/)
})
