// What a person is told while the words for an agent hold what looks like an API key: a line above the
// box with the key's beginning only, and a button that takes the key out. Sending is not held up. On
// a chat, its side chat and the New session page, and on a phone's chat and its New session page.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in, and the keys are made up as this runs.

import { _electron as electron } from 'playwright-core'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'web')
mkdirSync(work)
const port = 20000 + Math.floor(Math.random() * 20000)
const got = join(userData, 'got.txt')
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(fake, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'user') appendFileSync(${JSON.stringify(got)}, JSON.stringify(m.message.content) + '\\n')
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_one', vendor: 'claude', cwd: work, title: 'Build', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_one', name: 'One', layout: { kind: 'pane', id: 'p_one', sessionId: 's_one' } }],
  activeWorkbenchId: 'wb_one',
  settings: { mobile: true, commands: { claude: `node "${fake}"` }, trustedFolders: [work] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true
  return false
}
const some = (n) => randomBytes(n).toString('hex').slice(0, n)
const claudeKey = `sk-ant-api03-${some(90)}`
const githubKey = `ghp_${some(36)}`

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
  },
})
/** The line shows with the key, goes with it, and the rest of what is typed stays. */
const tells = async (what, place, box) => {
  const note = place.locator('.api-key-note')
  await box.fill('an ordinary request about sk-ant- keys')
  check(`${what}: nothing shows for ordinary words`, (await note.count()) === 0)
  await box.fill(`use ${claudeKey} and ${githubKey} here`)
  await note.waitFor()
  const said = await note.innerText()
  check(`${what}: a key is told by its beginning only`, said.includes('This looks like an API key: sk-ant-… ghp_…') && !said.includes(claudeKey.slice(0, 16)), said.replace(/\s+/g, ' '))
  const [line, under] = [await note.boundingBox(), await box.boundingBox()]
  check(`${what}: the line is above the box`, line.y + line.height <= under.y, JSON.stringify({ line, under }))
  return note
}
const removes = async (what, note, box) => {
  await note.getByRole('button', { name: 'Remove' }).click()
  check(`${what}: Remove takes the keys out and leaves the rest`, (await box.inputValue()) === 'use  and  here' && (await note.count()) === 0, (await box.inputValue()).replace(/[0-9a-f]{12,}/g, '(key)'))
}
try {
  const page = await app.firstWindow()
  const pane = page.locator('.pane').first()
  const box = pane.locator('.composer-box textarea')
  await box.waitFor()
  await page.waitForFunction(() => !document.querySelector('.pane .composer-box textarea').disabled)
  await page.waitForTimeout(1500)
  let note = await tells('a chat', pane, box)
  await captureWindow(app, join(shotsDir, 'api-key-note-chat.png'))
  await removes('a chat', note, box)
  check('a chat: the box has the keyboard again', await box.evaluate((el) => el === document.activeElement))
  await page.keyboard.press(command('Control+;'))
  const side = pane.locator('.side-question')
  await side.waitFor()
  note = await tells('a side chat', side, side.locator('textarea'))
  await removes('a side chat', note, side.locator('textarea'))
  await page.keyboard.press('Escape')
  await side.waitFor({ state: 'detached' })
  note = pane.locator('.api-key-note')
  await box.fill(`send ${claudeKey}`)
  await note.waitFor()
  await box.press('Enter')
  check('a chat: a message with a key is sent all the same', await until(() => existsSync(got) && readFileSync(got, 'utf8').includes(claudeKey)))
  check('a chat: and the line goes with it', await until(async () => (await note.count()) === 0))

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const fresh = page.locator('.new-page')
  const first = fresh.locator('.composer-box textarea')
  await first.waitFor()
  note = await tells('the New session page', fresh, first)
  await captureWindow(app, join(shotsDir, 'api-key-note-new.png'))
  await removes('the New session page', note, first)

  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  const shot = async (name) => {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
  }
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  const typed = phone.locator('.phone-chat textarea')
  await typed.waitFor()
  await until(() => typed.isEnabled())
  note = await tells('a chat on a phone', phone.locator('.phone-chat'), typed)
  await shot('api-key-note-phone.png')
  check('a chat on a phone: the page is no wider than the phone', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await removes('a chat on a phone', note, typed)
  await phone.goBack()
  await phone.locator('.phone-new').click()
  const form = phone.locator('.phone-new-form')
  note = await tells('a new session on a phone', form, form.locator('textarea'))
  await shot('api-key-note-phone-new.png')
  await removes('a new session on a phone', note, form.locator('textarea'))
  check('a new session on a phone: Remove does not start it', await form.isVisible())

  const kept = [join(userData, 'state.json'), ...(existsSync(join(userData, 'logs')) ? readdirSync(join(userData, 'logs')).map((f) => join(userData, 'logs', f)) : [])]
  check('a key only typed is in neither the saved state nor the log', kept.every((f) => !readFileSync(f, 'utf8').includes(githubKey)), `${kept.length} files`)
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
