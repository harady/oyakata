// End-to-end check of the phone's way in through a relay (see main/relay.ts): with a relay set up
// on this computer (relay.json), Settings → Phone offers it; turned on, the app connects to the
// relay with its invitation, and the pairing QR code is the relay's page with this computer's
// name and key; a phone that meets the computer through the relay pairs and lists the sessions,
// sealed all the way. Turned off, or the phone's page closed, it lets the relay go; at the next
// start it connects again by itself. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-relay.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The relay is a stand-in on this computer, and this script is the
// phone: it seals and opens with the same code the phone's page uses (relay.ts in @oyakata/core).
// Tailscale is never asked: a test run is given one that runs but does not serve the page, so a
// phone can pair only through the relay.

import { _electron as electron } from 'playwright-core'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const { fromBase64Url, parseRelayInvite, relayPhoneHello, toBase64Url } = await import(pathToFileURL(join(repo, 'packages/core/src/relay.ts')).href)
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'web')
mkdirSync(work)
const port = 20000 + Math.floor(Math.random() * 20000)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

// The stand-in relay: the smallest WebSocket server that does (text frames, as the computer sends).
const computers = []
const relay = createServer()
relay.on('upgrade', (req, socket) => {
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  // `texts` are those not yet read; `all`, everything the computer sent.
  const computer = { path: req.url, headers: req.headers, texts: [], all: [], closed: false }
  const frame = (op, payload) => {
    const n = payload.length
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), Buffer.from(BigInt(n).toString(16).padStart(16, '0'), 'hex')])
    if (!socket.destroyed) socket.write(Buffer.concat([head, payload]))
  }
  computer.send = (text) => frame(1, Buffer.from(text))
  let buffer = Buffer.alloc(0)
  socket.on('data', (data) => {
    buffer = Buffer.concat([buffer, data])
    for (;;) {
      if (buffer.length < 2) return
      const op = buffer[0] & 0x0f
      let length = buffer[1] & 0x7f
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
      if (buffer.length < at + 4 + length) return
      const mask = buffer.subarray(at, at + 4)
      const payload = Buffer.from(buffer.subarray(at + 4, at + 4 + length))
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
      buffer = buffer.subarray(at + 4 + length)
      if (op === 1) {
        computer.texts.push(payload.toString('utf8'))
        computer.all.push(payload.toString('utf8'))
      }
      else if (op === 8) {
        frame(8, payload.subarray(0, 2))
        socket.end()
      }
    }
  })
  socket.on('close', () => (computer.closed = true))
  socket.on('error', () => {})
  computers.push(computer)
})
await new Promise((done) => relay.listen(0, '127.0.0.1', done))
const relayUrl = `http://127.0.0.1:${relay.address().port}`
const connected = () => computers.filter((c) => !c.closed)

writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relayUrl, invite: 'e2e-invitation' }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_docs', vendor: 'shell', cwd: work, title: 'Docs', createdAt: 2, lastActiveAt: Date.now() - 60_000 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: {
      ...process.env,
      OYAKATA_USER_DATA: userData,
      OYAKATA_HIDDEN: '1',
      OYAKATA_LANGUAGE: 'en',
      OYAKATA_MOBILE_PORT: String(port),
      OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
    },
  })
const shot = async (app, name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}

/** This script as a phone, through the relay: meets the computer, then asks it as the phone's page does. */
async function phoneThroughRelay(computer, invite, c) {
  const mine = (text) => JSON.parse(text).c === c
  const next = async () => {
    let i = -1
    await until(async () => (i = computer.texts.findIndex(mine)) >= 0, 10_000)
    return i < 0 ? null : JSON.parse(computer.texts.splice(i, 1)[0])
  }
  const hello = await relayPhoneHello(invite)
  computer.send(JSON.stringify({ t: 'open', c }))
  computer.send(JSON.stringify({ t: 'data', c, d: toBase64Url(hello.hello) }))
  const reply = await next()
  const channel = reply?.t === 'data' ? await hello.finish(fromBase64Url(reply.d)) : null
  let id = 0
  return {
    channel,
    /** One request, and its whole answer. */
    async ask(m, p, h, b) {
      const n = ++id
      computer.send(JSON.stringify({ t: 'data', c, d: toBase64Url(await channel.sealJson({ id: n, m, p, ...(h ? { h } : {}), ...(b ? { b } : {}) })) }))
      let status = 0
      let body = ''
      for (;;) {
        const frame = await next()
        if (frame?.t !== 'data') return { status: 0, body, frame }
        const message = await channel.openJson(fromBase64Url(frame.d))
        if (!message) return { status: -1, body }
        if ('s' in message) status = message.s
        else if ('end' in message) return { status, body }
        else if ('b' in message) body += message.b
      }
    },
  }
}

let app = await launch()
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  const relayBox = modal.getByRole('checkbox', { name: 'Reach it through the relay too' })
  check('with the phone’s page closed, the relay is not offered yet', (await relayBox.count()) === 0)
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
  check('opened, a relay set up on this computer is offered', await relayBox.waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('off until turned on: nothing connects', !(await relayBox.isChecked()) && connected().length === 0)
  check('with Tailscale not serving it, there is no pairing yet', await modal.getByRole('button', { name: 'Show a pairing code' }).isDisabled())

  await relayBox.check()
  check('turned on, the app connects to the relay', await until(async () => connected().length === 1))
  const computer = connected()[0]
  check('with the invitation, and a secret of its own', computer?.headers.authorization === 'Bearer e2e-invitation' && /^[A-Za-z0-9_-]{22,}$/.test(computer?.headers['x-oyakata-pc-secret'] ?? ''))
  check('at its own name', /^\/v1\/pc\/[A-Za-z0-9_-]{22,}$/.test(computer?.path ?? ''), computer?.path)
  check('and says it is connected', await until(async () => (await modal.locator('[data-relay-state="connected"]').count()) === 1))
  check('kept on for the next start', await until(async () => saved().settings?.mobileRelay === true))

  await modal.getByRole('button', { name: 'Show a pairing code' }).click()
  const qr = modal.locator('.mobile-qr')
  await qr.waitFor()
  const qrText = (await qr.getAttribute('data-text')) ?? ''
  const invite = parseRelayInvite(qrText)
  check('the QR code is the relay’s page, with this computer’s name and key after “#”', qrText.startsWith(`${relayUrl}/#pc=`) && !!invite && computer.path === `/v1/pc/${invite.pcId}` && !!invite.code, qrText)
  await shot(app, 'mobile-relay-1-settings.png')

  // The phone, through the relay: it meets the computer, pairs with the code, and lists the sessions.
  const phone = await phoneThroughRelay(computer, invite, 1)
  check('a phone meets the computer through the relay, with the key in the QR code', !!phone.channel)
  const paired = await phone.ask('POST', '/api/pair', { 'content-type': 'application/json' }, JSON.stringify({ code: invite.code, name: 'Phone through the relay' }))
  const token = paired.status === 200 ? JSON.parse(paired.body).token : ''
  check('it pairs with the code in the QR code', !!token, `${paired.status} ${paired.body.slice(0, 80)}`)
  const sessions = await phone.ask('GET', '/api/sessions', { authorization: `Bearer ${token}` })
  check('and lists the sessions, sealed all the way', sessions.status === 200 && sessions.body.includes('"Docs"'), `${sessions.status} ${sessions.body.slice(0, 80)}`)
  check('nothing the relay saw holds them', !computer.all.concat(JSON.stringify(computer.headers)).some((t) => t.includes('Docs') || t.includes(token)))
  check('without its token, the phone gets nothing', (await phone.ask('GET', '/api/sessions')).status === 401)
  // A photo as big as the phone may send (see MOBILE_PHOTO_BYTES) is one request, and goes through in one frame.
  const photo = await phone.ask('POST', '/api/photo', { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, JSON.stringify({ mime: 'image/jpeg', data: Buffer.alloc(640 * 1024, 7).toString('base64') }))
  check('a photo as big as the phone sends goes through the relay', photo.status === 200 && JSON.parse(photo.body || '{}').ok === true, `${photo.status} ${photo.body.slice(0, 80)}`)
  check('the computer lists the phone paired', await until(async () => (await modal.locator('.mobile-devices li').count()) === 1))
  check('and how many phones are through the relay', await until(async () => (await modal.locator('[data-relay-state="connected"]').innerText()).includes('Phones through it now: 1')))
  await shot(app, 'mobile-relay-2-paired.png')

  await relayBox.uncheck()
  check('turned off, it lets the relay go', await until(async () => connected().length === 0))
  check('and is kept off', await until(async () => saved().settings?.mobileRelay === undefined))
  await relayBox.check()
  check('on again, it connects again', await until(async () => connected().length === 1))
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).uncheck()
  check('with the phone’s page closed, it lets the relay go too', await until(async () => connected().length === 0))
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
  check('opened again, it connects again', await until(async () => connected().length === 1))
} finally {
  await app.close().catch(() => {})
}

// Quit, it lets the relay go; at the next start, it connects again by itself, with the same name.
const before = computers.at(-1)?.path
check('quit, it lets the relay go', await until(async () => connected().length === 0), `${connected().length} still open`)
const fromBefore = computers.length
const fresh = () => computers.slice(fromBefore).filter((c) => !c.closed)
app = await launch()
try {
  await (await app.firstWindow()).waitForSelector('.sidebar')
  check('at the next start, it connects to the relay by itself', await until(async () => fresh().length === 1, 20_000), `${fresh().length} new, ${connected().length} open`)
  check('with the same name as before', fresh()[0]?.path === before, `${fresh()[0]?.path} ${before}`)
} finally {
  await app.close().catch(() => {})
  relay.closeAllConnections()
  relay.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
