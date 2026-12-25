// End-to-end check that the first message of a session in a terminal, waiting for its agent to be ready
// (here for the folder to be trusted, which the agent asks), is not lost as the app closes. The agent
// ran on: it goes once the question is answered, as it would have. The agent was closed too: it is
// put in the agent's box for the person to send, and never sent by itself, also when its workbench
// sleeps before that, or is archived and restored. One kept for a chat no pane had shown is put in the
// chat's box likewise. The session host restarted from the app meanwhile: it goes to the agent started
// again, once that is ready.
//
//   pnpm build && node e2e/first-message-kept.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in, which writes down the keys it gets.
// Runs hidden like layout.e2e.mjs.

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

const standIn = `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
if (!args.includes('--settings')) process.exit(0)
const rule = '─'.repeat(40)
const box = (words) => process.stdout.write('\\x1b[2J\\x1b[H stand-in ready\\r\\n' + rule + '\\r\\n❯ ' + words + '\\r\\n' + rule + '\\r\\n')
let asking = true
let typed = ''
process.stdout.write('\\x1b[?2004h Do you trust the files in this folder?\\r\\n\\r\\n ❯ 1. Yes, proceed\\r\\n   2. No, exit\\r\\n\\r\\n Enter to confirm · Esc to cancel\\r\\n')
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8').on('data', (d) => {
  appendFileSync(join(process.env.OYAKATA_E2E_DIR, 'keys.log'), JSON.stringify(d) + '\\n')
  if (asking) {
    if (!d.includes('\\r')) return
    asking = false
    return box('')
  }
  typed += d.replace(/\\x1b\\[20[01]~/g, '')
  if (typed.includes('\\r')) typed = ''
  box(typed)
})
`

/** Claude Code as a chat runs it: writes down each message it is given. */
const chatStandIn = `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
if (args.includes('--settings')) appendFileSync(join(process.env.OYAKATA_E2E_DIR, 'started.log'), 'started\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') appendFileSync(join(process.env.OYAKATA_E2E_DIR, 'received.log'), JSON.stringify(m.message.content) + '\\n')
  }
})
`

const MESSAGE = 'Write the first words'
const makeData = () => {
  const data = tempFolder()
  for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
  writeFileSync(join(data, 'stand-in.mjs'), standIn)
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: ['s_shell', 's_other'].map((id) => ({ id, vendor: 'shell', title: 'Shell', cwd: join(data, 'work'), createdAt: 1 })),
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_shell' } },
      { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_1', sessionId: 's_other' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` }, defaultSessionView: 'terminal' },
  }))
  return data
}
const envOf = (data, extra) => ({ ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...extra })
/** All the agent was typed, as one text. */
const keys = (data) => read(data, 'keys.log').split('\n').filter(Boolean).map((l) => JSON.parse(l)).join('')
const kept = (data) => read(data, 'queued-messages.json')
const screen = (page) => page.evaluate(() => [...document.querySelectorAll('.xterm-rows')].map((r) => r.textContent).join('\n'))
const asks = (page) => until(async () => (await screen(page)).includes('Do you trust the files'), 40_000)
const startFirst = async (page, data) => {
  await page.locator('.pane').first().getByRole('button', { name: 'New session in this pane' }).click({ timeout: 40_000 })
  const form = page.locator('.new-page')
  await form.getByRole('radio', { name: /Claude/ }).click()
  await form.locator('textarea').fill(MESSAGE)
  await form.locator('textarea').press('Enter')
  check('the agent asks about the folder first', await asks(page), await screen(page))
  await sleep(2500)
  check('and the message waits, kept', keys(data) === '' && kept(data).includes(MESSAGE), `${JSON.stringify(keys(data))} ${kept(data)}`)
}
const row = (page, name) => page.locator('.workbench-list li', { has: page.locator('.wb-name', { hasText: name }) })
/** The workbench shown is left, put to sleep, and opened again. */
const sleepAndWake = async (page) => {
  await row(page, 'Other').locator('.workbench').click()
  await until(async () => !(await screen(page)).includes('Do you trust the files'))
  await row(page, 'Main').locator('.workbench').click({ button: 'right' })
  await page.locator('.workbench-menu .menu-item', { hasText: /^Sleep/ }).click()
  await page.locator('.workbench-list .more-sessions button').click()
  await row(page, 'Main').locator('.wb-asleep').waitFor()
  await sleep(1500)
  await row(page, 'Main').locator('.workbench').click()
}
const trust = async (page) => {
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.press('Enter')
}

/** The workbench shown is archived whole, and restored from there. */
const archiveAndRestore = async (page) => {
  await row(page, 'Main').locator('.workbench').click({ button: 'right' })
  await page.locator('.workbench-menu .menu-item', { hasText: /^Archive workbench/ }).click()
  await page.locator('.archive-undo').waitFor()
  await page.getByRole('region', { name: 'Archived' }).locator('.project-toggle').click()
  const archived = page.locator('.archived-workbenches .workbench', { has: page.locator('.wb-name', { hasText: 'Main' }) })
  await archived.waitFor()
  await sleep(1500)
  check('archived, its agent is gone', !(await screen(page)).includes('Do you trust the files'), await screen(page))
  await archived.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Restore workbench' }).click()
}
/** The question answered, the message is the person's to send. */
const inBoxToSend = async (page, data) => {
  await trust(page)
  check('answered, the message is in the box', await until(async () => (await screen(page)).replace(/\u00a0/g, ' ').includes(MESSAGE)), await screen(page))
  await sleep(4000)
  check('and is not sent by itself', keys(data).split('\r').length === 2 && !keys(data).endsWith('\r'), JSON.stringify(keys(data)))
  check('nor kept any more', !kept(data).includes(MESSAGE), kept(data))
  await trust(page)
  check('Enter sends it', await until(() => keys(data).endsWith('\r') && keys(data).split(MESSAGE).length === 2), JSON.stringify(keys(data)))
}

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
    await startFirst(running.page, data)
    host = JSON.parse(read(data, 'session-host.json')).pid
    await quit(running)
    running = null
    running = await launch(data)
    const { page } = running
    check('after a restart, the question is there still', await asks(page), await screen(page))
    await sleep(2500)
    check('and is not answered by the message', keys(data) === '', JSON.stringify(keys(data)))
    await trust(page)
    check('answered, the message goes', await until(() => keys(data).includes(MESSAGE) && keys(data).endsWith('\r')), JSON.stringify(keys(data)))
    await sleep(2500)
    check('once, and is kept no more', keys(data).split(MESSAGE).length === 2 && !kept(data).includes(MESSAGE), `${JSON.stringify(keys(data))} ${kept(data)}`)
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

// ---- The app is closed, and its sessions with it -----------------------------------------------
{
  const data = makeData()
  const start = async () => {
    const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: envOf(data, { OYAKATA_KEEP_SESSIONS: '0' }) })
    return { app, page: await app.firstWindow() }
  }
  let { app, page } = await start()
  try {
    await startFirst(page, data)
    // The window goes a while after the agent has ended, as when hosts on other machines are waited for.
    await app.evaluate(({ app: main, BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) {
        w.once('close', (e) => {
          e.preventDefault()
          setTimeout(() => main.quit(), 2000)
        })
      }
    })
  } finally {
    await closeApp(app)
  }
  check('closed after its agent ended, the app keeps the message', kept(data).includes(MESSAGE), kept(data))
  ;({ app, page } = await start())
  try {
    check('started again, the agent asks once more', await asks(page), await screen(page))
    await sleep(2500)
    check('and the message is kept still', keys(data) === '' && kept(data).includes(MESSAGE), `${JSON.stringify(keys(data))} ${kept(data)}`)
    await sleepAndWake(page)
    check('its workbench put to sleep and woken, the agent asks again', await asks(page), await screen(page))
    await sleep(2500)
    check('and the message is kept through it', keys(data) === '' && kept(data).includes(MESSAGE), `${JSON.stringify(keys(data))} ${kept(data)}`)
    await inBoxToSend(page, data)
  } finally {
    await closeApp(app)
  }
}

// ---- Its workbench is archived while it waits, and restored ------------------------------------
{
  const data = makeData()
  const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: envOf(data, { OYAKATA_KEEP_SESSIONS: '0' }) })
  try {
    const page = await app.firstWindow()
    await startFirst(page, data)
    await archiveAndRestore(page)
    check('restored, the agent asks again', await asks(page), await screen(page))
    await sleep(2500)
    check('and the message is kept through it', keys(data) === '' && kept(data).includes(MESSAGE), `${JSON.stringify(keys(data))} ${kept(data)}`)
    await inBoxToSend(page, data)
  } finally {
    await closeApp(app)
  }
}

// ---- The session host is restarted while it waits ----------------------------------------------
{
  const data = makeData()
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: envOf(data, { OYAKATA_KEEP_SESSIONS: '0' }) })
  const hostNow = () => JSON.parse(read(data, 'session-host.json') || '{}').pid ?? 0
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    await startFirst(page, data)
    const before = hostNow()
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'View', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Resource manager…' }).click()
    const manager = page.getByRole('dialog', { name: 'Resource manager' })
    await manager.getByRole('button', { name: 'Restart session host' }).click()
    check('a new session host runs', await until(() => hostNow() > 0 && hostNow() !== before, 40_000), `${before} → ${hostNow()}`)
    await page.keyboard.press('Escape')
    await sleep(3000)
    check('its agent, started again, asks once more', await asks(page), await screen(page))
    check('and the message waits still', keys(data) === '' && kept(data).includes(MESSAGE), `${JSON.stringify(keys(data))} ${kept(data)}`)
    await trust(page)
    check('answered, the message goes, once', await until(() => keys(data).includes(MESSAGE) && keys(data).endsWith('\r')) && keys(data).split(MESSAGE).length === 2, JSON.stringify(keys(data)))
    check('and is kept no more', !kept(data).includes(MESSAGE), kept(data))
  } catch (err) {
    check('the restart of the session host was gone through', false, String(err).slice(0, 300))
  } finally {
    await closeApp(app)
  }
}

// ---- The same, for a chat ----------------------------------------------------------------------
// A chat that a pane showed has its message as a card, kept by itself (chat-sent-restart.e2e.mjs).
{
  const data = tempFolder()
  for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
  writeFileSync(join(data, 'chat.mjs'), chatStandIn)
  writeFileSync(join(data, 'queued-messages.json'), JSON.stringify({ s_chat: { messages: [{ text: MESSAGE, vendor: 'claude', first: true }] } }))
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', title: 'Docs', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${join(data, 'chat.mjs')}'` } },
  }))
  const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: envOf(data, { OYAKATA_KEEP_SESSIONS: '0' }) })
  try {
    const page = await app.firstWindow()
    const box = page.locator('.chat .composer-box textarea')
    check('in a chat, the message is in its box', await until(async () => (await box.inputValue({ timeout: 1000 })) === MESSAGE, 40_000), await box.inputValue({ timeout: 1000 }).catch((err) => String(err)))
    check('which says why it did not go', await until(async () => (await page.locator('.chat .composer').innerText()).includes('Not sent yet, because Oyakata was closed.')), await page.locator('.chat .composer').innerText())
    check('and its agent runs', await until(() => read(data, 'started.log') !== ''))
    await sleep(3000)
    check('which is not sent it by itself', read(data, 'received.log') === '' && !kept(data).includes(MESSAGE), `${read(data, 'received.log')} ${kept(data)}`)
    await box.press('Enter')
    check('Enter sends it to it', await until(() => read(data, 'received.log').split(MESSAGE).length === 2), read(data, 'received.log'))
  } finally {
    await closeApp(app)
  }
}

console.log(failed ? `${failed} failed` : 'first-message-kept: ok')
process.exit(failed ? 1 : 0)
