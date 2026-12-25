// End-to-end check of a chat a usage limit stopped, on the phone's page: it says so above the chat, and
// from there the person has it continue when the limit resets, or another agent take over, as on the
// computer. The agents are offered with their usage, and the account where they have more than one; the new session opens on the phone, also from a
// chat no window shows; one that cannot be handed off says so there, not on the computer; and one whose
// reset is long past goes on once, though Continue is pressed twice before the computer answers.
// Drives a build of the app with Playwright.
//
// No real agent is started: Claude Code's, Codex's and Grok Build's commands are small stand-ins (written
// below), and the usage comes from a file. The phone is a window of the phone's size with no bridge to
// the app, which opens the page over HTTP.
//
//   pnpm build && pnpm e2e mobile-usage-limit

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('mobile-usage-limit-')
const claudeConfig = join(userData, 'claude')
const conversations = join(claudeConfig, 'projects', 'e2e')
mkdirSync(conversations, { recursive: true })
mkdirSync(shotsDir, { recursive: true })
const got = join(userData, 'codex.txt')
const usage = join(userData, 'usage.json')
// Codex has a second account, chosen last in one of the projects.
const second = join(userData, 'codex-second')
const home = join(userData, 'home.txt')
writeFileSync(usage, JSON.stringify([
  { vendor: 'codex', state: 'ok', readAt: -60_000, windows: [{ label: '5h', usedPercent: 34, resetsAt: 7_200_000 }, { label: 'Week', usedPercent: 12, resetsAt: 400_000_000 }] },
  { vendor: 'codex', account: second, state: 'ok', readAt: -60_000, windows: [{ label: '5h', usedPercent: 61, resetsAt: 7_200_000 }] },
  { vendor: 'grok', state: 'ok', readAt: -60_000, windows: [{ label: 'Week', usedPercent: 100, resetsAt: 400_000_000 }] },
]))

// Claude Code: its 5-hour limit is reached whatever it is asked. What was said is in its own file, but for the chat "gone".
const claude = join(userData, 'claude.mjs')
writeFileSync(claude, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) console.log('2.1.334 (Claude Code)')
else if (args[0] === 'auth') console.log('{"loggedIn": true}')
else if (args.includes('stream-json')) {
  const who = process.cwd().split(/[\\\\/]/).pop()
  const value = (name) => args[args.indexOf(name) + 1]
  const id = args.includes('--session-id') ? value('--session-id') : value('--resume')
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  const keep = (o) => who !== 'gone' && appendFileSync(${JSON.stringify(conversations)} + '/' + id + '.jsonl', JSON.stringify({ sessionId: id, ...o }) + '\\n')
  const resetsAt = Math.floor(Date.now() / 1000) + 3 * 3600
  let rest = ''
  let n = 0
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type !== 'user') continue
      const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join('')
      keep({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } })
      out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt, unifiedWindows: { five_hour: { utilization: 1, resetsAt } } } })
      out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
    }
  })
}
`)
// Codex writes down what it is sent.
const codex = join(userData, 'codex.mjs')
writeFileSync(codex, `import { appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const threadId = '12345678-1111-4222-8333-0123456789ab'
const out = (o) => console.log(JSON.stringify(o))
if (!process.argv.includes('app-server')) console.log('Logged in using ChatGPT')
else createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
  else if (m.method === 'thread/start') out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd } } })
  else if (m.method === 'turn/start') {
    writeFileSync(${JSON.stringify(home)}, process.env.CODEX_HOME ?? '')
    appendFileSync(${JSON.stringify(got)}, m.params.input.map((i) => i.text ?? '').join(''))
    out({ id: m.id, result: { turn: { id: 'turn', status: 'inProgress' } } })
    out({ method: 'turn/completed', params: { threadId, turn: { id: 'turn', status: 'completed' } } })
  }
})
`)
const grok = join(userData, 'grok.mjs')
writeFileSync(grok, `console.log('You are logged in with grok.com.')\n`)

const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`
// "aside" is in a workbench not shown; the conversation of "gone" is in no file; "past" was to go on by itself two days ago.
const names = ['work', 'gone', 'aside', 'past']
const conversation = (name) => `1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5${names.indexOf(name)}`
for (const name of names) {
  mkdirSync(join(userData, name))
  if (name !== 'gone') writeFileSync(join(conversations, `${conversation(name)}.jsonl`), JSON.stringify({ type: 'user', uuid: 'first', sessionId: conversation(name), message: { role: 'user', content: `Start on ${name}` } }) + '\n')
}
const stateFile = join(userData, 'state.json')
const pane = (name) => ({ kind: 'pane', id: `p_${name}`, sessionId: name })
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: names.map((name, i) => ({ id: name, vendor: 'claude', cwd: join(userData, name), title: name, createdAt: i + 1, view: 'chat', chatOnly: true, vendorSessionId: conversation(name),
    ...(name === 'past' ? { limitWait: { resetsAt: Date.now() - 48 * 3600_000, stoppedAt: Date.now() - 50 * 3600_000, window: 'five_hour' } } : {}) })),
  workbenches: [
    { id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: [pane('work'), pane('gone'), pane('past')] } },
    { id: 'wb_aside', name: 'Aside', layout: pane('aside') },
  ],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, accounts: { codex: [{ name: 'Second', folder: second }] },
    rememberedAccounts: { [process.platform === 'win32' ? join(userData, 'aside').replaceAll('\\', '/').toLowerCase() : join(userData, 'aside')]: { codex: second } }, commands: { claude: `node "${claude}"`, codex: `node "${codex}"`, grok: `node "${grok}"`, antigravity: 'no-such-agent' } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const state = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const saved = (id) => state().sessions.find((s) => s.id === id)?.limitWait
const brief = () => (existsSync(got) ? readFileSync(got, 'utf8') : '')
const codexIn = (name) => state().sessions.filter((s) => s.vendor === 'codex' && s.cwd === join(userData, name)).length

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_USAGE_FIXTURE: usage },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await page.evaluate(() => { window.alert = (m) => { window.__said = String(m) } })
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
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
  const band = phone.locator('.limit-bar')
  const says = async () => (await band.locator(':scope > span').allInnerTexts()).join(' ')
  const title = () => phone.locator('.phone-chat-title').innerText()
  const menu = band.locator('.options-menu')
  const items = menu.locator('.menu-item')
  const open = (name) => phone.locator('.phone-session .ps-title').getByText(name, { exact: true }).click()
  const back = () => phone.locator('.phone-back').click()
  const say = async (text) => {
    const box = phone.locator('.phone-chat .composer textarea')
    await box.fill(text)
    await phone.locator('.phone-chat .composer .send').click()
  }

  await open('work')
  await until(async () => (await phone.locator('.phone-chat .chat').innerText()).includes('Start on work'))
  check('a chat at no limit says nothing of one', (await band.count()) === 0)
  await say('Add a dark mode switch')
  check('the phone says the limit stopped it, and when it resets', await until(async () => /^Claude hit its 5-hour limit\. It resets at .+\.$/.test(await says()), 40_000), await says())
  check('it offers both ways on', await until(async () => (await band.locator('button').allInnerTexts()).join('|') === 'Continue when it resets|Hand off…'), (await band.locator('button').allInnerTexts()).join('|'))
  const boxes = await band.locator('button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.right, r.height]))
  check('in buttons a finger can press, inside the page', boxes.every(([left, right, height]) => left >= 0 && right <= 390 && height >= 43.5), JSON.stringify(boxes))
  await shot('mobile-usage-limit-1-band.png')

  await band.getByRole('button', { name: 'Continue when it resets' }).click()
  check('chosen there, it is to go on by itself', await until(async () => !!saved('work') && (await says()).includes('The app will continue then.')), await says())
  check('and the computer says so too', await until(async () => (await page.locator('.pane').first().locator('.limit-bar').innerText()).includes('The app will continue then.')))
  await band.getByRole('button', { name: 'Do not continue automatically' }).click()
  check('it is taken back there as well', await until(async () => !saved('work') && !(await says()).includes('will continue')), await says())
  await band.getByRole('button', { name: 'Continue when it resets' }).click()
  await until(async () => !!saved('work') && (await says()).includes('will continue'))

  await band.locator('.limit-hand-off').click()
  await until(async () => (await items.count()) === 2 && (await menu.innerText()).includes('34%'))
  const offered = (await items.allInnerTexts()).map((x) => x.replace(/\s+/g, ' '))
  check('the agents that are here are offered, with their usage', offered.length === 2 && /^Codex .*34% used$/.test(offered[0]) && offered[1] === 'Grok Build At its limit', offered.join(' | '))
  check('it says that going on by itself ends', (await menu.innerText()).includes('This chat will then not continue automatically.'))
  const sheet = await menu.boundingBox()
  check('the list is at the foot of the page, across it', sheet.x === 0 && Math.abs(sheet.width - 390) < 20 && sheet.y > 300, JSON.stringify(sheet))
  await shot('mobile-usage-limit-2-agents.png')
  await items.nth(1).click({ force: true })
  check('one at its limit cannot be chosen', (await menu.count()) === 1 && state().sessions.length === 4)
  await phone.mouse.click(195, 200)
  check('a tap beside the list closes it, and does nothing else', await until(async () => (await menu.count()) === 0) && (await title()) === 'work')

  await band.locator('.limit-hand-off').click()
  await items.nth(0).click()
  check('the other agent gets the conversation', await until(() => brief().includes('User: Add a dark mode switch')), brief().slice(0, 200))
  check('its session opens on the phone', await until(async () => (await title()) === 'work → Codex'), await title())
  await shot('mobile-usage-limit-3-new-session.png')
  check('one session took over, and the first no longer goes on by itself', await until(() => codexIn('work') === 1 && !saved('work')), JSON.stringify([codexIn('work'), saved('work')]))
  await back()
  check('back leads to the list', await until(async () => (await phone.locator('.phone-chat').count()) === 0 && (await phone.locator('.phone-session').count()) === 5))
  await open('work')
  check('the first says who took over', await until(async () => (await says()).includes('Handed off to Codex.')) && (await band.locator('.limit-hand-off').count()) === 0, await says())
  await band.getByRole('button', { name: 'Open the new session' }).click()
  check('and leads there', await until(async () => (await title()) === 'work → Codex'))
  await back()

  await until(async () => (await phone.locator('.phone-chat').count()) === 0)
  await open('gone')
  await say('Rename the module')
  await until(async () => (await band.locator('.limit-hand-off').count()) === 1, 40_000)
  await band.locator('.limit-hand-off').click()
  await items.nth(0).click()
  check('one whose conversation cannot be read is not handed off, and the phone says so', await until(async () => (await says()).includes('It was not handed off.')), await says())
  check('with no message left on the computer', (await page.evaluate(() => window.__said)) === undefined && codexIn('gone') === 0)
  await back()

  await until(async () => (await phone.locator('.phone-chat').count()) === 0)
  await open('aside')
  await until(async () => (await phone.locator('.phone-chat .chat').innerText()).includes('Start on aside'))
  await say('Tidy the docs')
  await until(async () => (await band.locator('.limit-hand-off').count()) === 1, 40_000)
  await band.locator('.limit-hand-off').click()
  check('the account it takes over with is named, with its usage', await until(async () => /^Codex Second .*61% used$/.test((await items.first().innerText()).replace(/\s+/g, ' '))), await menu.innerText())
  await shot('mobile-usage-limit-4-account.png')
  // Another one is remembered by the time it is pressed: nothing starts with one that was not shown.
  await phone.route('**/api/act', (route) => route.continue({ postData: route.request().postData().replace(/,"account":"[^"]*"/, '') }))
  await items.nth(0).click()
  check('one other than was shown is not used', await until(async () => (await says()).includes('It was not handed off.')) && codexIn('aside') === 0, await says())
  await phone.unroute('**/api/act')
  await band.locator('.limit-hand-off').click()
  await items.nth(0).click()
  await until(() => brief().includes('User: Tidy the docs'), 40_000)
  check('the account it was shown is the one used', readFileSync(home, 'utf8') === second && await until(() => state().sessions.some((s) => s.vendor === 'codex' && s.account?.folder === second)), readFileSync(home, 'utf8'))
  check('a chat in a workbench not shown is handed off as well', await until(() => brief().includes('User: Tidy the docs') && codexIn('aside') === 1, 40_000), JSON.stringify([codexIn('aside'), brief().slice(-200)]))
  check('and its new session opens on the phone', await until(async () => (await title()) === 'aside → Codex'), await title())
  await back()

  await until(async () => (await phone.locator('.phone-chat').count()) === 0)
  await open('past')
  const goOn = band.getByRole('button', { name: 'Continue', exact: true })
  check('one whose reset is long past is asked about', await until(async () => (await goOn.count()) === 1, 40_000), await says())
  await phone.route('**/api/act', async (route) => {
    await new Promise((r) => setTimeout(r, 1_500))
    await route.continue()
  })
  await goOn.click()
  await goOn.click({ force: true, timeout: 1_000 }).catch(() => {})
  const wentOn = () => readFileSync(join(conversations, `${conversation('past')}.jsonl`), 'utf8').split('Continue where you left off.').length - 1
  await until(() => wentOn() > 0)
  await new Promise((r) => setTimeout(r, 4_000))
  check('pressed twice before the computer answers, it goes on once', wentOn() === 1, String(wentOn()))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
