// End-to-end check that a message sent to a Codex chat that ran on through a restart (an update) goes,
// though Codex answers late or not the first time: the app asks for the conversation again. When
// Codex does not answer at all, the chat says so, and the message can be tried again or put back in
// the box; one still waiting as the app is closed is offered again by the app that opens next. Hidden
// like layout.e2e.mjs; no real agent is started: the Codex command is a stand-in.
//
//   pnpm build && node e2e/codex-taken-up-late.e2e.mjs

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (data, extra = {}) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...extra },
    stdio: 'ignore',
  })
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
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}

const THREAD = '0a0b0c0d-1111-7222-8333-944455566692'
const data = tempFolder()
for (const dir of ['work', 'codex-home']) mkdirSync(join(data, dir))
// What asks for the conversation waits for its answer while the file "late" is there, and gets none while "silent" is.
writeFileSync(join(data, 'codex-stand-in.mjs'), `import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const data = process.env.OYAKATA_E2E_DIR
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const threadId = '${THREAD}'
const file = join(dir, 'rollout-2026-12-24T09-00-00-' + threadId + '.jsonl')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const record = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
let n = 0
const late = []
// An MCP server asks for a form once the file "form" is there.
const forms = setInterval(() => {
  if (!process.env.OYAKATA_SESSION_ID || !existsSync(join(data, 'form'))) return
  clearInterval(forms)
  out({ method: 'mcpServer/elicitation/request', id: 'form-1', params: { threadId, turnId: null, serverName: 'notes', environmentId: null, mode: 'form', _meta: null, message: 'Which color?', requestedSchema: { type: 'object', properties: { color: { type: 'string' } } } } })
  appendFileSync(join(data, 'asked'), 'form')
}, 50)
setInterval(() => { if (!existsSync(join(data, 'late'))) for (const o of late.splice(0)) out(o) }, 50)
// Its timer would keep it running once the host that started it has ended.
process.stdin.on('end', () => process.exit(0))
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(join(data, 'sent.log'), JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      record('session_meta', { id: threadId, cwd: m.params.cwd })
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'thread/read') {
      if (!existsSync(join(data, 'silent'))) late.push({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: 'idle' } } } })
    } else if (m.method === 'turn/start') {
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      const id = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
      record('event_msg', { type: 'task_started', turn_id: id })
      record('response_item', { type: 'message', role: 'user', id: 'u-' + id, content: [{ type: 'input_text', text }] })
      setTimeout(() => {
        record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text: 'Answer to ' + text }] })
        record('event_msg', { type: 'task_complete', turn_id: id })
        out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
      }, 50)
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
    // Said for each request once it is answered, as Codex does.
    else if (m.id !== undefined) out({ method: 'serverRequest/resolved', params: { threadId, requestId: m.id } })
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${join(data, 'codex-stand-in.mjs')}"` : `node '${join(data, 'codex-stand-in.mjs')}'` }, trustedFolders: [join(data, 'work')] },
}))
const sent = () => read(data, 'sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const turnsOf = (text) => sent().filter((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === text)).length
const reads = () => sent().filter((m) => m.method === 'thread/read').length
const opens = () => sent().filter((m) => /^thread\/(?:start|resume)$/.test(m.method)).length
const say = async (page, text) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled())
  await box.fill(text)
  await box.press('Enter')
}
const answered = (page, text) => until(async () => (await page.locator('.chat-list').innerText()).includes('Answer to ' + text), 40_000)
const cards = async (page) => (await page.locator('.chat-sent-card').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim())
const noteOf = (page) => page.locator('.composer-note', { hasText: 'Codex does not answer for this conversation' })
const boxText = (page) => page.locator('.composer textarea').inputValue()
const set = (name, on) => on ? writeFileSync(join(data, name), '') : rmSync(join(data, name), { force: true })

const pids = []
let host = 0
let now = null
const open = async () => {
  now = await launch(data, { OYAKATA_KEEP_SESSIONS: '1' })
  pids.push(now.proc.pid)
  await now.page.waitForSelector('.composer textarea')
  return now.page
}
try {
  let page = await open()
  await say(page, 'first')
  check('the chat answers', await answered(page, 'first'))
  host = JSON.parse(read(data, 'session-host.json')).pid
  await quit(now)

  // Asked while no app is open: the card waits for the person.
  set('form', true)
  check('a form is asked for while the app is closed', await until(() => read(data, 'asked') === 'form'))
  // Taken up while the computer is slow: the answer comes after the first question was given up on.
  set('late', true)
  page = await open()
  check('the app that opens next asks Codex for the conversation', await until(() => reads() > 0))
  const form = page.locator('.composer .mcp-ask')
  check('and shows the form asked for meanwhile', await until(async () => (await form.innerText()).includes('Which color?')))
  await form.getByRole('button', { name: 'Dismiss' }).click()
  check('closed, its server is told that nobody answered', await until(() => sent().some((m) => m.id === 'form-1' && m.result?.action === 'cancel')))
  check('and the chat no longer waits for the person', await until(async () => (await page.locator('.st-needs-approval').count()) === 0))
  await say(page, 'sent meanwhile')
  await sleep(6000)
  check('a message sent before Codex answers waits', turnsOf('sent meanwhile') === 0 && (await cards(page)).some((c) => c.includes('Sending… sent meanwhile')), JSON.stringify(await cards(page)))
  set('late', false)
  check('and goes once Codex answers, late as it is', await answered(page, 'sent meanwhile') && turnsOf('sent meanwhile') === 1)
  check('with nothing left waiting', await until(async () => (await cards(page)).length === 0), JSON.stringify(await cards(page)))
  await quit(now)

  // Codex does not answer at all.
  set('silent', true)
  page = await open()
  await say(page, 'try this again')
  const note = noteOf(page)
  check('when Codex does not answer, the chat says the message was not sent', await until(() => note.isVisible(), 45_000) && (await cards(page)).some((c) => c.includes('Not sent yet try this again')), JSON.stringify(await cards(page)))
  mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
  await page.screenshot({ path: join(appDir, '../../.scratch/e2e/codex-taken-up-late.png'), timeout: 10_000 }).catch((err) => console.log('no picture: ' + err))
  check('and the log has it', read(data, 'logs', 'main.log').includes('Codex did not answer for its conversation'))
  set('silent', false)
  await note.getByRole('button', { name: 'Try again' }).click()
  check('Try again sends it once Codex answers', await answered(page, 'try this again') && turnsOf('try this again') === 1)
  check('and the note goes', await until(async () => (await note.count()) === 0))
  await quit(now)

  set('silent', true)
  page = await open()
  await say(page, 'take this back')
  check('the chat says so again', await until(() => noteOf(page).isVisible(), 45_000))
  await page.locator('.composer textarea').fill('half written')
  await noteOf(page).getByRole('button', { name: 'Put back in the box' }).click()
  check('the form closed before the app was is not shown again', (await page.locator('.composer .mcp-ask').count()) === 0)
  check('Put back in the box gives the message back, after what is being written there', await until(async () => (await boxText(page)) === 'half written\ntake this back' && (await cards(page)).length === 0 && (await noteOf(page).count()) === 0), JSON.stringify([await boxText(page), await cards(page)]))
  // Closed with a message that never went, as when the next version is installed.
  await say(page, 'left waiting')
  await until(async () => (await cards(page)).some((c) => c.includes('left waiting')))
  await sleep(1000)
  await quit(now)

  set('silent', false)
  page = await open()
  check('one still waiting as the app was closed is said not to have arrived', await until(async () => (await cards(page)).some((c) => c.includes('Not delivered?') && c.includes('left waiting')), 45_000), JSON.stringify(await cards(page)))
  check('it did not go by itself, nor did the one taken back', turnsOf('left waiting') === 0 && turnsOf('take this back') === 0)
  await page.locator('.chat-sent-card', { hasText: 'left waiting' }).getByRole('button', { name: 'Put back in the box' }).click()
  check('and can be put back in the box', await until(async () => (await boxText(page)) === 'left waiting'), await boxText(page))
  await page.locator('.composer textarea').press('Enter')
  check('and sent', await answered(page, 'left waiting') && turnsOf('left waiting') === 1)
  check('all in the one Codex that ran on', opens() === 1, String(opens()))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  if (now) await now.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(1500)
  for (const pid of [...pids, host]) if (pid && alive(pid)) process.kill(pid)
}
process.exit(failed ? 1 : 0)
