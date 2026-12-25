// What Claude Code tells the person before a call (its progress updates) shows as words in a chat's
// usual view, on the computer and on a phone, once each, and folds with the work once the turn has its
// answer. A view of its thoughts has the running agent write them as summaries, without starting again.
// An older Claude Code is started and shown as before.
//
//   pnpm build && pnpm e2e progress-updates
//
// Hidden like layout.e2e.mjs. No real agent is started: a stand-in writes what Claude Code writes.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const work = join(userData, 'work')
mkdirSync(work)
const log = join(userData, 'heard.log')
const go = (name) => join(userData, `go-${name}`)

const standIn = (version) => `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '${version} (Claude Code)')
  process.exit(0)
}
const heard = (what) => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, ...what }) + '\\n')
heard({ start: args })
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const id = after('--resume') ?? after('--session-id') ?? randomUUID()
const names = ${JSON.stringify(version)} === '2.1.358'
let display = after('--thinking-display') ?? 'updates'
const settings = after('--settings') ? JSON.parse(readFileSync(after('--settings'), 'utf8')) : {}
const hook = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(folder, { recursive: true })
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const record = (type, content, more = {}, mid = 'msg_' + randomUUID()) => appendFileSync(join(folder, id + '.jsonl'), JSON.stringify({ type, uuid: randomUUID(), sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), ...more, message: { role: type, ...(type === 'assistant' ? { id: mid } : {}), content } }) + '\\n')
const says = (block) => record('assistant', [block], names ? { thinkingDisplay: display } : {})
// Its thought (with text only as a summary), what it tells the person, then a call.
const step = (thought, update, name, input) => {
  says({ type: 'thinking', thinking: display === 'summarized' ? thought : '', signature: 's' })
  says({ type: 'thinking', thinking: update, signature: 's' })
  const call = 'toolu_' + randomUUID()
  says({ type: 'tool_use', id: call, name, input })
  record('user', [{ type: 'tool_result', tool_use_id: call, content: 'ok' }])
}
const signal = async (name) => { while (!existsSync(join(${JSON.stringify(userData)}, 'go-' + name))) await new Promise((r) => setTimeout(r, 50)) }
const turn = async (text) => {
  out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [], claude_code_version: '${version}' })
  await hook('UserPromptSubmit', { prompt: text })
  record('user', text)
  const n = text.split(' ').at(-1)
  step('Private thought A ' + n, 'Reading the parser first, for ' + n + '.', 'Read', { file_path: 'parser.ts' })
  step('Private thought B ' + n, 'The empty line is the cause. Fixing it, for ' + n + '.', 'Bash', { command: 'npm test' })
  await signal(n)
  const mid = 'msg_' + n
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'All tests pass, ' + n + '.' } } })
  record('assistant', [{ type: 'text', text: 'All tests pass, ' + n + '.' }], names ? { thinkingDisplay: display } : {}, mid)
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await hook('Stop', { last_assistant_message: 'All tests pass, ' + n + '.' })
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let end
  while ((end = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, end))
    rest = rest.slice(end + 1)
    if (m.type === 'control_request') {
      if (m.request.subtype === 'set_max_thinking_tokens') {
        heard({ asked: m.request })
        display = m.request.thinking_display ?? 'updates'
      }
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
    }
    if (m.type === 'user') void turn(typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join(''))
  }
}).on('end', () => process.exit(0))
`
// On PATH as npm puts Claude Code there, so that it is asked its version: each in a folder of its own.
const programs = (name, version) => {
  const dir = join(userData, name)
  mkdirSync(dir)
  const script = join(dir, 'stand-in.mjs')
  writeFileSync(script, standIn(version))
  writeFileSync(join(dir, 'claude.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\stand-in.mjs" %*\r\n')
  writeFileSync(join(dir, 'claude'), `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 })
  return dir
}
const bins = { now: programs('bin-now', '2.1.358'), older: programs('bin-older', '2.1.290') }

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const heard = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const starts = () => heard().filter((h) => h.start).map((h) => h.start)
const asked = () => heard().filter((h) => h.asked).map((h) => h.asked)
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_') && k.toLowerCase() !== 'path'))
const PATH = process.env.PATH ?? process.env.Path
const start = async (bin) => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [...rootArgs, appDir],
    env: {
      ...env, PATH: `${bin}${process.platform === 'win32' ? ';' : ':'}${PATH}`,
      OYAKATA_MOBILE_PORT: String(port),
      OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
      OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    },
  })
  const page = await app.firstWindow()
  await page.locator('.pane .chat').waitFor({ timeout: 40_000 })
  return { app, page }
}
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Parser', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  settings: { mobile: true, trustedFolders: [work] },
}))

const send = async (page, words) => {
  const box = page.locator('.composer textarea:visible')
  await box.fill(words)
  await box.press('End')
  await box.press('Enter')
}
const list = (surface) => surface.locator('.chat-list')
const count = async (surface, words) => (await list(surface).innerText()).split(words).length - 1
const FIRST = 'Reading the parser first, for '
const SECOND = 'The empty line is the cause. Fixing it, for '
const pick = async (page, name) => {
  await page.locator('.pane .tab, .pane .pane-title').first().click({ button: 'right' })
  await page.locator('.tab-menu[aria-label="Tab"]').getByRole('menuitemradio', { name, exact: true }).click()
}

let { app, page } = await start(bins.now)
try {
  await send(page, 'Fix the parser one')
  check('what it tells of its work shows as it works, once each', await until(async () => (await count(page, `${FIRST}one.`)) === 1 && (await count(page, `${SECOND}one.`)) === 1), await list(page).innerText())
  check('it was not asked for its thoughts, and none show', !starts()[0].includes('--thinking-display') && (await page.locator('.chat-thinking').count()) === 0, JSON.stringify(starts()))
  const working = page.locator('.chat-working')
  const time = () => working.locator('.chat-working-time').innerText()
  const before = await time()
  check('it still says that it works, and for how long', await until(async () => (await time()) !== before), before)
  await captureWindow(app, join(shots, 'progress-updates-normal.png'))

  let code
  if (!await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code))) throw Error('No pairing code')
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  await phone.locator('.phone-session', { hasText: 'Parser' }).first().click()
  check('a phone shows them too, once each', await until(async () => (await count(phone, `${FIRST}one.`)) === 1 && (await count(phone, `${SECOND}one.`)) === 1), await phone.locator('body').innerText())

  writeFileSync(go('one'), '')
  const answered = async (surface, n) => (await count(surface, `All tests pass, ${n}.`)) === 1
  check('its answer comes once, on both', await until(async () => await answered(page, 'one') && await answered(phone, 'one')), await list(page).innerText())
  await phone.close()

  // The next question folds the turn before to its answer.
  await send(page, 'Fix the parser two')
  check('the turn before folds to its answer', await until(async () => (await count(page, `${SECOND}two.`)) === 1 && (await count(page, `${FIRST}one.`)) === 0 && await answered(page, 'one')), await list(page).innerText())
  writeFileSync(go('two'), '')
  await until(() => answered(page, 'two'))

  // Its thoughts, from the next turn on, without starting again.
  await pick(page, 'Thinking summaries')
  check('a view of its thoughts asks the running agent for them', await until(() => asked().length === 1) && asked()[0].thinking_display === 'summarized' && !('max_thinking_tokens' in asked()[0]) && starts().length === 1, JSON.stringify(asked()))
  await send(page, 'Fix the parser three')
  check('which then shows them', await until(async () => (await page.locator('.chat-thinking').count()) === 4), await list(page).innerText())
  check('and each answer before it still once', await answered(page, 'one') && await answered(page, 'two'), await list(page).innerText())
  await captureWindow(app, join(shots, 'progress-updates-thinking.png'))
  writeFileSync(go('three'), '')
  await until(() => answered(page, 'three'))
  await pick(page, 'Normal')
  check('the usual view goes back to what it tells', await until(() => asked().length === 2) && asked()[1].thinking_display === null, JSON.stringify(asked()))
  await send(page, 'Fix the parser four')
  check('and shows it, with no thoughts', await until(async () => (await count(page, `${SECOND}four.`)) === 1 && (await page.locator('.chat-thinking').count()) === 0), await list(page).innerText())
  writeFileSync(go('four'), '')
  await until(() => answered(page, 'four'))
} finally {
  await closeApp(app)
}

// Read again from its file, now with an older Claude Code, which says of no line how its thoughts show.
;({ app, page } = await start(bins.older))
try {
  check('read again, each answer is there once', await until(async () => {
    for (const n of ['one', 'two', 'three', 'four']) if ((await count(page, `All tests pass, ${n}.`)) !== 1) return false
    return true
  }), await list(page).innerText())
  const steps = page.locator('.chat-list details', { hasText: `${FIRST}one.` }).first()
  await steps.locator('summary').first().click()
  check('and what it told is in the work it folded with, once', await until(async () => (await count(page, `${FIRST}one.`)) === 1 && (await count(page, `${SECOND}one.`)) === 1), await list(page).innerText())
  await until(() => starts().length === 2)
  check('an older one starts as before, asked for its thoughts', starts()[1]?.[starts()[1].indexOf('--thinking-display') + 1] === 'summarized', JSON.stringify(starts()))
  await send(page, 'Fix the parser five')
  writeFileSync(go('five'), '')
  check('it answers', await until(async () => (await count(page, 'All tests pass, five.')) === 1), await list(page).innerText())
  check('with its thoughts left out of the usual view', (await count(page, `${FIRST}five.`)) === 0 && (await count(page, 'Private thought')) === 0, await list(page).innerText())
  await pick(page, 'Thinking summaries')
  check('and in the view of them, with nothing more asked of it', await until(async () => (await page.locator('.chat-thinking').count()) >= 4) && asked().length === 2, JSON.stringify(asked()))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
