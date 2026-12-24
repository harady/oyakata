// End-to-end check of messages sent while a chat's agent is still starting: each reaches the agent
// once, or, when the agent ends first, shows as not delivered and is not sent again. Hidden like
// layout.e2e.mjs.
//
// No real agent is started. The Codex stand-in keeps the conversation from opening until it is told
// to, and refuses a turn asked for before that; it and the Claude Code stand-in end when told to.
//
//   pnpm build && node e2e/chat-send-while-starting.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const conversation = '11111111-2222-4333-8444-555555555555'

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const linesOf = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

/** Starts the app on one chat of `vendor`, its stand-in written by `standIn`. */
async function open(vendor, standIn) {
  const userData = tempFolder()
  const work = join(userData, 'work')
  mkdirSync(work, { recursive: true })
  const log = join(userData, 'received.log')
  const openNow = join(userData, 'open')
  const endNow = join(userData, 'end')
  const env = { CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex-home') }
  const command = standIn({ userData, log, openNow, endNow, env })
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_chat', vendor, cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { [vendor]: command } },
    }),
  )
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: {
      ...process.env,
      ...env,
      [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''),
      OYAKATA_USER_DATA: userData,
      OYAKATA_HIDDEN: '1',
      OYAKATA_LANGUAGE: 'en',
      OYAKATA_KEEP_SESSIONS: '0',
    },
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  const box = page.locator('.composer textarea')
  return {
    app,
    page,
    log,
    openNow,
    endNow,
    send: async (text) => {
      await box.fill(text)
      await box.press('Enter')
    },
    card: (text) => page.locator('.chat-sent-card', { hasText: text }),
    // Said a while after the app hears that the agent ended (SENT_SETTLE_MS in chat.tsx): the
    // window's clock is moved on a second at a time until it is (see clock.install below).
    shownAsLost: (text) => until(async () => {
      await page.clock.fastForward(1_000)
      return (await page.locator('.chat-sent-card', { hasText: text }).innerText()).includes('Not delivered?')
    }, 30000),
    restart: () => page.getByRole('button', { name: 'Restart' }).first().click(),
  }
}

// --- Codex -------------------------------------------------------------------------------------

const codex = await open('codex', ({ userData, log, openNow, endNow, env }) => {
  const folder = join(env.CODEX_HOME, 'sessions', '2026', '11', '30')
  mkdirSync(folder, { recursive: true })
  const rollout = join(folder, `rollout-2026-11-30T09-00-00-${conversation}.jsonl`)
  const line = (role, text) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } }) + '\n'
  writeFileSync(rollout, line('user', 'Earlier question') + line('assistant', 'Earlier answer'))
  const fake = join(userData, 'fake-codex.mjs')
  writeFileSync(
    fake,
    `import { appendFileSync, existsSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') {
  console.log('Logged in using ChatGPT')
  process.exit(0)
}
if (!args.includes('app-server')) process.exit(0)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const log = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n')
let opened = false
let turns = 0
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'thread/resume') {
      log({ method: m.method })
      const wait = setInterval(() => {
        if (existsSync(${JSON.stringify(endNow)})) process.exit(1)
        if (!existsSync(${JSON.stringify(openNow)})) return
        clearInterval(wait)
        opened = true
        out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: m.params.cwd }, model: 'stand-in' } })
      }, 50)
    } else if (m.method === 'turn/start') {
      const text = m.params.input.map((x) => x.text ?? '').join('')
      log({ method: m.method, text, early: !opened })
      if (!opened) {
        out({ id: m.id, error: { code: -32600, message: 'thread not loaded' } })
        continue
      }
      const id = 'turn-' + ++turns
      const record = (role, said) => appendFileSync(${JSON.stringify(rollout)}, JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: said }] } }) + '\\n')
      record('user', text)
      record('assistant', 'Done: ' + text)
      out({ id: m.id, result: { turn: { id } } })
      out({ method: 'turn/started', params: { threadId: m.params.threadId, turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/completed', params: { threadId: m.params.threadId, turn: { id, status: 'completed', error: null } } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`,
  )
  return process.platform === 'win32' ? `node "${fake}"` : `node '${fake}'`
})
try {
  const { log, openNow, endNow, send, card, shownAsLost, restart, page } = codex
  const received = (method) => linesOf(log).filter((l) => l.method === method)

  check('Codex is asked to open the conversation', await until(() => received('thread/resume').length === 1, 30000))
  await send('lost with the first start')
  check('a message sent while Codex opens waits in the chat', await until(async () => (await card('lost with the first start').count()) === 1))
  await pause(700)
  check('and is not given to Codex yet', received('turn/start').length === 0, JSON.stringify(received('turn/start')))
  // A picture with no words, too.
  const box = page.locator('.composer textarea')
  const pictures = page.locator('.composer-attachments li')
  await box.evaluate((el) => {
    const clipboardData = new DataTransfer()
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
    clipboardData.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await until(async () => (await pictures.count()) === 1)
  await box.press('Enter')
  check('a picture sent alone waits as well', await until(async () => (await card('1 attached').count()) === 1))
  await page.clock.install()
  writeFileSync(endNow, '')
  check('ended before it opened, the message shows as not delivered', await shownAsLost('lost with the first start'))
  check('so does the picture', await shownAsLost('1 attached'))
  await card('1 attached').getByRole('button', { name: 'Put back in the box' }).click()
  check('which goes back into the box', await until(async () => (await pictures.count()) === 1 && (await card('1 attached').count()) === 0))
  await pictures.getByRole('button').last().click()
  await until(async () => (await pictures.count()) === 0)

  rmSync(endNow)
  await restart()
  check('started again, Codex is asked to open it again', await until(() => received('thread/resume').length === 2, 30000))
  await send('sent during the second start')
  await pause(700)
  check('a message sent then waits too', received('turn/start').length === 0, JSON.stringify(received('turn/start')))
  writeFileSync(openNow, '')
  check('opened, Codex is given it', await until(() => received('turn/start').length > 0))
  check('and its reply shows', await until(async () => (await page.locator('.chat-list').innerText()).includes('Done: sent during the second start')))
  await pause(1000)
  const turns = received('turn/start')
  check('once, after the conversation opened, and nothing from before', turns.length === 1 && turns[0].text === 'sent during the second start' && !turns[0].early, JSON.stringify(turns))
} finally {
  await closeApp(codex.app)
}

// --- Claude Code -------------------------------------------------------------------------------

const claude = await open('claude', ({ userData, log, endNow, env }) => {
  const folder = join(env.CLAUDE_CONFIG_DIR, 'projects', 'work')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${conversation}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: 'Earlier question' } }) + '\n')
  const fake = join(userData, 'fake-claude.mjs')
  writeFileSync(
    fake,
    `import { appendFileSync, existsSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const log = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n')
log({ method: 'started' })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'user') log({ method: 'user', text: JSON.stringify(m.message.content) })
  }
})
setInterval(() => {
  if (existsSync(${JSON.stringify(endNow)})) process.exit(1)
}, 50)
`,
  )
  writeFileSync(
    join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
    process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
    { mode: 0o755 },
  )
  return 'claude'
})
try {
  const { log, endNow, send, shownAsLost, restart, page } = claude
  const received = (method) => linesOf(log).filter((l) => l.method === method)

  check('Claude Code is started', await until(() => received('started').length === 1, 30000))
  await page.clock.install()
  await send('given to a start that ends')
  check('a message sent while it starts reaches its process', await until(() => received('user').length === 1))
  writeFileSync(endNow, '')
  check('ended without taking it, the message shows as not delivered', await shownAsLost('given to a start that ends'))

  rmSync(endNow)
  await restart()
  check('it is started again', await until(() => received('started').length === 2, 30000))
  await pause(3000)
  check('and is not given the message again by itself', received('user').length === 1, JSON.stringify(received('user')))
} finally {
  await closeApp(claude.app)
}
process.exit(failed ? 1 : 0)
