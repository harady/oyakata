// End-to-end check of what the phone's page keeps as its screens change: photos attached in a chat
// while the list is looked at, a new session's first message over a load of the page, and a commit
// message while a tapped note leads elsewhere. A photo the computer no longer has is said to be why
// the message did not go. Stand-in agents, hidden windows.
//
//   pnpm build && node e2e/mobile-keeps.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const work = join(userData, 'web')
mkdirSync(work)
const git = (...a) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...a], { cwd: work, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
git('init', '-q', '-b', 'main')
writeFileSync(join(work, 'README.md'), '# a\n')
git('add', 'README.md')
git('commit', '-qm', 'first')
writeFileSync(join(work, 'README.md'), '# b\n')

const claudeHome = join(userData, 'claude-home')
const project = join(claudeHome, 'projects', 'e2e-project')
mkdirSync(project, { recursive: true })
// The stand-in agent of the phone's own check.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(agent, (0, eval)(/writeFileSync\(\s*agent,\s*(`[\s\S]*?\n`),\s*\)/.exec(readFileSync(join(here, 'mobile.e2e.mjs'), 'utf8').replaceAll('\r\n', '\n'))[1]))
const conversation = (n) => `b1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f${n}`
for (const n of [1, 2, 3]) {
  const at = new Date().toISOString()
  writeFileSync(join(project, conversation(n) + '.jsonl'), [
    { type: 'user', uuid: 'u1', timestamp: at, cwd: work, message: { role: 'user', content: 'Hello' } },
    { type: 'assistant', uuid: 'a1', timestamp: at, message: { content: [{ type: 'text', text: 'Hello from the agent' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
}
const session = (id, title, n) => ({ id, vendor: 'claude', cwd: work, title, createdAt: n, lastActiveAt: Date.now() - 600_000, vendorSessionId: conversation(n), view: 'chat' })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_build', 'Build', 1), session('s_ask', 'Asker', 2), session('s_other', 'Other', 3)],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { mobile: true, commands: { claude: `node '${agent}'` }, trustedFolders: [work] },
}))
const at = Date.now() - 300_000
writeFileSync(join(userData, 'items.json'), JSON.stringify({ lastN: 1, items: [{ n: 1, title: 'Name of the page', state: 'needs-you', owner: { session: 's_ask' }, links: { sessions: ['s_ask'], urls: [] }, log: [], createdAt: at, updatedAt: at, fromPerson: true, ask: { question: 'Which name?', choices: ['Red', 'Blue'], by: 's_ask', at } }] }))

let failed = 0
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 120))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !/^OYAKATA_(CLI|SESSION)/.test(k))), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome }
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir, ...rootArgs], env })
const openPhone = async (url) => {
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, u) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(u)
  }, url)
  return opened
}
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  ${detail}`}`)
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const base = `http://127.0.0.1:${port}`
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const phone = await openPhone(`${base}/#pair=${code}`)
  phone.setDefaultTimeout(10_000)
  // Paired, before it is loaded anew.
  await phone.locator('.phone-session').first().waitFor({ timeout: 30_000 })
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  const box = phone.locator('.phone-chat .composer-box textarea')
  const value = (of) => of.inputValue({ timeout: 2000 }).catch(() => null)
  const fresh = async () => {
    await phone.goto('about:blank')
    await phone.goto(base)
    await phone.locator('.phone-session').first().waitFor()
  }
  const other = () => phone.locator('.phone-session', { hasText: 'Other' }).click()

  // A new session's first message, over a load of the page.
  await fresh()
  const first = phone.locator('#phone-first-message')
  const newSession = () => phone.getByRole('button', { name: 'New session' }).click()
  await newSession()
  await first.fill('A long first message')
  await fresh()
  await newSession()
  check('the first message is there after a load', (await value(first)) === 'A long first message', JSON.stringify(await value(first)))
  await phone.getByRole('button', { name: 'Back' }).click()
  await newSession()
  check('and left with Back, it is not', (await value(first)) === '', JSON.stringify(await value(first)))

  // A key taken out of it by the note's button stays out over a load.
  await first.fill(`Use sk-ant-api03-${'a1B2'.repeat(23)} for this`)
  await phone.locator('.api-key-note button').click()
  const without = await value(first)
  await fresh()
  await newSession()
  check('what was taken out of the first message stays out over a load', !without.includes('sk-ant-') && (await value(first)) === without, JSON.stringify(await value(first)))
  await phone.getByRole('button', { name: 'Back' }).click()

  // Started: what was sent is not offered as the next session's words, and stays when it does not start.
  const note = phone.locator('.phone-new-form .warn')
  const start = phone.locator('.phone-start')
  const asked = []
  let reply = () => {}
  await phone.route('**/api/new', (route) => {
    asked.push(route.request().postDataJSON())
    return reply(route)
  })
  await newSession()
  await first.fill('Sent, no answer yet')
  await start.click()
  await until(() => asked.length === 1)
  await fresh()
  await newSession()
  check('loaded again right after Start, the form is empty', asked.length === 1 && (await value(first)) === '' && !(await note.count()), JSON.stringify(await value(first)))

  await first.fill('Sent, then changed')
  await start.click()
  await until(() => asked.length === 2)
  await phone.locator('.phone-new-form .phone-worktree input').check()
  await fresh()
  await newSession()
  check('the form changed before the answer, the words are there after a load', (await value(first)) === 'Sent, then changed', JSON.stringify(await value(first)))
  check('with a word that it may have started', (await note.allInnerTexts()).join().startsWith('It is not known whether it started.'), (await note.allInnerTexts()).join())

  reply = (route) => route.fulfill({ json: { ok: false, error: 'The folder is not there.' } })
  await first.fill(`Refused with sk-ant-api03-${'a1B2'.repeat(23)}`)
  check('which goes as the words change', (await note.count()) === 0)
  await start.click()
  await until(async () => (await note.innerText()).includes('The folder is not there.'))
  check('refused, the words stay', (await value(first)).startsWith('Refused with sk-ant-'))
  await phone.waitForTimeout(500)
  await fresh()
  await newSession()
  check('over a load too, with nothing said of a start', (await value(first)).startsWith('Refused with sk-ant-') && !(await note.count()), (await note.allInnerTexts()).join())
  await start.click()
  await until(async () => (await note.innerText()).includes('The folder is not there.'))
  await phone.locator('.api-key-note button').click()
  await phone.waitForTimeout(500)
  check('and what is taken out after that is kept nowhere', await phone.evaluate(() => !JSON.stringify({ ...localStorage, ...sessionStorage }).includes('sk-ant-')))

  reply = (route) => route.abort()
  await first.fill('Did it arrive')
  const from = asked.length
  await start.click()
  check('with no answer, the page says so in the end', await until(async () => (await note.innerText()).includes('could not be started'), 45_000))
  await phone.waitForTimeout(500)
  check('and keeps the words', await phone.evaluate(() => JSON.stringify({ ...localStorage }).includes('Did it arrive')))
  const times = asked.length
  await start.click()
  await until(() => asked.length > times)
  check('pressed again, it is the same start', !!asked[from].once && asked.slice(from).every((a) => a.once === asked[from].once))
  // The form changed: no longer asked.
  await phone.locator('.phone-new-form .phone-worktree input').check()
  await fresh()
  await newSession()
  check('over a load too, with a word that it may have started', (await value(first)) === 'Did it arrive' && (await note.innerText()).startsWith('It is not known whether it started.'), JSON.stringify(await value(first)))
  await phone.screenshot({ path: join(shots, 'mobile-keeps-unsure.png') }).catch(() => {})
  await phone.getByRole('button', { name: 'Back' }).click()
  await newSession()
  check('left with Back, neither is there', (await value(first)) === '' && !(await note.count()))
  await phone.getByRole('button', { name: 'Back' }).click()
  await phone.unroute('**/api/new')

  // A commit message, while a tapped note leads to another session.
  await fresh()
  const message = phone.getByRole('textbox', { name: 'Commit message' })
  const toCommit = async () => {
    await other()
    await phone.locator('.phone-changes').click()
    const open = phone.getByRole('button', { name: 'Commit all changes' })
    await open.or(message).first().waitFor()
    if (!(await message.count())) await open.click()
  }
  await toCommit()
  await message.fill('Explain why the title changed')
  // As a tap on a note reaches a page that is open: told by its service worker (see public/mobile-sw.js).
  await phone.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { kind: 'open-session', session: 's_ask' } })))
  await until(async () => (await message.count()) === 0)
  for (let i = 0; i < 3 && !(await phone.locator('.phone-session', { hasText: 'Other' }).count()); i++) {
    await phone.evaluate(() => history.back())
    await phone.waitForTimeout(700)
  }
  await toCommit()
  check('the commit message is there after a tapped note', (await value(message)) === 'Explain why the title changed', JSON.stringify(await value(message)))

  // Photos attached, over a look at the list.
  await fresh()
  const png = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') }
  const input = phone.locator('.phone-chat input[type=file]').first()
  const attached = phone.locator('.phone-chat .composer-attachments .attachment')
  await other()
  await until(() => box.isEnabled())
  await input.setInputFiles(png)
  await until(async () => (await attached.count()) === 1)
  await box.fill('See this')
  await phone.evaluate(() => history.back())
  await other()
  await until(() => box.isEnabled())
  check('the photo is still attached after the list', await until(async () => (await attached.count()) === 1, 5000), String(await attached.count()))

  // Sent, and the chat left and opened again before the computer has answered.
  if (!(await attached.count())) await input.setInputFiles(png)
  await until(async () => (await attached.count()) === 1)
  await box.fill('A look at this')
  let answer
  const held = new Promise((r) => (answer = r))
  let sending = false
  await phone.route('**/api/act', async (route) => {
    if (route.request().postDataJSON().act?.photos) {
      sending = true
      await held
    }
    await route.continue()
  })
  await box.press('Enter')
  await until(() => sending)
  await phone.evaluate(() => history.back())
  await other()
  await until(async () => (await attached.count()) === 1, 5000)
  answer()
  check('a photo sent leaves the box opened meanwhile', await until(async () => (await attached.count()) === 0, 10_000), String(await attached.count()))
  await phone.unroute('**/api/act')

  // The computer no longer has the picture.
  if (!(await attached.count())) await input.setInputFiles(png)
  await until(async () => (await attached.count()) === 1)
  await box.fill('Look at the picture')
  await phone.route('**/api/act', (route) => {
    const body = route.request().postDataJSON()
    if (body.act?.photos) body.act.photos = body.act.photos.map(() => 'goneGoneGoneGone')
    void route.continue({ postData: JSON.stringify(body) })
  })
  await box.press('Enter')
  const said = () => phone.locator('.phone-chat .composer-note').allInnerTexts()
  check('a photo the computer no longer has is said to be why', await until(async () => (await said()).some((t) => t.includes('A photo is no longer on the computer. Remove it and add it again.'))), JSON.stringify(await said()))
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
