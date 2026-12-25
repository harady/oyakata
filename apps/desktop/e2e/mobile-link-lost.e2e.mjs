// End-to-end check of the phone's page when its connection goes (see renderer/src/mobile/linkWatch.ts):
// through a relay, the network is lost without a word, as when a phone changes from Wi-Fi to the
// mobile network or its screen was off. A message sent then is given back, not lost; the page
// notices, connects again and shows what is new; shown again after a break, it does so at once. With
// the computer gone it says why and keeps the list it had, also when opened like that, and when
// nothing serves the page; and it comes back by itself when the app is started again. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-link-lost.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The relay is a stand-in on this computer, which also serves the
// phone's page; the phone is a window of the phone's size with no bridge to the app.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { standInRelay } from './standInRelay.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const { fromBase64Url, newRelayKeyPair, relayInviteUrl, relayPcAccept, relayRandomId, toBase64Url } = await import(pathToFileURL(join(repo, 'packages/core/src/relay.ts')).href)
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const phoneData = tempFolder()
const work = join(userData, 'web')
mkdirSync(work)
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const conversation = 'c1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
writeFileSync(
  join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), cwd: work, message: { role: 'user', content: 'Hello' } },
    { type: 'assistant', uuid: 'a1', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Hello from the agent' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)
// A stand-in for Claude Code that only runs: what matters here is the way to it.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
process.stdout.write('\\x1b[?2004h' + 'stand-in agent ready\\r\\n')
process.stdin.setRawMode?.(true)
process.stdin.resume()
`,
)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' }
/** The relay cannot be reached: not even the page is served. */
let unreachable = false
let desktopAway = false
const refused = []
const relay = await standInRelay((req, res) => {
  if (unreachable) return req.socket.destroy()
  const path = new URL(req.url, 'http://relay').pathname
  const file = join(appDir, 'out/renderer', path === '/' ? 'mobile.html' : path)
  if (!existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
}, () => !unreachable, () => {
  if (desktopAway) refused.push(Date.now())
  return !desktopAway
})

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
/** How long until `fn` holds, in ms; Infinity when it does not in time. */
const until = async (fn, timeout = 10_000) => {
  const start = Date.now()
  for (; Date.now() - start < timeout; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return Date.now() - start
  return Infinity
}
const took = (ms) => (ms === Infinity ? 'never' : `${(ms / 1000).toFixed(1)} s`)

writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'e2e-invitation' }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_build', vendor: 'claude', cwd: work, title: 'Build', createdAt: 1, lastActiveAt: Date.now() - 60_000, vendorSessionId: conversation, view: 'chat' },
      { id: 's_docs', vendor: 'shell', cwd: work, title: 'Docs', createdAt: 2, lastActiveAt: Date.now() - 120_000 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, mobileRelay: true, commands: { claude: `node '${agent}'` }, trustedFolders: [work] },
  }),
)
const port = 20000 + Math.floor(Math.random() * 20000)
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
      CLAUDE_CONFIG_DIR: claudeHome,
      OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
    },
  })

// The phone outlives the app here, so it is a window of a process of its own.
const phoneMain = join(phoneData, 'main.cjs')
writeFileSync(
  phoneMain,
  `const { app, BrowserWindow } = require('electron')
app.setPath('userData', ${JSON.stringify(join(phoneData, 'browser'))})
app.commandLine.appendSwitch('lang', 'en')
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
  w.once('ready-to-show', () => w.showInactive())
  void w.loadURL('about:blank')
})
`,
)
/** Another computer at the same relay, as far as a phone can tell: what it is asked, and its link. */
async function otherComputer() {
  const pcId = relayRandomId()
  const keys = await newRelayKeyPair()
  const asked = []
  const channels = new Map()
  const socket = new WebSocket(`${relay.url.replace('http', 'ws')}/v1/pc/${pcId}`)
  await new Promise((done) => (socket.onopen = done))
  let queue = Promise.resolve()
  const take = async ({ t, c, d }) => {
    if (t !== 'data') return
    const say = (bytes) => socket.send(JSON.stringify({ t: 'data', c, d: toBase64Url(bytes) }))
    const channel = channels.get(c)
    if (!channel) {
      const met = await relayPcAccept(keys.privateKey, pcId, fromBase64Url(d))
      channels.set(c, met.channel)
      return say(met.reply)
    }
    const message = await channel.openJson(fromBase64Url(d))
    if (!message?.m) return
    asked.push(message)
    const answer = message.p === '/api/pair' ? { token: 'token-of-the-other-computer' } : {}
    say(await channel.sealJson({ id: message.id, s: 200, h: { 'content-type': 'application/json' } }))
    say(await channel.sealJson({ id: message.id, b: JSON.stringify(answer) }))
    say(await channel.sealJson({ id: message.id, end: true }))
  }
  socket.onmessage = (e) => (queue = queue.then(() => take(JSON.parse(e.data))))
  return { asked, close: () => socket.close(), link: relayInviteUrl({ relay: relay.url, pcId, key: keys.publicKey, code: 'code-of-the-other' }) }
}

let app = await launch()
const phoneApp = await electron.launch({ executablePath: electronPath, args: [phoneMain] })
const shot = async (name) => {
  const png = await phoneApp.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await modal.locator('[data-relay-state="connected"]').waitFor()
  await modal.getByRole('button', { name: 'Show a pairing code' }).click()
  const qr = modal.locator('.mobile-qr')
  await qr.waitFor()
  const address = await qr.getAttribute('data-text')
  await page.keyboard.press('Escape')

  const phone = await phoneApp.firstWindow()
  await phone.clock.install()
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  await phone.goto(address)
  const rows = phone.locator('.phone-session .ps-title')
  const lost = phone.locator('.phone-lost')
  check('the phone pairs through the relay and lists the sessions', (await until(async () => (await rows.count()) === 2)) < Infinity)
  check('nothing says it is lost while it is not', (await lost.count()) === 0)
  const rename = async (to) => {
    await page.locator('.sidebar .session[data-session-id="s_docs"]').first().click({ button: 'right' })
    await page.locator('.session-menu .menu-item', { hasText: 'Rename…' }).click()
    await page.locator('.sidebar input').fill(to)
    await page.locator('.sidebar input').press('Enter')
  }
  const shows = (title, timeout) => until(async () => (await rows.allInnerTexts()).includes(title), timeout)

  // A message sent while the network is gone, though nothing says so yet.
  await page.locator('.sidebar .session', { hasText: 'Build' }).click()
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  const box = phone.locator('.phone-chat .composer-box textarea')
  check('a chat opens', (await until(async () => (await phone.locator('.phone-chat .chat').innerText()).includes('Hello from the agent'))) < Infinity)
  check('and can be written to', (await until(() => box.isEnabled(), 20_000)) < Infinity)
  relay.silence(true)
  await box.fill('Are you there?')
  await box.press('Enter')
  // The slow request starts a probe, which has its own deadline. Count both
  // jumps against the original limit, leaving the network on real time.
  await phone.clock.fastForward(4_000)
  await phone.clock.fastForward(4_000)
  const back = 8_000 + await until(async () => (await phone.locator('.waiting-message').innerText()).includes('Are you there?'), 12_000)
  check('a message that did not reach the computer waits in a card', back < 15_000 && (await box.inputValue()) === '', took(back))
  check('and the chat says the connection is gone', (await until(async () => (await lost.innerText()).includes('Reconnecting'))) < Infinity)
  await shot('mobile-link-lost-1-chat.png')
  relay.silence()
  await phone.evaluate(() => window.dispatchEvent(new Event('online')))
  // Not once the connection begun out of coverage has run out of time (10 s).
  const found = await until(async () => (await lost.count()) === 0, 15_000)
  check('back on the network, it connects at once and says so no more', found < 6_000, took(found))
  await phone.goBack()

  // Lost without a word and nobody touching it: noticed by itself.
  relay.silence()
  await rename('Docs 2')
  await phone.clock.fastForward(4_000)
  await phone.clock.fastForward(4_000)
  const quiet = 8_000 + await shows('Docs 2', 37_000)
  check('lost without a word, it notices and shows what is new', quiet < 30_000, took(quiet))

  // The screen on again, or another network: at once.
  relay.silence()
  await rename('Docs 3')
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const awake = await shows('Docs 3', 20_000)
  check('shown again, it connects anew at once', awake < 6_000, took(awake))

  // Only the computer loses its route to the test relay. Wi-Fi comes up after
  // the wake event, just after a failed attempt. The phone stays connected to its network.
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit('suspend'))
  desktopAway = true
  for (const pc of relay.computers) if (!pc.closed) pc.cut()
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
  const startGap = Date.now()
  await phone.clock.fastForward(15000)
  await phone.clock.fastForward(4000)
  await until(async () => refused.length >= 5, 23000)
  console.log('TRIP before online', JSON.stringify({ attempts: refused.map((x) => x - startGap), phone: await lost.allTextContents(), list: await rows.count() }))
  await rename('After travelling')
  desktopAway = false
  const backAt = Date.now()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const linkMs = await until(async () => relay.computers.some((pc) => !pc.closed), 25000)
  console.log('TRIP computer link', JSON.stringify({ linkMs, count: relay.computers.filter((pc) => !pc.closed).length, phone: await lost.allTextContents() }))
  const fresh = await shows('After travelling', 25000)
  console.log('TRIP phone fresh', JSON.stringify({ fresh: Number.isFinite(fresh), totalMs: Date.now() - backAt, live: relay.computers.filter((pc) => !pc.closed).length, phone: await lost.allTextContents() }))
  await rename('Docs 3')
  await shows('Docs 3', 15000)

  const advice = (reason, action) => until(async () => {
    const text = await lost.innerText()
    return text.includes(reason) && text.includes(action)
  }, 20_000)

  // The app closed: why, and the list as it was, also when the page is opened like that.
  await app.close()
  // The relay keeps the old socket open. Let the quiet link miss its reply.
  await phone.clock.fastForward(15_000)
  await phone.clock.fastForward(4_000)
  const why = 'The computer is not connected to the relay.'
  check('with the computer gone, it says how to reconnect', (await advice(why, 'Wake the computer and open Oyakata.')) < Infinity)
  check('and keeps the list', (await rows.count()) === 2)
  await phone.reload()
  check('opened then, it shows the list as last seen', (await until(async () => (await rows.allInnerTexts()).includes('Docs 3'))) < Infinity)
  check('and why nothing new comes', (await until(async () => (await lost.innerText()).includes(why), 20_000)) < Infinity)
  await shot('mobile-link-lost-2-opened-without.png')
  check('since when, and nothing to start', (await lost.innerText()).includes('Last seen at') && (await phone.getByRole('button', { name: 'New session' }).isDisabled()))
  // Nothing serves the page either: the one kept on the phone opens.
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  unreachable = true
  await phone.reload()
  check('with nothing to serve the page, it opens all the same, with the list', (await until(async () => (await rows.allInnerTexts()).includes('Docs 3'), 20_000)) < Infinity)
  check('and says since when', (await until(async () => (await lost.innerText()).includes('Last seen at'), 20_000)) < Infinity)
  check('the phone cannot reach the relay', (await advice('The relay could not be reached.', 'Check your internet connection and the relay address.')) < Infinity)
  await shot('mobile-link-lost-3-no-page.png')
  unreachable = false
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  check('nothing is wider than the phone', wide <= 0, String(wide))
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const again = await until(async () => (await phone.locator('.phone-link.on').count()) === 1 && (await lost.count()) === 0, 30_000)
  check('the app started again, the phone comes back by itself', again < 15_000, took(again))

  // The link of another computer: asked about, with nothing sent there, and left alone.
  const other = await otherComputer()
  const openLink = async () => {
    await phone.goto('about:blank')
    await phone.goto(other.link)
  }
  const ownToken = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const question = phone.getByRole('alertdialog')
  await openLink()
  await question.waitFor()
  check('the link of another computer is asked about', (await question.innerText()).includes('This link is for another computer.'))
  await shot('mobile-link-lost-5-other.png')
  await question.getByRole('button', { name: 'Stay with the current computer' }).click()
  check('staying, the phone goes on with its own computer', (await shows('Docs 3', 15_000)) < Infinity && (await until(async () => (await phone.locator('.phone-link.on').count()) === 1)) < Infinity)
  check('and nothing was sent to the other one', other.asked.length === 0, other.asked.map((m) => m.p).join(' '))
  await openLink()
  await question.waitFor()
  await phone.reload()
  check('a question left unanswered changes nothing', (await until(async () => (await phone.locator('.phone-link.on').count()) === 1, 15_000)) < Infinity && (await question.count()) === 0 && other.asked.length === 0)

  // Keep the computer on the relay, but have its local HTTP server return a gateway error.
  // Only this process is affected and it is closed below.
  await app.evaluate(() => {
    const { Server } = process.getBuiltinModule('node:http')
    const emit = Server.prototype.emit
    Server.prototype.emit = function (event, ...args) {
      if (event === 'request' && args[0].url === '/api/pair') {
        args[1].writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'private pairing details' }))
        return true
      }
      if (event === 'request' && args[0].url === '/api/events') {
        args[1].writeHead(503).end('private response details')
        return true
      }
      return emit.call(this, event, ...args)
    }
  })
  await phone.reload()
  check('the computer answers but the app is unavailable', (await advice('Oyakata on the computer is not responding.', 'Check Settings → Phone on the computer and try again.')) < Infinity)
  check('no server details or relay address appear', !(await lost.innerText()).includes('private response details') && !(await lost.innerText()).includes(relay.url))
  await shot('mobile-link-lost-4-app.png')

  // A relay that accepts the connection but gives no close code or answer.
  relay.silence(true)
  await phone.reload()
  // The page gives the relay ten seconds to meet it (MEET_MS in relayLink.ts): its clock is moved past them.
  const unmet = until(async () => {
    await phone.clock.fastForward(10_000)
    const text = await lost.innerText()
    return text.includes('Connected to the relay, but the computer did not answer.') && text.includes('Check the computer’s internet connection and open Oyakata.')
  }, 20_000)
  check('a silent handshake does not claim the computer is disconnected', (await unmet) < Infinity)
  relay.silence()
  await phone.goto('about:blank')
  await phone.goto(address)
  check('a rejected code gets a safe pairing hint', (await advice('Could not pair this phone.', 'Scan a new pairing code on the computer.')) < Infinity)
  check('pairing details stay off the page and out of the address', !(await phone.locator('body').innerText()).includes('private pairing details') && !new URL(phone.url()).hash)

  // Another tab, still with the first computer.
  const opensTab = phoneApp.waitForEvent('window')
  await phoneApp.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 391, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    void w.loadURL(url)
  }, new URL('/', phone.url()).href)
  const tab = await opensTab
  await until(async () => (await tab.locator('.phone-lost').count()) === 1)
  await tab.evaluate(() => {
    window.before = true
    localStorage.setItem('oyakata.sentCards', JSON.stringify({ s_left: [{ text: 'Words left' }] }))
  })
  await openLink()
  await question.getByRole('button', { name: 'Pair with the other computer' }).click()
  check('agreed to, the phone pairs with the other computer', (await until(async () => (await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))) === 'token-of-the-other-computer')) < Infinity)
  check('its first request is to pair, with the code in the link', other.asked[0]?.p === '/api/pair' && other.asked[0].b.includes('code-of-the-other'), other.asked[0]?.p)
  check('what it held for its own computer is never sent there', (await until(async () => other.asked.length > 1)) < Infinity && !!ownToken && !JSON.stringify(other.asked).includes(ownToken))
  check('nothing said to the first computer is left on the phone', await phone.evaluate(() => localStorage.getItem('oyakata.sentCards') === null))
  check('a tab still with the first computer goes to the other one, and forgets nothing of it', (await until(() => tab.evaluate(() => window.before === undefined))) < Infinity && (await tab.evaluate(() => localStorage.getItem('oyakata-phone-token'))) === 'token-of-the-other-computer')
  other.close()

  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await phoneApp.close().catch(() => {})
  await app.close().catch(() => {})
  relay.relay.closeAllConnections()
  relay.relay.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
