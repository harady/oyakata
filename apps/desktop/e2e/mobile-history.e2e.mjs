// End-to-end check of past conversations on the phone: found by their title and their text, read in
// place and gone on with in one session, however often the button is pressed. One open already is
// shown; one whose folder is not trusted says so and starts nothing; without the computer, nothing is
// said not to be found; and none of it is kept in the phone's browser.
//
//   pnpm build && pnpm e2e mobile-history
//
// Runs hidden. The conversations are test files in a test folder, and the agent is a stand-in that
// notes its arguments. The phone is a window of a phone's size with no bridge to the app.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('mobile-history-')
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const starts = join(userData, 'starts.jsonl')
const standIn = join(userData, 'agent.mjs')
writeFileSync(standIn, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.0 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0) }
appendFileSync(${JSON.stringify(starts)}, JSON.stringify(args) + '\\n')
process.stdin.resume()
`)
const launches = () => (existsSync(starts) ? readFileSync(starts, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const [shop, docs, unknown, gone] = ['shop', 'docs', 'unknown', 'gone'].map(folder)
const claudeHome = join(userData, 'claude-home')
let made = 0
const records = {}
/** A conversation as Claude Code keeps it, last written so many hours ago. */
const past = (name, cwd, title, hours, asked, answered, branch = 'main') => {
  const id = `${String(++made).repeat(8)}-1111-4111-8111-111111111111`
  const dir = join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${id}.jsonl`)
  const when = new Date(Date.now() - hours * 3_600_000)
  const line = (more) => JSON.stringify({ sessionId: id, cwd, gitBranch: branch, timestamp: when.toISOString(), ...more })
  writeFileSync(file, [
    line({ type: 'user', uuid: `u${made}`, message: { role: 'user', content: asked } }),
    line({ type: 'assistant', uuid: `a${made}`, message: { id: `m${made}`, role: 'assistant', model: 'example-model', content: [{ type: 'text', text: answered }] } }),
    JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: id }),
  ].join('\n') + '\n')
  utimesSync(file, when, when)
  records[name] = { id, file }
}
past('shipping', shop, 'Shipping by region', 3, 'Work out shipping by region, not by weight.', 'The islands are in the table now, and the tests pass.', 'feature/shipping')
past('stock', shop, 'Filter the stock list', 26, 'Add a filter to the stock list.', 'The filter is there.')
past('returns', docs, 'Write the returns page', 50, 'Write a page on returns.', 'Return shipping follows the price table of each region.')
past('unknown', unknown, 'Look at a new project', 70, 'Look around.', 'It is a small tool.')
past('gone', gone, 'A folder removed since', 90, 'Start here.', 'Started.')
rmSync(gone, { recursive: true })

const far = 'ssh://build-box/home/dev/api'
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_stock', vendor: 'claude', cwd: shop, title: 'Filter the stock list', createdAt: 1, lastActiveAt: Date.now() - 26 * 3_600_000, vendorSessionId: records.stock.id }],
  farConversations: [{ id: 'far:claude:99999999-1111-4111-8111-111111111111', vendor: 'claude', conversation: '99999999-1111-4111-8111-111111111111', cwd: far, title: 'Import the orders', createdAt: 1, updatedAt: Date.now() - 100 * 3_600_000 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { mobile: true, commands: { claude: `node '${standIn}'` }, trustedFolders: [shop, docs] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_TRUST_ALL_FOLDERS: '', CLAUDE_CONFIG_DIR: claudeHome, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port) },
})
const inPhone = (fn, arg) => app.evaluate(({ BrowserWindow }, [code, given]) => new Function('w', 'given', `return (${code})(w, given)`)(BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500), given), [fn.toString(), arg])
const shot = async (name) => writeFileSync(join(shotsDir, `${name}.png`), Buffer.from(await inPhone(async (w) => {
  w.webContents.invalidate()
  await new Promise((r) => setTimeout(r, 300))
  return (await w.webContents.capturePage()).toPNG().toString('base64')
}), 'base64'))
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, useContentSize: true, frame: false, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false, partition: 'phone' } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.waitForLoadState('domcontentloaded')
  phone.on('pageerror', (e) => check('no error on the page', false, String(e).slice(0, 300)))
  const text = async () => (await phone.locator('.phone:visible').innerText()).replace(/\s+/g, ' ')
  const says = (words, ms) => until(async () => (await text()).includes(words), ms)
  const sessions = async () => (await page.evaluate(() => window.oyakata.loadState())).sessions
  const holding = async (id) => (await sessions()).filter((s) => s.vendorSessionId === id).length
  const row = (title) => phone.locator('.phone-session', { hasText: title })
  const titles = () => phone.locator('.phone-past .phone-session .ps-title').allInnerTexts()
  const newSession = async () => {
    await phone.locator('.phone-new').first().click()
    await phone.locator('.phone-new-form').waitFor()
  }
  /** What of the head lies over something else of it, or past its edge. */
  const headAsLaidOut = () => phone.evaluate(() => {
    const head = document.querySelector('.phone-head')
    const parts = [...head.children].map((e) => ({ said: e.textContent, r: e.getBoundingClientRect(), cut: !e.matches('button') && e.scrollWidth > e.clientWidth + 1 }))
    return {
      wrong: parts.flatMap((a, i) => [
        ...(a.cut || a.r.right > innerWidth || a.r.left < 0 ? [`${a.said} is cut off`] : []),
        ...parts.slice(i + 1).filter((b) => a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5).map((b) => `${a.said} over ${b.said}`),
      ]),
      rows: new Set(parts.map((p) => Math.round((p.r.top + p.r.bottom) / 20))).size,
    }
  })

  await row('Filter the stock list').waitFor()
  await newSession()
  await phone.locator('#phone-first-message').fill('half a thought')
  await phone.getByRole('button', { name: 'History' }).click()
  await until(async () => (await titles()).length === 6)
  check('the latest conversations are listed, the newest first', (await titles()).join('|') === 'Shipping by region|Filter the stock list|Write the returns page|Look at a new project|A folder removed since|Import the orders', (await titles()).join('|'))
  check('one a session holds says so, and one of another machine names it', (await row('Filter the stock list').innerText()).includes('In the app') && (await row('Import the orders').innerText()).includes('build-box · api'), await text())
  await phone.goBack()
  check('back leads to the new session, with what was written there', await until(async () => (await phone.locator('#phone-first-message').inputValue()) === 'half a thought'))
  await phone.getByRole('button', { name: 'History' }).click()

  // Its text, not its title, has the words.
  const search = phone.getByRole('searchbox', { name: 'Search conversations' })
  const none = []
  await phone.exposeFunction('sawNone', (word) => none.push(word))
  await phone.evaluate(() => new MutationObserver(() => {
    const shown = document.querySelector('.phone-past-note')?.textContent
    if (shown === 'No conversations found.') window.sawNone(document.querySelector('.phone-past input').value)
  }).observe(document.body, { subtree: true, childList: true, characterData: true }))
  await search.pressSequentially('price table', { delay: 30 })
  check('words of its text find a conversation, with a line of it', await until(async () => (await titles()).join() === 'Write the returns page' && (await row('Write the returns page').innerText()).includes('price table')), await text())
  check('while the text is searched, nothing is said not to be found', none.length === 0, none.join())
  await search.fill('nothing has this')
  check('what no conversation has is said not to be found, once all were looked in', await says('No conversations found.'), await text())
  await search.fill('')
  await until(async () => (await titles()).length === 6)

  // The computer does not answer.
  await phone.route('**/api/history*', (r) => r.abort())
  await search.fill('shipping')
  check('without an answer it says so, and offers to try again', await says('Past conversations could not be read from the computer.') && !(await text()).includes('No conversations found'), await text())
  await phone.unroute('**/api/history*')
  await phone.getByRole('button', { name: 'Try again' }).click()
  check('and finds them then', await until(async () => (await titles()).includes('Shipping by region') && !(await text()).includes('could not be read')), await text())
  await search.fill('')
  await until(async () => (await titles()).length === 6)

  // Read in place.
  await row('Shipping by region').click()
  check('opened, a conversation shows its folder, what was asked first and the latest', await says('The islands are in the table now') && (await text()).includes('Work out shipping by region') && (await text()).includes(shop), await text())
  await shot('mobile-history-en')
  await row('Look at a new project').click()
  const resume = phone.getByRole('button', { name: 'Resume' })
  const before = JSON.stringify(await sessions())
  await says('It is a small tool.')
  await resume.click()
  check('in a folder not trusted, nothing is started and it says why', await says('Its folder is not trusted yet.') && JSON.stringify(await sessions()) === before, await text())
  await shot('mobile-history-untrusted')
  await row('A folder removed since').click()
  check('with its folder gone it says so, and cannot be resumed', await says('Its folder is not there.') && (await resume.isDisabled()), await text())
  await row('Import the orders').click()
  check('one of another machine says where it is', await says('This conversation is on build-box.'), await text())
  await row('Write the returns page').click()
  await says('Return shipping follows')
  rmSync(records.returns.file)
  await resume.click()
  check('one whose record was deleted meanwhile is said not to be there', await says('This conversation is not there any more.') && JSON.stringify(await sessions()) === before, await text())

  // The browser of the phone keeps none of it.
  const kept = await phone.evaluate(async () => {
    const stores = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), JSON.stringify(history.state), location.href]
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) stores.push(r.url)
    return stores.join('\n')
  })
  check('nothing of it is kept in the browser', !['Look at a new project', 'small tool', 'islands', 'shipping by region', 'price table', 'api/history'].some((w) => kept.toLowerCase().includes(w.toLowerCase())), kept.slice(0, 600))

  // English, on a narrow phone.
  /** As wide as this to the page: a window's own edges may take some of what it is given. */
  const wide = async (width) => {
    for (let i = 0; i < 10; i++) {
      const by = width - (await phone.evaluate(() => innerWidth))
      if (!by) return true
      await inPhone((w, more) => w.setSize(w.getSize()[0] + more, 844), by)
      await new Promise((r) => setTimeout(r, 300))
    }
    return false
  }
  check('the phone is 360 px wide', await wide(360), String(await phone.evaluate(() => innerWidth)))
  let head = await headAsLaidOut()
  check('360 px wide, the head of the history lies on one line', !head.wrong.length && head.rows === 1, JSON.stringify(head))
  await phone.goBack()
  await phone.locator('.phone-new-form').waitFor()
  head = await headAsLaidOut()
  check('and so does the head of the new session', !head.wrong.length && head.rows === 1, JSON.stringify(head))
  await shot('mobile-history-new-session-360')
  await phone.getByRole('button', { name: 'History' }).click()
  await row('Shipping by region').waitFor()
  await shot('mobile-history-360')
  await wide(390)

  // One open already: its chat, and no other session of it.
  await row('Filter the stock list').click()
  await phone.getByRole('button', { name: 'Show', exact: true }).click()
  check('one open already leads to its chat', await until(async () => (await phone.locator('.phone-chat .chat').innerText()).includes('The filter is there.')) && (await holding(records.stock.id)) === 1, await text())
  await phone.goBack()
  const firstMessage = phone.locator('#phone-first-message')
  check('back from a conversation already open restores the draft', await until(async () => await firstMessage.isVisible() && await firstMessage.inputValue() === 'half a thought'))
  await phone.locator('.phone-back').click()
  await row('Filter the stock list').waitFor()
  check('closing the new session still returns to the session list', (await phone.locator('.phone-past').count()) === 0)

  // Gone on with, pressed twice.
  await newSession()
  check('closing the form discarded the earlier draft', await firstMessage.inputValue() === '')
  await firstMessage.fill('A different draft')
  await phone.getByRole('button', { name: 'History' }).click()
  await row('Shipping by region').click()
  await says('The islands are in the table now')
  const started = launches().length
  await phone.evaluate(() => {
    const button = document.querySelector('.phone-past .history-actions button')
    button.click()
    button.click()
  })
  check('resumed, its chat shows what was said', await until(async () => (await phone.locator('.phone-chat .chat').innerText()).includes('The islands are in the table now')), await text())
  check('pressed twice, one session holds it', (await holding(records.shipping.id)) === 1)
  check('and its agent waits for the next message', launches().length === started, JSON.stringify(launches()))
  await phone.locator('.composer textarea').fill('Go on')
  await phone.locator('.composer .send').click()
  check('the next message starts the agent on that conversation', await until(async () => launches().some((a) => a.includes('--resume') && a.includes(records.shipping.id)), 60_000), JSON.stringify(launches()))
  check('still in the one session', (await holding(records.shipping.id)) === 1)

  await phone.goBack()
  check('back from a resumed conversation restores the draft', await until(async () => await firstMessage.isVisible() && await firstMessage.inputValue() === 'A different draft'))

  // As it is in Japanese, and with the connection gone.
  await page.evaluate(() => window.oyakata.setLanguage('ja'))
  await phone.reload()
  await phone.getByRole('button', { name: '新しいセッション' }).click()
  await shot('mobile-history-ja-new-session')
  await phone.getByRole('button', { name: '履歴' }).click()
  await row('Look at a new project').click()
  await says('It is a small tool.')
  await shot('mobile-history-ja')
  await phone.getByRole('searchbox').fill('islands')
  await until(async () => !(await text()).includes('検索しています'))
  await shot('mobile-history-ja-search')
  await page.evaluate(() => window.oyakata.setLanguage('en'))
  await phone.reload()
  await newSession()
  await phone.getByRole('button', { name: 'History' }).click()
  await until(async () => (await titles()).length === 5)
  await wide(360)
  await page.evaluate(() => window.oyakata.mobileOpen(false))
  await phone.getByRole('searchbox').fill('returns')
  const lost = await says('Not connected to the computer.', 60_000)
  check('with the connection gone it says so, and never that nothing was found', lost && !(await text()).includes('No conversations found') && !(await text()).includes('No past conversations'), await text())
  head = await headAsLaidOut()
  check('and its head has room for that', !head.wrong.length, JSON.stringify(head))
  await shot('mobile-history-not-connected')
  await page.evaluate(() => window.oyakata.mobileOpen(true))
  await phone.getByRole('searchbox').fill('shipping')
  check('and goes on once it is back', await until(async () => (await titles()).includes('Shipping by region') && !(await text()).includes('Not connected'), 60_000), await text())
} catch (e) {
  check('the check ran to its end', false, e instanceof Error ? e.stack : String(e))
  await shot('mobile-history-stopped').catch(() => {})
} finally {
  await app.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
