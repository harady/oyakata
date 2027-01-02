// End-to-end check of a picture in a chat on the phone's page: a tap opens it large, two fingers
// zoom it, and the phone's "back", the close button and a tap beside it close it. The chat stays
// where it was under it, and no step is left in the history.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-chat-image.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP. The conversation and its pictures are made for the test.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(shotsDir, { recursive: true })
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

/** A picture of bands and a grid, so that a zoom is seen in a screenshot. */
const png = (width, height) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const line = x % 100 < 4 || y % 100 < 4
      rows.set(line ? [40, 40, 40] : [(x / width) * 255, (y / height) * 255, 180], y * (width * 3 + 1) + 1 + x * 3)
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const conversation = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const lines = []
for (let i = 0; i < 20; i++) {
  lines.push({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
  lines.push({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.\n\nA second line of it.` }] } })
}
const picture = (data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })
lines.push({ type: 'user', uuid: 'q-tall', message: { role: 'user', content: [{ type: 'text', text: 'A tall one' }, picture(png(1082, 2202))] } })
lines.push({ type: 'assistant', uuid: 'a-tall', message: { content: [{ type: 'text', text: 'Seen.' }] } })
lines.push({ type: 'user', uuid: 'q-wide', message: { role: 'user', content: [{ type: 'text', text: 'A wide one' }, picture(png(1600, 900))] } })
lines.push({ type: 'assistant', uuid: 'a-wide', message: { content: [{ type: 'text', text: 'Seen too.' }] } })
writeFileSync(join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')

const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(agent, `console.log(process.argv[2] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_pics', vendor: 'claude', cwd: work, title: 'Pictures', createdAt: 1, lastActiveAt: Date.now() - 3_600_000, vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, commands: { claude: `node '${agent}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome, OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
const shot = async (name) => {
  const data = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(data, 'base64'))
}
/** Fingers on the phone's window, as a touch screen says them. */
const touch = (type, points) => app.evaluate(async ({ BrowserWindow }, [type, points]) => {
  const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
  if (!w.webContents.debugger.isAttached()) w.webContents.debugger.attach()
  await w.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
}, [type, points])
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.waitForLoadState('domcontentloaded')
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  await phone.locator('.phone-session', { hasText: 'Pictures' }).click()
  const pictures = phone.locator('.phone-chat .chat-image')
  check('the chat shows both pictures', await until(async () => (await pictures.count()) === 2))
  const viewer = phone.locator('.image-viewer-backdrop')
  /** How far what holds the pictures is scrolled. */
  const scrolled = () => pictures.first().evaluate((el) => {
    for (let now = el.parentElement; now; now = now.parentElement) if (now.scrollHeight > now.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(now).overflowY)) return Math.round(now.scrollTop)
    return -1
  })
  const percent = async () => Number((await viewer.locator('.image-viewer-percent').innerText()).replace('%', ''))
  const sized = () => until(async () => (await viewer.locator('.image-viewer-canvas').evaluate((el) => el.style.opacity)) === '1')

  await pictures.first().scrollIntoViewIfNeeded()
  await new Promise((r) => setTimeout(r, 500))
  const where = await scrolled()
  await pictures.first().click()
  check('a tap opens the picture large', (await until(async () => (await viewer.count()) === 1)) && (await sized()))
  const size = await viewer.locator('.image-viewer-canvas img').boundingBox()
  // A screen too low for the window makes it lower, so this is measured against the room there is.
  const room = await viewer.locator('.image-viewer-body').boundingBox()
  check('as wide or as tall as the screen has room for', size.height > room.height * 0.9 || size.width > room.width * 0.9, `${Math.round(size.width)}×${Math.round(size.height)} in ${Math.round(room.width)}×${Math.round(room.height)}`)
  const words = await viewer.innerText()
  check('only to look at: nothing to annotate, drag or open elsewhere', !/Annotate|Drag into|Open in another app/.test(words), words.replace(/\s+/g, ' '))
  await shot('mobile-chat-image-1-tall.png')

  const fitted = await percent()
  await touch('touchStart', [[160, 420], [230, 420]])
  for (const spread of [10, 40, 70, 100]) await touch('touchMove', [[160 - spread, 420], [230 + spread, 420]])
  await touch('touchEnd', [])
  check('two fingers apart zoom in', await until(async () => (await percent()) > fitted * 2), `${fitted}% -> ${await percent()}%`)
  check('and the picture stays open', (await viewer.count()) === 1)
  await shot('mobile-chat-image-2-zoomed.png')

  await phone.goBack().catch(() => {})
  check('back closes the picture, not the chat', await until(async () => (await viewer.count()) === 0 && (await phone.locator('.phone-chat').count()) === 1))
  check('the chat is where it was', (await scrolled()) === where && where > 0, `${where} -> ${await scrolled()}`)

  await pictures.nth(1).scrollIntoViewIfNeeded()
  await pictures.nth(1).click()
  check('a wide picture opens too', (await until(async () => (await viewer.count()) === 1)) && (await sized()))
  check('one of two', (await viewer.locator('.image-viewer-count').innerText()) === '2 / 2')
  await shot('mobile-chat-image-3-wide.png')
  await viewer.getByRole('button', { name: 'Close' }).click()
  check('the close button closes it, and the chat stays', await until(async () => (await viewer.count()) === 0 && (await phone.locator('.phone-chat').count()) === 1))

  await pictures.nth(1).click()
  await until(async () => (await viewer.count()) === 1)
  await sized()
  // Beside a wide picture is the dark above and below it.
  await touch('touchStart', [[195, 120]])
  await touch('touchEnd', [])
  check('a tap beside it closes it, and the chat stays', await until(async () => (await viewer.count()) === 0) && await new Promise((r) => setTimeout(r, 800)).then(async () => (await phone.locator('.phone-chat').count()) === 1))

  await phone.goBack().catch(() => {})
  check('one back from the chat is the list: no step was left over', await until(async () => (await phone.locator('.phone-chat').count()) === 0 && (await phone.locator('.phone-session').count()) === 1))
  // The foot on a narrow phone, with a long name and a zoom of three figures.
  // Narrower than a window of the app goes: the page is told it is that wide.
  await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    await w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true })
  })
  await phone.locator('.phone-session', { hasText: 'Pictures' }).click()
  await until(async () => (await pictures.count()) === 2)
  await pictures.first().click()
  await until(async () => (await viewer.count()) === 1)
  await sized()
  await touch('touchStart', [[150, 390], [210, 390]])
  for (const spread of [20, 60, 100]) await touch('touchMove', [[150 - spread, 390], [210 + spread, 390]])
  await touch('touchEnd', [])
  await until(async () => (await percent()) >= 100)
  await viewer.locator('.image-viewer-name').evaluate((el) => { el.textContent = 'a-screenshot-with-a-very-long-name-of-the-settings-page.png' })
  const foot = await viewer.locator('.image-viewer-foot').evaluate((el) => ({
    width: window.innerWidth,
    right: Math.max(...[...el.querySelectorAll('button, span')].map((x) => x.getBoundingClientRect().right)),
    lines: [...el.querySelectorAll('.image-viewer-size, .image-viewer-count')].map((x) => x.getClientRects().length === 1 && x.getBoundingClientRect().height < 24),
  }))
  check('on a narrow phone the foot stays in one line, on the screen', foot.width <= 360 && foot.right <= foot.width && foot.lines.length === 2 && foot.lines.every(Boolean), JSON.stringify({ ...foot, percent: await percent() }))
  await shot('mobile-chat-image-4-narrow.png')
  check('the page has no error', errors.length === 0, errors.join(' / '))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
