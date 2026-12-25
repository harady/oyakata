// End-to-end check that messages queued in a chat while its agent works are not lost with the window
// they were typed in. The app restarted while the session runs on (an update): they go as the turn
// ends, in order and once. The app closed with its sessions: they are still there, and wait for the
// person; where a turn cut off is asked to go on, they go after that turn, not before or with it. The
// window closed to its icon: they go as the turn ends all the same. The session archived and brought
// back: they wait for the person, also when the window was loaded again in between. The session host restarted from the app: the turn it cut off is asked
// to go on first, and they go after it.
//
//   pnpm build && node e2e/queued-messages-kept.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in, which works on a message that starts
// with "slow" until a file is there. Runs hidden like layout.e2e.mjs.

import { _electron as electron, chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    try {
      if (await test()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}

const standIn = `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = process.env.OYAKATA_E2E_DIR
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
// The hooks the app passed, as Claude Code calls them: they say when a turn begins and ends.
const value = (name) => args[args.indexOf(name) + 1]
const hooks = args.includes('--settings') ? JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} : {}
const id = args.includes('--resume') ? value('--resume') : value('--session-id')
const hook = async (name, extra = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
void hook('SessionStart')
let n = 0
const finish = (text) => {
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + ++n, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Finished: ' + text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  void hook('Stop')
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, 'received.log'), JSON.stringify(text) + '\\n')
    void hook('UserPromptSubmit', { prompt: text })
    if (!text.startsWith('slow')) { setTimeout(() => finish(text), 50); continue }
    const waits = setInterval(() => {
      if (!existsSync(join(data, 'finish'))) return
      clearInterval(waits)
      finish(text)
    }, 50)
  }
})
`

const CONVERSATION = '11111111-2222-4333-8444-555555555555'
const makeData = (goesOn = false) => {
  const data = tempFolder()
  for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
  writeFileSync(join(data, 'stand-in.mjs'), standIn)
  // A conversation there is to go on with.
  const records = join(data, 'claude-home', 'projects', 'work')
  mkdirSync(records, { recursive: true })
  writeFileSync(join(records, `${CONVERSATION}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', sessionId: CONVERSATION, cwd: join(data, 'work'), message: { role: 'user', content: 'Earlier' } }) + '\n')
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', title: 'Docs', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1, vendorSessionId: CONVERSATION }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` }, continueAfterRestart: goesOn },
  }))
  return data
}
const envOf = (data, extra) => ({ ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...extra })
const received = (data) => read(data, 'received.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const queued = async (page) => (await page.locator('.queued-message-row .chat-sent-text').allInnerTexts()).map((s) => s.trim())
const queueTwo = async (page, data, slow) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled())
  await box.fill(slow)
  await box.press('Enter')
  check(`the agent works on "${slow}"`, await until(() => received(data).includes(slow)), received(data).join(' | '))
  await until(() => page.locator('.composer .stop').isVisible())
  for (const text of ['then this', 'and this']) {
    await box.fill(text)
    await box.press('Control+Enter')
  }
  check('two messages wait in the queue', await until(async () => (await queued(page)).join() === 'then this,and this'), (await queued(page)).join())
}
const PAUSED = 'Queue paused because Oyakata was closed.'
const ARCHIVED = 'Queue paused because the session was stopped.'

// ---- The session runs on while the app restarts ------------------------------------------------
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (data) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], { env: envOf(data, { OYAKATA_KEEP_SESSIONS: '1' }), stdio: 'ignore' })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
{
  const data = makeData()
  let host = 0
  let running = await launch(data)
  try {
    await queueTwo(running.page, data, 'slow one')
    host = JSON.parse(read(data, 'session-host.json')).pid
    await quit(running)
    running = null
    running = await launch(data)
    const { page } = running
    check('after a restart, they wait there still', await until(async () => (await queued(page)).join() === 'then this,and this'), (await queued(page)).join())
    check('with nothing for the person to do', await until(async () => !(await page.locator('.composer').innerText()).includes(PAUSED)))
    await sleep(1500)
    check('and nothing goes before the turn ends', received(data).length === 1, received(data).join(' | '))
    writeFileSync(join(data, 'finish'), '')
    check('they go as it ends, in order', await until(() => received(data).length === 3) && received(data).slice(1).join() === 'then this,and this', received(data).join(' | '))
    await sleep(1500)
    check('once each', received(data).length === 3 && (await queued(page)).length === 0, received(data).join(' | '))
  } catch (err) {
    check('the restart was gone through', false, String(err))
  } finally {
    if (running) await quit(running).catch((err) => check('the app quits', false, String(err)))
    if (host && alive(host)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(host), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      else process.kill(host, 'SIGKILL')
    }
  }
}

const startWith = (data) => async (extra = {}) => {
  const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: envOf(data, { OYAKATA_KEEP_SESSIONS: '0', ...extra }) })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  return { app, page }
}

// ---- The app is closed, and the turn it cut off is asked to go on -------------------------------
{
  const data = makeData(true)
  const start = startWith(data)
  let { app, page } = await start()
  try {
    await queueTwo(page, data, 'slow zero')
  } finally {
    await closeApp(app)
  }
  ;({ app, page } = await start())
  try {
    await until(() => received(data).length >= 4, 60_000)
    await sleep(1500)
    const [, goOn, ...rest] = received(data)
    check('the turn cut off is asked to go on first, and what was queued goes after it, once', !!goOn && !['then this', 'and this'].includes(goOn) && rest.join() === 'then this,and this', received(data).join(' | '))
    check('and nothing waits for the person', (await queued(page)).length === 0 && !(await page.locator('.composer').innerText()).includes(PAUSED))
  } finally {
    await closeApp(app)
  }
}

// ---- The app is closed, and its sessions with it -----------------------------------------------
{
  const data = makeData()
  const start = startWith(data)
  let { app, page } = await start()
  try {
    await queueTwo(page, data, 'slow two')
  } finally {
    await closeApp(app)
  }
  ;({ app, page } = await start())
  try {
    check('after the app was closed, they are there', await until(async () => (await queued(page)).join() === 'then this,and this'), (await queued(page)).join())
    check('and say why they wait', await until(async () => (await page.locator('.composer').innerText()).includes(PAUSED)), await page.locator('.composer').innerText())
    await sleep(3000)
    check('nothing goes to the agent unasked', received(data).length === 1, received(data).join(' | '))
    const resume = page.getByRole('button', { name: 'Resume' })
    await until(() => resume.isEnabled())
    await resume.click()
    check('Resume sends them, in order', await until(() => received(data).length === 3) && received(data).slice(1).join() === 'then this,and this', received(data).join(' | '))
    check('and nothing waits any more', await until(async () => (await queued(page)).length === 0 && !(await page.locator('.composer').innerText()).includes(PAUSED)))
  } finally {
    await closeApp(app)
  }

  // ---- The window is closed to its icon --------------------------------------------------------
  if (process.platform !== 'linux') {
    ;({ app, page } = await start({ OYAKATA_FOLD_AFTER_MS: '1000' }))
    try {
      const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
      await queueTwo(page, data, 'slow three')
      const before = received(data).length
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
      await sleep(4000)
      writeFileSync(join(data, 'finish'), '')
      check('with the window closed to its icon, they go as the turn ends', await until(() => received(data).length === before + 2) && received(data).slice(-2).join() === 'then this,and this', received(data).join(' | '))
      check('and the window is let go of after that', await until(async () => (await windows()) === 0), `${await windows()} windows`)
    } finally {
      await closeApp(app)
    }
  }
}

// ---- The session host is restarted as the agent works -------------------------------------------
{
  const data = makeData(true)
  const running = await launch(data)
  const hostNow = () => JSON.parse(read(data, 'session-host.json') || '{}').pid ?? 0
  try {
    const { page } = running
    await queueTwo(page, data, 'slow five')
    const before = hostNow()
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'View', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Resource manager…' }).click()
    await page.getByRole('dialog', { name: 'Resource manager' }).getByRole('button', { name: 'Restart session host' }).click()
    check('a new session host runs', await until(() => hostNow() > 0 && hostNow() !== before, 40_000), `${before} → ${hostNow()}`)
    await until(() => received(data).length >= 4, 60_000)
    await sleep(1500)
    const [, goOn, ...rest] = received(data)
    check('the turn it cut off is asked to go on first, and what was queued goes after it, once', !!goOn && goOn.includes('session host was restarted') && rest.join() === 'then this,and this', received(data).join(' | '))
    check('and nothing waits any more', (await queued(page)).length === 0, (await queued(page)).join())
  } catch (err) {
    check('the session host was restarted', false, String(err).slice(0, 300))
  } finally {
    const host = hostNow()
    await quit(running).catch((err) => check('the app quits', false, String(err)))
    if (host && alive(host)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(host), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      else process.kill(host, 'SIGKILL')
    }
  }
}

// ---- The session is archived as it works, and brought back --------------------------------------
for (const reloaded of [false, true]) {
  const data = makeData()
  const { app, page } = await startWith(data)()
  try {
    await queueTwo(page, data, 'slow four')
    await page.locator('.sidebar .session', { hasText: 'Docs' }).click({ button: 'right' })
    await page.locator('.session-menu .menu-item', { hasText: 'Archive' }).click()
    const archived = () => JSON.parse(read(data, 'state.json')).sessions[0].archived === true
    check('archived, it leaves the workbench', await until(async () => archived() && (await page.locator('.chat').count()) === 0))
    if (reloaded) {
      await page.reload()
      await page.locator('.sidebar').waitFor({ timeout: 20_000 })
    }
    await page.locator('.project.archived .project-toggle').click()
    await page.locator('.project.archived .session', { hasText: 'Docs' }).click()
    await page.locator('dialog.archived-view').getByRole('button', { name: 'Unarchive', exact: true }).click()
    check('brought back, its agent starts again', await until(async () => !archived() && (await page.locator('.composer textarea').isEnabled())))
    await sleep(5000)
    check(`and is sent nothing unasked${reloaded ? ', the window loaded again meanwhile' : ''}`, received(data).length === 1, received(data).join(' | '))
    check('what was queued waits, and says why', (await queued(page)).join() === 'then this,and this' && (await page.locator('.composer').innerText()).includes(ARCHIVED), await page.locator('.composer').innerText())
    await page.getByRole('button', { name: 'Resume' }).click({ timeout: 5000 })
    check('Resume sends it, in order', await until(() => received(data).length === 3) && received(data).slice(1).join() === 'then this,and this', received(data).join(' | '))
  } catch (err) {
    check('the archive was gone through', false, String(err).slice(0, 300))
  } finally {
    await closeApp(app)
  }
}

console.log(failed ? `${failed} failed` : 'queued-messages-kept: ok')
process.exit(failed ? 1 : 0)
