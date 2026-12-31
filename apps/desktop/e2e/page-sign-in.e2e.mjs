// End-to-end check of a site that asks for a user name and a password itself (HTTP authentication): a panel
// over the page names the site that asks and gives it what the person types, says when that was not accepted,
// and goes when they cancel or go elsewhere. A page cannot have it asked for in the name of another site, and
// nothing typed is kept in the app's data. (An agent's side of it is in browser-tools.) Hidden like
// layout.e2e.mjs; the pages come from two small servers on 127.0.0.1.
//
//   pnpm build && node e2e/page-sign-in.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const rest = (ms) => new Promise((r) => setTimeout(r, ms))

const PASSWORD = 'correct horse 7f3a'
const RIGHT = `Basic ${Buffer.from(`ada:${PASSWORD}`).toString('base64')}`
/** What each server was asked for, and with which name and password. */
const heard = []
let other = 0
const serve = async (name) => {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1')
    const { authorization } = req.headers
    heard.push({ name, pathname, authorization })
    res.setHeader('content-type', 'text/html')
    res.setHeader('cache-control', 'no-store')
    if (pathname.startsWith('/locked') && authorization !== RIGHT) {
      // The name a site gives what it asks for is its own words: not shown.
      res.writeHead(401, { 'www-authenticate': 'Basic realm="Your bank"' })
      return res.end(`<title>Refused</title><h1>Refused by ${name}</h1>`)
    }
    if (pathname === '/away') return res.writeHead(302, { location: `http://127.0.0.1:${other}/locked` }).end()
    if (pathname === '/borrow') return res.end(`<title>Borrow</title><h1>Borrow</h1><img src="http://127.0.0.1:${other}/locked.png"><iframe src="http://127.0.0.1:${other}/locked-frame"></iframe>`)
    if (pathname === '/parts') return res.end('<title>Parts</title><h1>Parts</h1><script>const get = (n) => fetch("/locked-part" + n).then((r) => r.status); window.got = Promise.all([get(1), get(2)])</script>')
    if (pathname === '/slow') return void setTimeout(() => res.end('<title>Slow</title><h1>Slow</h1>'), 4000)
    res.end(`<title>${pathname}</title><h1>Page ${pathname} of ${name}</h1>`)
  }).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  return server
}
const first = await serve('first')
const second = await serve('second')
other = second.address().port
const port = first.address().port
const site = `127.0.0.1:${port}`
const elsewhere = `127.0.0.1:${other}`

const userData = tempFolder()
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:w1' } }],
  activeWorkbenchId: 'wb_main',
  browserPages: [{ id: 'w1', url: `http://${site}/start`, title: 'Start' }],
  settings: {},
}))

const launch = (language) => electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, `--host-resolver-rules=MAP intranet.example:80 127.0.0.1:${port}`, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_KEEP_SESSIONS: '0' },
})
let app = await launch('en')
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.web-frame', { timeout: 40000 })
  // A page on its way to another answers only once it is there.
  const text = () => Promise.race([rest(2000).then(() => ''), app.evaluate(async ({ webContents }) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview')
    return guest ? guest.executeJavaScript('document.body.innerText') : ''
  })])
  const go = async (address) => {
    const field = page.locator('.web-address input')
    await field.fill(address)
    // As with Escape below: the page may leave before it says that the key was let go of.
    await Promise.race([field.press('Enter').catch(() => {}), rest(1000)])
  }
  const panel = page.locator('.web-sign-in')
  const named = (host) => until(async () => (await panel.count()) === 1 && (await panel.locator('.web-sign-in-site').innerText()) === host)
  // The panel goes as the key is pressed, and the page, on its way to another, may never say that it was let go of.
  const escape = () => Promise.race([page.keyboard.press('Escape').catch(() => {}), rest(1000)])
  const gone = () => until(async () => (await panel.count()) === 0)
  // A press made the moment the panel appears can still go to the page under it (seen on a Mac, where it
  // never reaches the window's own page): a button is pressed until it hears it.
  const press = async (button) => {
    await button.evaluate((el) => {
      window.pressed = false
      el.addEventListener('click', () => { window.pressed = true }, { once: true })
    })
    await until(async () => {
      await button.click()
      return until(() => page.evaluate(() => window.pressed), 1000)
    })
  }
  const sendIn = async (name, password) => {
    await panel.getByLabel('User name').fill(name)
    await panel.getByLabel('Password').fill(password)
    await press(panel.getByRole('button', { name: 'Sign in' }))
  }
  check('the first page loads', await until(async () => (await text()).includes('Page /start'), 30000))

  await go(`http://${site}/locked`)
  check('a panel names the site that asks', await named(site), await page.locator('.web-frame').innerText())
  if (!(await panel.count())) throw new Error('no panel')
  check("and leaves out the site's own words", !(await panel.innerText()).includes('bank'))
  check('on this computer, nothing is said of encryption', !(await panel.innerText()).includes('encrypted'))
  check('the keyboard is in it, after an address typed', await until(() => page.evaluate(() => document.activeElement?.closest('.web-sign-in') !== null && document.activeElement?.getAttribute('type') === 'text')))
  await sendIn('ada', 'wrong')
  check('what is not accepted is said so', await until(async () => (await panel.innerText()).includes('was not accepted')))
  check('and nothing of it is left in the panel', (await panel.getByLabel('Password').inputValue()) === '')
  await captureWindow(app, join(shotsDir, 'page-sign-in-1-again.png'))
  await sendIn('ada', PASSWORD)
  check('with the right ones the page opens', await until(async () => (await text()).includes('Page /locked of first')) && await gone())

  await go(`http://${site}/locked-two`)
  check('another page of the site does not ask again', await until(async () => (await text()).includes('Page /locked-two')) && (await panel.count()) === 0)

  await go(`http://${elsewhere}/locked`)
  check('another site is asked for apart', await named(elsewhere))
  check('and was not given what was typed for the first', heard.filter((h) => h.name === 'second').every((h) => !h.authorization))
  await rest(150)
  await escape()
  check('cancelled, the page says what it says without', await until(async () => (await text()).includes('Refused by second')) && await gone())

  let answered = 0
  for (let i = 0; i < 5; i++) {
    await go(`http://${elsewhere}/locked?${i}`)
    if (!(await named(elsewhere))) break
    await rest(150)
    await escape()
    if (await gone()) answered++
  }
  check('each time an address is typed, the keyboard is in the panel', answered === 5, String(answered))

  await go(`http://${site}/away`)
  check('led to another site, the panel names that one', await named(elsewhere))
  await go(`http://${site}/start`)
  check('it goes as another address is opened', await gone() && await until(async () => (await text()).includes('Page /start')))

  const before = heard.length
  await go(`http://${site}/borrow`)
  check('a page shows with parts of another site', await until(async () => (await text()).includes('Borrow') && heard.slice(before).filter((h) => h.name === 'second').length >= 2))
  await rest(1000)
  check('which cannot have a password asked for', (await panel.count()) === 0)

  // Nor while the page is on its way elsewhere.
  await go(`http://${site}/start`)
  await until(async () => (await text()).includes('Page /start'))
  const then = heard.length
  await app.evaluate(({ webContents }, address) => void webContents.getAllWebContents().find((w) => w.getType() === 'webview').executeJavaScript(`location.href = '/slow'; setTimeout(() => { document.body.appendChild(document.createElement('iframe')).src = '${address}' }, 500)`).catch(() => {}), `http://${elsewhere}/locked-frame`)
  check('a page on its way elsewhere loads a part of another site', await until(() => heard.slice(then).some((h) => h.name === 'second')) && heard.slice(then).some((h) => h.pathname === '/slow'))
  await rest(1500)
  check('which cannot have a password asked for either', (await panel.count()) === 0)
  check('and gets where it was going', await until(async () => (await text()).includes('Slow')))

  // As cookies are cleared, so is what a site was given.
  check('the cookies are cleared', (await page.evaluate(() => window.oyakata.clearBrowserStorage('all', ['cookies']))) === 'cleared')
  await go(`http://${site}/parts`)
  check('parts of the page itself ask, once for both', await named(site))
  await press(panel.getByRole('button', { name: 'Cancel' }))
  check('cancelled, neither asks again', await gone() && await until(async () => JSON.stringify(await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview').executeJavaScript('window.got'))) === '[401,401]'))
  await rest(500)
  check('and the panel stays away', (await panel.count()) === 0)
  await go(`http://${site}/locked`)
  check('the page asks anew', await named(site))
  await sendIn('ada', PASSWORD)
  check('and opens', await until(async () => (await text()).includes('Page /locked of first')))

  await go('http://intranet.example/locked')
  check('of a site elsewhere, not encrypted, that is said', await named('intranet.example') && (await panel.innerText()).includes('not encrypted'))
  await captureWindow(app, join(shotsDir, 'page-sign-in-2-open.png'))
  await press(panel.getByRole('button', { name: 'Cancel' }))
  check('cancelled there too', await until(async () => (await text()).includes('Refused by first')) && await gone())

  // A page that asks by itself, as one an agent opens, while the person writes elsewhere in the window.
  await page.evaluate(() => {
    const field = document.body.appendChild(document.createElement('textarea'))
    field.id = 'writing'
    field.focus()
  })
  await app.evaluate(({ webContents }) => void webContents.getAllWebContents().find((w) => w.getType() === 'webview').loadURL('http://intranet.example/locked?again').catch(() => {}))
  check('it asks again', await named('intranet.example'))
  await rest(300)
  check('and the keyboard stays where the person writes', await page.evaluate(() => document.activeElement?.id === 'writing'))
  await press(panel.getByRole('button', { name: 'Cancel' }))
  await until(async () => (await text()).includes('Refused by first'))
  // The page's address is kept a moment later.
  await rest(1500)
  await closeApp(app)

  const holding = readdirSync(userData, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).filter((f) => {
    const held = readFileSync(f)
    return held.includes(PASSWORD) || held.includes(RIGHT.slice(6)) || held.includes(Buffer.from(PASSWORD, 'utf16le'))
  })
  check("the password is nowhere in the app's data", holding.length === 0, holding.join('\n'))

  // The same in Japanese, for its picture. The app starts at the page last open, which asks.
  app = await launch('ja')
  page = await app.firstWindow()
  await page.waitForSelector('.web-sign-in', { timeout: 40000 })
  check('started again, the page asks again', (await page.locator('.web-sign-in-site').innerText()) === 'intranet.example')
  await captureWindow(app, join(shotsDir, 'page-sign-in-3-ja.png'))
} catch (e) {
  failed++
  console.log(`FAIL ${e instanceof Error ? e.stack : e}`)
} finally {
  await closeApp(app).catch(() => {})
  first.close()
  second.close()
}
if (failed) {
  console.log(`${failed} failed`)
  process.exit(1)
}
console.log('all passed')
