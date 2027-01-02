// The set-up of Codex's sandbox on Windows, offered above the message box: what it says before it is
// pressed, how it goes on when it fails, and that the chats which waited for it go on as workspaces once
// they are free, with nothing written or waiting in them lost; also when it was set up while the app was
// started again and the chats ran on. Not on the phone page. Hidden like
// layout.e2e.mjs; no real agent is started and nothing is set up: the Codex command is a stand-in.
//
//   pnpm build && node e2e/codex-sandbox-setup.e2e.mjs

import { _electron as electron, chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('codex-sandbox-setup: passed (skipped: it is about Windows)')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const data = tempFolder()
const codexHome = join(data, 'codex-home')
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`
const NAMES = ['one', 'two', 'three']
const day = join(codexHome, 'sessions', '2026', '12', '27')
for (const dir of [shotsDir, day, join(data, 'claude-home'), ...NAMES.map((n) => join(data, n))]) mkdirSync(dir, { recursive: true })
const threadOf = (name) => `0a0b0c0d-1111-7222-8333-94445556671${NAMES.indexOf(name) + 1}`
for (const name of NAMES) {
  writeFileSync(join(day, `rollout-2026-12-27T09-00-0${NAMES.indexOf(name)}-${threadOf(name)}.jsonl`), [
    { type: 'session_meta', payload: { id: threadOf(name), cwd: join(data, name) } },
    { type: 'response_item', payload: { type: 'message', id: 'u1', role: 'user', content: [{ type: 'input_text', text: `What is in ${name}?` }] } },
    { type: 'response_item', payload: { type: 'message', id: 'a1', role: 'assistant', content: [{ type: 'output_text', text: 'A page and its styles.' }] } },
  ].map((l) => JSON.stringify({ timestamp: '2026-12-27T00:00:00.000Z', ...l })).join('\n') + '\n')
}

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve(test()).catch(() => false)) return true
  return false
}

// As Codex does: one that runs keeps what it found as it started, though it reads its settings anew, and
// only one started after the set-up has a workspace that writes. A set-up ends as the file `answer` says; a turn "slow" when `finish` is there.
const stand = join(data, 'codex-stand-in.mjs')
writeFileSync(stand, `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [{ slug: 'plain-model', display_name: 'Plain Model', visibility: 'list', priority: 0, supported_reasoning_levels: [{ effort: 'medium' }], default_reasoning_level: 'medium', service_tiers: [] }] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('codex-cli 0.180.0'); process.exit(0) }
const data = ${JSON.stringify(data)}
const configured = join(process.env.CODEX_HOME, 'configured')
const ready = existsSync(configured)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const folder = basename(process.cwd())
const types = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' }
const once = (file, then) => {
  const waits = setInterval(() => {
    if (!existsSync(join(data, file))) return
    clearInterval(waits)
    then()
  }, 50)
}
let threadId = ''
let turn = null
let turns = 0
const end = () => {
  const id = turn
  turn = null
  out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(join(data, 'sent.log'), JSON.stringify({ folder, pid: process.pid, ...m }) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.180.0 (fixtures)', codexHome: process.env.CODEX_HOME, platformFamily: 'windows', platformOs: 'windows' } })
    else if (m.method === 'config/read') out({ id: m.id, result: { config: existsSync(configured) ? { windows: { sandbox: readFileSync(configured, 'utf8') } } : {}, ...(m.params.includeLayers ? { layers: [] } : {}) } })
    else if (m.method === 'configRequirements/read') out({ id: m.id, result: { requirements: null } })
    else if (m.method === 'windowsSandbox/readiness') out({ id: m.id, result: { status: ready ? 'ready' : 'notConfigured' } })
    else if (m.method === 'windowsSandbox/setupStart') {
      out({ id: m.id, result: { started: true } })
      once('answer', () => {
        const answer = JSON.parse(readFileSync(join(data, 'answer'), 'utf8'))
        rmSync(join(data, 'answer'))
        if (answer.success) writeFileSync(configured, m.params.mode)
        out({ method: 'windowsSandbox/setupCompleted', params: { mode: m.params.mode, error: null, ...answer } })
      })
    } else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      threadId = m.params.threadId ?? '0a0b0c0d-1111-7222-8333-944455566799'
      const asked = m.params.sandbox ?? 'read-only'
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: types[asked === 'workspace-write' && !ready ? 'read-only' : asked] }, approvalPolicy: m.params.approvalPolicy ?? 'on-request', approvalsReviewer: 'user' } })
    } else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: threadId, cwd: process.cwd(), status: { type: turn ? 'active' : 'idle' } } } })
    else if (m.method === 'turn/start') {
      turn = 'turn-' + randomUUID() + '-' + ++turns
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      if (text === 'slow') once('finish', end)
      else if (text === 'ask') out({ method: 'item/commandExecution/requestApproval', id: 'may-i', params: { threadId, turnId: turn, itemId: 'cmd-1', command: 'echo hello', reason: 'Say hello' } })
      else setTimeout(end, 50)
    } else if (m.id === 'may-i') end()
    else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)

const session = (name) => ({ id: `s_${name}`, vendor: 'codex', title: `Chat ${name}`, view: 'chat', chatOnly: true, cwd: join(data, name), createdAt: 1, lastActiveAt: Date.now(), vendorSessionId: threadOf(name), launch: { permission: 'workspace-write' }, chosenPermission: true })
const pane = (name) => ({ kind: 'pane', id: `p_${name}`, sessionId: `s_${name}` })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: NAMES.map(session),
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [pane('one'), pane('two')] } },
    { id: 'wb_docs', name: 'Docs', layout: pane('three') },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { mobile: true, commands: { codex: `node "${stand}"` }, trustedFolders: NAMES.map((n) => join(data, n)) },
}))
const sent = (folder, method) => {
  const lines = existsSync(join(data, 'sent.log')) ? readFileSync(join(data, 'sent.log'), 'utf8').split('\n').filter(Boolean) : []
  return lines.map((l) => JSON.parse(l)).filter((m) => (!folder || m.folder === folder) && m.method === method)
}
const setUps = () => sent('', 'windowsSandbox/setupStart').map((m) => m.params.mode).join()
const resumed = (name) => sent(name, 'thread/resume').length
const turnsOf = (name) => sent(name, 'turn/start').map((m) => m.params.input.map((x) => x.text).join('')).join()
const answer = (result) => writeFileSync(join(data, 'answer'), JSON.stringify(result))

const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const env = { ...process.env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: codexHome, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_MOBILE_PORT: String(port) }
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env })
/** One whose chats run on as it closes, as they do through an update. Driven over its debugging port: the driver that starts an app ends the session host with it. */
const launchKeeping = async () => {
  const debugPort = port + 1 + Math.floor(Math.random() * 20000)
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${debugPort}`], { env: { ...env, OYAKATA_KEEP_SESSIONS: '1' }, stdio: 'ignore' })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`).catch(() => null)), 30_000)
  let page = null
  await until(async () => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  return {
    firstWindow: async () => page,
    close: async () => {
      void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
      const gone = await until(async () => proc.exitCode !== null || proc.signalCode !== null)
      void browser.close().catch(() => {})
      if (!gone) throw new Error('The app did not quit')
    },
  }
}
const OFFER = 'Codex asks before every file it writes until its sandbox is set up.'
const WAITS = 'Setting up the sandbox…'
const FAILED = 'Could not set up the sandbox.'
let app = await launch()
try {
  let page = await app.firstWindow()
  const chat = (name) => page.locator(`.pane[data-pane-id="p_${name}"]`)
  const note = (name) => chat(name).locator('.codex-sandbox-note')
  const says = async (name) => (await note(name).allInnerTexts()).join(' ').replace(/\s+/g, ' ')
  const acts = async (name) => (await note(name).getByRole('button').allInnerTexts()).join()
  const chip = async (name) => (await chat(name).locator('.permission-chip').innerText()).trim()
  const box = (name) => chat(name).locator('.composer-box textarea')

  // ---- The offer ----
  check('a workspace that only reads for want of the sandbox offers the set-up', await until(async () => (await says('one')).startsWith(OFFER) && (await says('two')).startsWith(OFFER)), `${await says('one')} / ${await says('two')}`)
  check('it says what that adds to the computer', (await says('one')).includes('adds Windows users, a group and firewall rules') && (await says('one')).includes('needs administrator approval and applies to Codex in every folder'), await says('one'))
  check('the chip says what holds now', await chip('one') === 'Read only', await chip('one'))
  check('only the set-up by an administrator is offered at first', await acts('one') === 'Set up,×', await acts('one'))
  await captureWindow(app, join(shotsDir, 'codex-sandbox-offer.png'))
  await page.locator('.workbench', { hasText: 'Docs' }).first().click()
  check('a chat of another workbench offers it too', await until(async () => (await says('three')).startsWith(OFFER)), await says('three'))
  await page.locator('.workbench', { hasText: 'Main' }).first().click()

  // ---- Closed ----
  await note('one').getByRole('button', { name: 'Close' }).click()
  check('closed in one chat, it goes from the others', await until(async () => !(await note('one').count()) && !(await note('two').count())))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await until(() => resumed('one') === 2 && resumed('two') === 2)
  check('after the app starts again it stays away', await until(async () => await chip('one') === 'Read only' && await chip('two') === 'Read only') && !(await until(async () => (await note('one').count()) > 0, 3000)), await says('one'))
  await chat('one').locator('.permission-chip').click()
  const reasons = () => page.locator('.menu-item:has(.mi-note) .mi-label').allInnerTexts()
  check('the menu says on Workspace why it only reads', (await until(async () => (await reasons()).join() === 'Workspace')) && (await page.locator('.mi-note').innerText()) === 'Reads only until the sandbox is set up', (await reasons()).join())
  await captureWindow(app, join(shotsDir, 'codex-sandbox-menu.png'))
  await page.locator('.mi-label', { hasText: /^Workspace$/ }).click()
  check('choosing Workspace offers it again', await until(async () => (await says('one')).startsWith(OFFER) && (await says('two')).startsWith(OFFER)), await says('one'))
  // A chat of a workbench not in front goes on too.
  await page.locator('.workbench', { hasText: 'Docs' }).first().click()
  await until(async () => (await says('three')).startsWith(OFFER))
  await page.locator('.workbench', { hasText: 'Main' }).first().click()

  // ---- The phone ----
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.locator('.phone-session', { hasText: 'Chat one' }).click()
  check('the phone page shows the chat', await until(() => phone.locator('.phone-chat .composer-box textarea').isVisible()))
  check('and not the offer, which only this computer can answer', !(await until(async () => (await phone.locator('.codex-sandbox-note').count()) > 0 || (await phone.locator('body').innerText()).includes('sandbox'), 3000)) && await note('one').isVisible())
  await phone.close()

  // ---- Pressed, and failed ----
  check('nothing was set up unasked', setUps() === '', setUps())
  await note('one').getByRole('button', { name: 'Set up' }).click()
  check('pressed, Codex is asked for it once', await until(() => setUps() === 'elevated'), setUps())
  check('every chat that waits says so', await until(async () => (await says('one')).startsWith(WAITS) && (await says('two')).startsWith(WAITS)) && (await says('one')).includes('Approve it when Windows asks.'), `${await says('one')} / ${await says('two')}`)
  await captureWindow(app, join(shotsDir, 'codex-sandbox-waits.png'))
  await note('one').getByRole('button', { name: 'Close' }).click()
  check('the line that waits can be closed', await until(async () => !(await note('one').count())))
  answer({ success: false, error: 'orchestrator_helper_launch_canceled' })
  check('a failure is said even so', await until(async () => (await says('one')).startsWith(FAILED) && (await says('two')).startsWith(FAILED)), await says('one'))
  check('with both ways to go on', await acts('one') === 'Try again,Use without administrator,×' && (await says('one')).includes('greater risk if prompt injected'), `${await acts('one')} ${await says('one')}`)
  await captureWindow(app, join(shotsDir, 'codex-sandbox-failed.png'))
  // A pane so narrow that the buttons go below the words: nothing sticks out of the line.
  const outside = await note('one').evaluate((line) => {
    line.style.width = '300px'
    const box = line.getBoundingClientRect()
    const out = [...line.querySelectorAll('button, small')].filter((e) => ((r) => r.right > box.right + 1 || r.bottom > box.bottom + 1)(e.getBoundingClientRect())).length
    const below = line.querySelector('button').getBoundingClientRect().top >= line.querySelector('small').getBoundingClientRect().bottom
    line.style.width = ''
    return { out, below }
  })
  check('in a narrow pane its buttons go below its words', outside.out === 0 && outside.below, JSON.stringify(outside))
  await sleep(2500)
  check('neither is taken unasked', setUps() === 'elevated', setUps())
  await note('two').getByRole('button', { name: 'Try again' }).click()
  check('trying again asks for the same', await until(() => setUps() === 'elevated,elevated'), setUps())
  await until(async () => (await says('one')).startsWith(WAITS))
  answer({ success: false, error: 'orchestrator_helper_launch_canceled' })
  await until(async () => (await says('one')).startsWith(FAILED))
  await note('one').getByRole('button', { name: 'Use without administrator' }).click()
  check('without an administrator only when that is pressed', await until(() => setUps() === 'elevated,elevated,unelevated'), setUps())
  check('and then nothing is to be approved', await until(async () => (await says('one')).startsWith(WAITS)) && !(await says('one')).includes('Approve'), await says('one'))

  // ---- Done: each chat goes on as a workspace once it is free ----
  await box('two').fill('slow')
  await box('two').press('Enter')
  await until(() => chat('two').locator('.composer .stop').isVisible())
  await box('two').fill('ask')
  await box('two').press('Control+Enter')
  check('a turn is under way in the second chat, with a message queued', await until(async () => (await chat('two').locator('.codex-follow-ups .codex-follow-up-text').allInnerTexts()).join().trim() === 'ask') && turnsOf('two') === 'slow', turnsOf('two'))
  await box('two').fill('second draft')
  await box('one').fill('first draft')
  const before = Object.fromEntries(NAMES.map((n) => [n, resumed(n)]))
  answer({ success: true })
  check('set up, the free chat goes on as a workspace', await until(async () => resumed('one') === before.one + 1 && await chip('one') === 'Workspace'), `${resumed('one')} ${await chip('one')}`)
  check('the line is gone from both', await until(async () => !(await note('one').count()) && !(await note('two').count())))
  check('what was typed is there still', await box('one').inputValue() === 'first draft', await box('one').inputValue())
  check('and the conversation', (await chat('one').locator('.chat-list').innerText()).includes('A page and its styles.'))
  check('so does the chat of the other workbench', await until(() => resumed('three') === before.three + 1))
  await sleep(3000)
  check('the chat with a turn under way is left alone', resumed('two') === before.two && turnsOf('two') === 'slow', String(resumed('two')))
  writeFileSync(join(data, 'finish'), '')
  check('its queued message goes first', await until(() => turnsOf('two') === 'slow,ask'), turnsOf('two'))
  const allow = chat('two').getByRole('button', { name: 'Yes', exact: true })
  check('and asks for a permission', await until(() => allow.isVisible()))
  await sleep(3000)
  check('the question waits for its answer', await allow.isVisible() && resumed('two') === before.two, String(resumed('two')))
  await captureWindow(app, join(shotsDir, 'codex-sandbox-question.png'))
  await allow.click()
  check('answered, that chat goes on as a workspace too', await until(async () => resumed('two') === before.two + 1 && await chip('two') === 'Workspace'), `${resumed('two')} ${await chip('two')}`)
  await chat('two').locator('.permission-chip').click()
  await page.locator('.mi-label', { hasText: /^Workspace$/ }).waitFor()
  check('set up, the menu gives no such reason', (await page.locator('.mi-note').count()) === 0)
  await page.keyboard.press('Escape')
  check('with what was typed in it', await box('two').inputValue() === 'second draft', await box('two').inputValue())
  await until(() => box('one').isEnabled())
  await box('one').press('Enter')
  check('a message then goes to the Codex started since, once', await until(() => turnsOf('one') === 'first draft') && sent('one', 'turn/start')[0].pid === sent('one', 'thread/resume').at(-1).pid, turnsOf('one'))
  await sleep(2500)
  check('none starts a second time', resumed('one') === before.one + 1 && resumed('two') === before.two + 1 && resumed('three') === before.three + 1, NAMES.map(resumed).join())
  check('and nothing more was set up', setUps() === 'elevated,elevated,unelevated', setUps())
  await captureWindow(app, join(shotsDir, 'codex-sandbox-done.png'))

  // ---- Set up while the app starts again, the chats running on ----
  const asked = setUps()
  const startAgain = async (start, between = () => {}) => {
    await app.close()
    between()
    app = await start()
    page = await app.firstWindow()
  }
  const configured = join(codexHome, 'configured')
  const both = (test) => until(async () => (await Promise.all(['one', 'two'].map(test))).every(Boolean))
  const goOn = async (was) => await both(async (n) => resumed(n) === was[n] + 1 && await chip(n) === 'Workspace') && await both(async (n) => !(await note(n).count()))
  const counts = () => Object.fromEntries(NAMES.map((n) => [n, resumed(n)]))
  await startAgain(launchKeeping, () => rmSync(configured))
  check('with the sandbox gone, chats started anew offer it', await both(async (n) => (await says(n)).startsWith(OFFER)), await says('one'))
  await note('one').getByRole('button', { name: 'Set up' }).click()
  await until(() => setUps() === `${asked},elevated`)
  const pressed = counts()
  await startAgain(launchKeeping)
  check('the app starts again meanwhile, and takes the chats up', await both(async (n) => (await says(n)).startsWith(OFFER)) && counts().one === pressed.one, await says('one'))
  answer({ success: true })
  check('set up then, both go on as workspaces', await goOn(pressed), JSON.stringify([pressed, counts(), await says('one')]))
  // Started with none, left running, and set up before the app is back.
  await startAgain(launch)
  await both(async (n) => await chip(n) === 'Workspace')
  await startAgain(launchKeeping, () => rmSync(configured))
  await both(async (n) => (await says(n)).startsWith(OFFER))
  const away = counts()
  await startAgain(launch, () => writeFileSync(configured, 'elevated'))
  check('set up while the app was away, both go on as workspaces too', await goOn(away), JSON.stringify([away, counts(), await says('one')]))
  await sleep(2500)
  check('each started again once, and nothing was to be approved again', counts().one === away.one + 1 && counts().two === away.two + 1 && setUps() === `${asked},elevated`, `${JSON.stringify(counts())} ${setUps()}`)
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
console.log(failed ? `${failed} failed` : 'codex-sandbox-setup: ok')
process.exit(failed ? 1 : 0)
