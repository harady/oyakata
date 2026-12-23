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
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { standInRelay } from './standInRelay.mjs'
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

const { relay, computers, url: relayUrl } = await standInRelay()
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
    await until(async () => (i = computer.texts.findIndex(mine)) >= 0, 20_000)
    if (i < 0) return null
    const envelope = JSON.parse(computer.texts.splice(i, 1)[0])
    // For the relay: the computer knows this phone.
    return envelope.t === 'known' ? next() : envelope
  }
  const hello = await relayPhoneHello(invite)
  computer.send(JSON.stringify({ t: 'open', c }))
  computer.send(JSON.stringify({ t: 'data', c, d: toBase64Url(hello.hello) }))
  const reply = await next()
  const channel = reply?.t === 'data' ? await hello.finish(fromBase64Url(reply.d)) : null
  let id = 0
  return {
    channel,
    next,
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

  check('the relay is told it is a paired phone', computer.all.includes(JSON.stringify({ t: 'known', c: 1 })))
  // Removed on the computer, it is let go a moment later, and so is one that never shows it is paired.
  const stranger = await phoneThroughRelay(computer, invite, 2)
  await modal.locator('.mobile-devices li').getByRole('button', { name: 'Remove' }).click()
  check('a phone that does not show it is paired is let go', (await stranger.next())?.t === 'close')
  check('a phone removed here is let go too', (await phone.next())?.t === 'close')
  check('and no phone is counted', await until(async () => !(await modal.locator('[data-relay-state="connected"]').innerText()).includes('Phones through it now: 1')))

  await relayBox.uncheck()
  check('turned off, it lets the relay go', await until(async () => connected().length === 0))
  check('and is kept off', await until(async () => saved().settings?.mobileRelay === undefined))
  await relayBox.check()
  check('on again, it connects again', await until(async () => connected().length === 1))
  // Opening the page goes by what is kept.
  await until(async () => saved().settings?.mobileRelay === true)
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).uncheck()
  check('with the phone’s page closed, it lets the relay go too', await until(async () => connected().length === 0))
  // Saved as closed before it is opened again: what is read below is then the last change, not the one before it.
  check('and is kept closed', await until(async () => saved().settings?.mobile === undefined))
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
  check('opened again, it connects again', await until(async () => connected().length === 1))
  // Kept before the app is closed below, so the next start finds it.
  check('and it is kept open for the next start', await until(async () => saved().settings?.mobile === true && saved().settings?.mobileRelay === true))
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
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const connects = await until(async () => fresh().length === 1, 20_000)
  check('at the next start, it connects to the relay by itself', connects,
    `${fresh().length} new, ${connected().length} open${connects ? '' : `; saved: ${JSON.stringify(saved().settings)}; the page and the relay: ${JSON.stringify(await page.evaluate(async () => [await window.oyakata.mobileStatus(), await window.oyakata.relayStatus()]))}`}`)
  check('with the same name as before', fresh()[0]?.path === before, `${fresh()[0]?.path} ${before}`)
} finally {
  await app.close().catch(() => {})
  relay.closeAllConnections()
  relay.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
