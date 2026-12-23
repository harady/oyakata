// End-to-end check of what a phone says of a chat that waits for its folder to be trusted: that it
// waits for that, and for which folder, in the list, in Your turn and in the session; that it is
// answered on the computer (nothing to press on the phone); and that it goes once it is. Drives a
// build of the app with Playwright, hidden like layout.e2e.mjs, with a stand-in for Claude Code; the
// phone is a window of the phone's size with no bridge to the app, which opens the page over HTTP.
//
//   pnpm build && node e2e/mobile-folder-trust.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const claudeHome = join(userData, 'claude-home')
const conversation = 'd1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
// A long path: the phone shows all of it.
// Its name holds a mark that turns the text around: the phone spells it out too.
const strange = join(userData, 'downloads', 'a-project-from-somewhere-else', 'examples', 'web\u202e')
const strangeSeen = strange.replace('\u202e', '\\u{202e}')
const talked = join(userData, 'talked')
for (const dir of [strange, talked, join(claudeHome, 'projects', 'e2e-project')]) mkdirSync(dir, { recursive: true })
const at = new Date().toISOString()
writeFileSync(join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`), [
  { type: 'user', uuid: 'u1', timestamp: at, cwd: talked, message: { role: 'user', content: 'Earlier' } },
  { type: 'assistant', uuid: 'a1', timestamp: at, cwd: talked, message: { content: [{ type: 'text', text: 'Said earlier' }], stop_reason: 'end_turn' } },
].map((l) => JSON.stringify(l)).join('\n') + '\n')
const agent = join(userData, 'stand-in.mjs')
writeFileSync(agent, `const args = process.argv.slice(2)
if (args[0] === 'auth') process.exit(0)
if (args.length === 1 && args[0] === '--version') { console.log('2.1.355 (Claude Code)'); process.exit(0) }
setInterval(() => {}, 1000)
`)
const chat = (id, title, cwd, more = {}) => ({ id, vendor: 'claude', cwd, title, createdAt: 1, view: 'chat', chatOnly: true, ...more })
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [chat('s_new', 'New chat', strange), chat('s_talked', 'Talked before', talked, { vendorSessionId: conversation })],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [pane('p_1', 's_new'), pane('p_2', 's_talked')] } }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, commands: { claude: `node "${agent}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve(fn()).catch(() => false)) return true
  return false
}
// This check waits for the question itself: the blanket answer other checks give is taken away.
const env = {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome,
  OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
}
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
const WAITS = 'Waiting for you to trust the folder'
const ON_COMPUTER = 'Open this session on the computer and answer there.'
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 40_000 })
  const cards = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('the computer asks about both folders', await until(async () => (await cards.count()) === 2, 40_000), String(await cards.count()))
  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  const row = (title) => phone.locator('.phone-session', { hasText: title })
  await row('New chat').waitFor()
  check('the list says what each waits for', await until(async () => (await row('New chat').innerText()).includes(WAITS) && (await row('Talked before').innerText()).includes(WAITS)), await row('New chat').innerText())

  const turn = phone.locator('.turn-list > li', { hasText: 'New chat' })
  await turn.locator('.turn-pick').click()
  const answer = turn.locator('.turn-answer')
  check('Your turn names the whole folder and where to answer', await until(async () => {
    const text = await answer.innerText()
    return text.includes(WAITS) && text.includes(strangeSeen) && text.includes(ON_COMPUTER)
  }), await turn.innerText())
  check('with nothing to press or write there', (await answer.locator('button, textarea').count()) === 0)
  check('the page is no wider for the long path', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('mobile-folder-trust-1-your-turn.png')

  for (const [title, folder] of [['New chat', strangeSeen], ['Talked before', talked]]) {
    await row(title).click()
    const screen = phone.locator('.phone-chat')
    check(`${title}: opened, it says so too`, await until(async () => {
      const text = await screen.innerText()
      return text.includes(WAITS) && text.includes(folder) && text.includes(ON_COMPUTER)
    }), (await screen.innerText()).replace(/\s+/g, ' '))
    check(`${title}: once, and not as an approval`, (await screen.innerText()).split(WAITS).length === 2 && !(await screen.innerText()).includes('asking for your approval'))
    if (title === 'Talked before') check('and what was said before can be read', await until(async () => (await screen.innerText()).includes('Said earlier')))
    await shot(`mobile-folder-trust-2-${title === 'New chat' ? 'new' : 'talked'}.png`)
    await phone.goBack()
    await row(title).waitFor()
  }

  await page.locator('.pane', { hasText: 'New chat' }).getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted on the computer, the phone no longer says it waits', await until(async () => !(await row('New chat').innerText()).includes(WAITS)), await row('New chat').innerText())
  check('the other still does', (await row('Talked before').innerText()).includes(WAITS))
  check('no errors on the phone', errors.length === 0, errors.join(' / '))
} finally {
  if (!(await closeApp(app, 'the phone'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)
