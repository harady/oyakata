// End-to-end check of what keeps Oyakata from taking an update by itself while no window is open: an
// agent at work, a question or a permission that waits, a queued message, a phone that is connected, a
// scheduled task or a bot that is about to begin, a program running in a terminal, a clone, a download.
// Each holds the update back for as long as it goes on, and no longer. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/update-alone.e2e.mjs
//
// Nothing is installed: a hidden run counts each time the update would have been taken (see
// updateAloneHere.ts), after a second of quiet in place of ten minutes. The agents are stand-ins.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { createServer as createTcpServer } from 'node:net'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

if (process.platform === 'linux') {
  console.log('update-alone: passed (skipped: closing the last window quits on Linux)')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = tempFolder()
const work = join(data, 'work')
const codexHome = join(data, 'codex-home')
for (const dir of [work, codexHome, join(data, 'claude-home')]) mkdirSync(dir, { recursive: true })
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true
  return false
}
/** A cue the stand-ins wait for, by the name of a file. */
const cue = (name) => writeFileSync(join(data, name), '')

/** Claude Code in its stream mode. "slow" works until the cue `claude-done`, or fails at the cue `claude-fails`; "ask" has a question for the person. */
writeFileSync(join(data, 'claude.mjs'), `import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = ${JSON.stringify(data)}
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(data, 'where-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...more }) }).catch(() => {}) : Promise.resolve()
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const end = () => hook('Stop').then(() => out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' }))
let working = null
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
      if (m.request.subtype === 'interrupt' && working) { clearInterval(working); working = null; end() }
    }
    if (m.type === 'control_response' && m.response.request_id === 'question') end()
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    if (text === 'ask') {
      const input = { questions: [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Blue', description: '' }, { label: 'Green', description: '' }] }] }
      out({ type: 'control_request', request_id: 'question', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: 'toolu_question', requires_user_interaction: true } })
      continue
    }
    void hook('UserPromptSubmit', { prompt: text }).then(() => {
      if (text !== 'slow') return end()
      working = setInterval(() => {
        const told = ['claude-done', 'claude-fails'].find((name) => existsSync(join(data, name)))
        if (!told) return
        rmSync(join(data, told))
        clearInterval(working)
        working = null
        if (told === 'claude-done') end()
        else hook('StopFailure', { error: 'server_error' }).then(() => out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed', result: 'The turn failed.' }))
      }, 50)
    })
  }
})
`)

/** Codex's app-server. "slow" works until the cue `codex-done`; "ask" asks for a permission. */
writeFileSync(join(data, 'codex.mjs'), `import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [{ slug: 'plain-model', display_name: 'Plain Model', visibility: 'list', priority: 0, supported_reasoning_levels: [{ effort: 'medium' }], default_reasoning_level: 'medium', service_tiers: [] }] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('codex-cli 0.180.0'); process.exit(0) }
const data = ${JSON.stringify(data)}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const threadId = '0a0b0c0d-1111-7222-8333-944455566791'
let turn = null
let n = 0
const end = (status = 'completed') => {
  const id = turn
  turn = null
  if (id) out({ method: 'turn/completed', params: { threadId, turn: { id, status, error: null } } })
}
setInterval(() => {
  if (!turn || !existsSync(join(data, 'codex-done'))) return
  rmSync(join(data, 'codex-done'))
  end()
}, 50)
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.180.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: 'readOnly' }, approvalPolicy: 'on-request', approvalsReviewer: 'user' } })
    else if (m.method === 'turn/start') {
      turn = '0a0b0c0d-1111-7222-8333-' + String(++n).padStart(12, '0')
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      if (text === 'ask') out({ method: 'item/commandExecution/requestApproval', id: 'may-i', params: { threadId, turnId: turn, itemId: 'cmd-1', command: 'echo hello', reason: 'Say hello' } })
      else if (text !== 'slow') setTimeout(end, 50)
    } else if (m.method === 'turn/interrupt') {
      out({ id: m.id, result: {} })
      end('interrupted')
    } else if (m.id === 'may-i') end()
    else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(data, 'program.mjs'), `import { existsSync } from 'node:fs'
console.log('PROGRAM RUNS')
setInterval(() => existsSync(${JSON.stringify(join(data, 'program-done'))}) && process.exit(0), 50)
`)

const session = (vendor, more = {}) => ({ id: `s_${vendor}`, vendor, title: `The ${vendor}`, cwd: work, createdAt: 1, ...more })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('claude', { view: 'chat', chatOnly: true }), session('codex', { view: 'chat', chatOnly: true, launch: { permission: 'read-only' } }), session('shell')],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.34, 0.33, 0.33], children: ['claude', 'codex', 'shell'].map((v) => ({ kind: 'pane', id: `p_${v}`, sessionId: `s_${v}` })) } }],
  activeWorkbenchId: 'wb_main',
  settings: { mobile: true, commands: { claude: `node "${join(data, 'claude.mjs')}"`, codex: `node "${join(data, 'codex.mjs')}"` }, trustedFolders: [work] },
}))

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir, ...rootArgs],
  env: {
    ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: codexHome, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_TEST_UPDATE_READY: '99.0.0', OYAKATA_UPDATE_ALONE_QUIET_MS: '1000', OYAKATA_FOLD_AFTER_MS: '300', OYAKATA_TEST_BOT_GATHER_MS: '9000',
  },
})
try {
  let page = await app.firstWindow()
  const pane = (vendor) => page.locator(`.pane[data-pane-id="p_${vendor}"]`)
  const box = (vendor) => pane(vendor).locator('.composer-box textarea')
  const taken = () => app.evaluate(() => globalThis.oyakataTestUpdateAlone.taken)
  const holds = () => app.evaluate(() => globalThis.oyakataTestUpdateAlone.holds())
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  const shut = async () => {
    if (await windows()) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    return until(async () => (await windows()) === 0, 10_000)
  }
  const open = async () => {
    const next = app.waitForEvent('window')
    await app.evaluate(() => globalThis.oyakataTestTray.open())
    page = await next
    await until(async () => (await box('codex').isEnabled().catch(() => false)) && (await box('claude').isEnabled().catch(() => false)), 30_000)
  }
  const say = async (vendor, text) => {
    await until(() => box(vendor).isEnabled(), 30_000)
    await box(vendor).fill(text)
    await box(vendor).press('Enter')
  }
  /** Taken again: nothing is in the way. */
  const goes = async (ms = 30_000) => {
    const before = await taken()
    return until(async () => (await taken()) > before, ms)
  }
  /** With no window open: `begin` was done, `reason` is in the way for as long as it goes on, and `end` ends it. */
  const holdsBack = async (what, reason, end, { ms = 3500 } = {}) => {
    check(`${what}: every window is closed`, await shut())
    const found = await until(async () => reason.test((await holds()) ?? ''), 10_000)
    await sleep(300)
    const before = await taken()
    await sleep(ms)
    const now = await holds()
    check(`${what}: the update is not taken`, found && (await taken()) === before && reason.test(now ?? ''), `${now}; ${before} to ${await taken()}`)
    await end()
    check(`${what}: once that is over, it is`, (await shut()) && (await goes()), String(await holds()))
  }

  await until(async () => (await box('codex').isEnabled().catch(() => false)) && (await box('claude').isEnabled().catch(() => false)), 40_000)
  await until(async () => /\S/.test(await pane('shell').locator('.xterm-rows').innerText()), 20_000)
  const first = await taken()
  await sleep(3000)
  check('with a window open, the update is not taken', (await taken()) === first && (await holds()) === 'a window is open', `${await holds()} ${await taken()}`)
  check('with none, and nothing going on, it is', (await shut()) && (await goes()), String(await holds()))

  // ---- An agent at work ----
  await open()
  await say('claude', 'slow')
  await until(() => pane('claude').locator('.composer .stop').isVisible())
  await holdsBack('Claude Code at work', /^session s_claude is working$/, () => cue('claude-done'))
  await open()
  await say('codex', 'slow')
  await until(() => pane('codex').locator('.composer .stop').isVisible())
  await holdsBack('Codex at work', /^session s_codex is working$/, () => cue('codex-done'))

  // ---- The person is waited for ----
  await open()
  await say('claude', 'ask')
  check('(a question shows)', await until(async () => (await pane('claude').innerText()).includes('Which color?')), await pane('claude').innerText())
  await holdsBack('a question', /^(a question waits|session s_claude is needs-approval)$/, async () => {
    await open()
    await until(async () => (await pane('claude').innerText()).includes('Which color?'))
    await pane('claude').getByText('Blue', { exact: true }).first().click()
    await until(async () => !(await pane('claude').getByText('Green', { exact: true }).count()))
  })
  await open()
  await say('codex', 'ask')
  check('(a permission is asked for)', await until(async () => (await pane('codex').innerText()).includes('echo hello')), await pane('codex').innerText())
  await holdsBack('a permission', /^(a question waits|session s_codex is needs-approval)$/, async () => {
    await open()
    await pane('codex').getByRole('button', { name: 'Yes', exact: true }).click()
    await until(async () => !(await pane('codex').getByRole('button', { name: 'Yes', exact: true }).count()))
  })

  // ---- A queued message, its agent stopped (Codex) or its turn failed (Claude Code) ----
  for (const vendor of ['codex', 'claude']) {
    await open()
    await say(vendor, 'slow')
    await until(() => pane(vendor).locator('.composer .stop').isVisible())
    await box(vendor).fill('later')
    await box(vendor).press('Control+Enter')
    const row = () => pane(vendor).locator('.queued-message-row')
    await until(async () => (await row().count()) === 1)
    if (vendor === 'codex') await pane(vendor).locator('.composer .stop').click()
    else cue('claude-fails')
    await until(async () => !(await pane(vendor).locator('.composer .stop').count()))
    check(`(${vendor}: a message waits, and nothing works)`, (await row().count()) === 1, await pane(vendor).locator('.composer').innerText())
    // A window that keeps the message itself stays, closed.
    const reason = new RegExp(`^a message waits for session s_${vendor}$`)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    const found = await until(async () => reason.test((await holds()) ?? ''))
    await sleep(300)
    const before = await taken()
    await sleep(3500)
    check(`a message queued for ${vendor}: the update is not taken`, found && (await taken()) === before && reason.test((await holds()) ?? ''), `${await holds()}; ${before} to ${await taken()}`)
    if (await windows()) await app.evaluate(() => globalThis.oyakataTestTray.open())
    else await open()
    await until(async () => (await row().count()) === 1)
    await row().getByRole('button', { name: /^(Delete|Cancel queued message)$/ }).click()
    await until(async () => !(await row().count()))
    await box(vendor).fill('')
    check(`a message queued for ${vendor}: taken back, it is`, (await shut()) && (await goes()), String(await holds()))
  }

  // ---- A program in a terminal ----
  await open()
  await pane('shell').locator('.xterm').click()
  await page.keyboard.type(`node "${join(data, 'program.mjs')}"`)
  await page.keyboard.press('Enter')
  check('(a program runs in the terminal)', await until(async () => /^PROGRAM RUNS/m.test(await pane('shell').locator('.xterm-rows').innerText())), await pane('shell').locator('.xterm-rows').innerText())
  await holdsBack('a program in a terminal', /^a terminal runs a program$/, () => cue('program-done'))

  // ---- A clone, and a download of a page in the app's browser: each goes on without its window ----
  const slow = createServer((request, response) => {
    if (request.url === '/') return response.setHeader('content-type', 'text/html').end('<a href="/file" download>Save it</a>')
    if (request.url !== '/file') return
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="file.bin"', 'content-length': 100_000 })
    response.write(Buffer.alloc(60_000, 97))
    giveRest = () => response.end(Buffer.alloc(40_000, 97))
  })
  let giveRest = null
  await new Promise((done) => slow.listen(0, '127.0.0.1', done))
  const address = `http://127.0.0.1:${slow.address().port}/`
  // It takes a connection and says nothing: Git waits.
  const mute = createTcpServer()
  const calls = new Set()
  mute.on('connection', (socket) => void calls.add(socket.on('error', () => {})))
  await new Promise((done) => mute.listen(0, '127.0.0.1', done))
  await open()
  await page.evaluate(([at, into]) => void window.oyakata.cloneRepository(at, into), [`https://127.0.0.1:${mute.address().port}/owner/app.git`, work])
  check('(Git asks for the repository)', await until(() => calls.size > 0))
  await holdsBack('a clone', /^a copy is being made$/, () => {
    mute.close()
    for (const socket of calls) socket.destroy()
  })

  const file = join(data, 'file.bin')
  await app.evaluate(({ session }, to) => void session.fromPartition('persist:oyakata-browser').prependListener('will-download', (_event, item) => item.setSavePath(to)), file)
  await open()
  await page.evaluate((at) => window.dispatchEvent(new CustomEvent('oyakata:open-in-browser', { detail: at })), address)
  await until(() => page.evaluate(() => document.querySelector('webview')?.executeJavaScript('!!document.querySelector("a")')).catch(() => false))
  await page.evaluate(() => document.querySelector('webview').executeJavaScript('document.querySelector("a").click()', true))
  check('(a download begins)', await until(() => !!giveRest))
  await holdsBack('a download of a page', /^a copy is being made$/, async () => {
    giveRest()
    check('(the file is there whole, its window closed)', await until(() => existsSync(file) && readFileSync(file).length === 100_000))
  })
  slow.close()

  // ---- A phone ----
  await open()
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const { token } = await (await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Phone' }) })).json()
  const away = new AbortController()
  const events = await fetch(`${base}/api/events`, { headers: { authorization: `Bearer ${token}` }, signal: away.signal })
  check('(a phone is connected)', events.status === 200, String(events.status))
  await holdsBack('a phone', /^a phone is connected$/, () => away.abort())

  // ---- About to begin: the app's clock is put just before the hour ----
  const clock = (at) => app.evaluate((_e, at) => {
    globalThis.realNow ??= Date.now
    const by = at === null ? 0 : at - globalThis.realNow()
    Date.now = () => globalThis.realNow() + by
  }, at)
  const beforeTheHour = () => {
    const at = new Date(Date.now() + 3_600_000)
    at.setMinutes(0, 0, 0)
    return at.getTime() - 100_000
  }
  const task = { id: 't_soon', name: 'Soon', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', background: true, cwd: work, prompt: 'echo done', createdAt: Date.now() }
  await open()
  await page.evaluate((t) => window.oyakata.saveScheduledTask(t), task)
  check('a scheduled task that is not due soon is not in the way', new Date().getMinutes() > 54 || ((await shut()) && (await goes())), String(await holds()))
  if (!(await windows())) await open()
  await clock(beforeTheHour())
  await page.evaluate((t) => window.oyakata.saveScheduledTask(t), task)
  await holdsBack('a scheduled task about to begin', /^not now$/, async () => {
    await open()
    await page.evaluate((t) => window.oyakata.saveScheduledTask({ ...t, enabled: false }), task)
  })

  await open()
  const made = await page.evaluate(() => window.oyakata.createBot({ name: 'News', role: 'Read the news.', projects: [], vendor: 'claude' }))
  check('(a bot is made)', made.ok, JSON.stringify(made))
  await clock(beforeTheHour())
  await page.evaluate((id) => window.oyakata.updateBot(id, { lookAround: { hours: [...Array(24).keys()], weekdaysOnly: false, focus: 'Nothing.' } }), made.bot.id)
  await holdsBack('a bot about to look around', /^not now$/, async () => {
    await open()
    await page.evaluate((id) => window.oyakata.updateBot(id, { lookAround: null }), made.bot.id)
  })
  await clock(null)

  // ---- Something kept for a bot, given to it a while later ----
  await open()
  await page.locator('.side-section.bots button.workbench.bot', { hasText: 'News' }).click()
  const whereFile = join(data, 'where-s_claude.json')
  await until(() => existsSync(whereFile))
  const where = JSON.parse(readFileSync(whereFile, 'utf8'))
  const asClaude = async (...args) => (await fetch(where.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: where.session, args }) })).json()
  check('(the bot is known)', await until(async () => (await asClaude('session', 'list')).message?.includes('News')))
  check('(and at rest, with its workbench shown)', (await shut()) && (await goes()), String(await holds()))
  const sent = await asClaude('session', 'send', '--to', 'News', 'The build is green.')
  check('(it is sent something)', sent.ok === true, JSON.stringify(sent))
  // It is given through a window made for it, which only a hidden run shows (see createWindow): that one is closed.
  await holdsBack('something kept for a bot', /^not now$/, async () => {
    check('(the bot is given it)', await until(async () => (await windows()) > 0, 30_000))
    await until(async () => (await app.evaluate(() => globalThis.oyakataTestUpdateAlone.holds())) === 'a window is open')
    await sleep(1500)
  })
} catch (err) {
  check('the check ran to its end', false, String(err?.stack ?? err))
} finally {
  await Promise.race([app.close().catch(() => {}), sleep(15_000)])
}
console.log(failed ? `${failed} failed` : 'update-alone: ok')
process.exit(failed ? 1 : 0)
