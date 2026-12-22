// End-to-end check of messages a chat shows as sent but not yet in the conversation, across a restart: what the agent
// had read before the app closed is in the conversation and shows nothing more; what it had not read is shown as not
// delivered, to put back in the box, instead of vanishing. Hidden like layout.e2e.mjs.
//
// No real agent is started: the Claude Code stand-in logs what it is given, and writes only the first of two messages
// into the conversation, as an agent does that has read one and not the other.
//
//   pnpm build && node e2e/chat-sent-restart.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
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

const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const log = join(userData, 'received.log')
const env = { CLAUDE_CONFIG_DIR: join(userData, 'claude-config') }
const folder = join(env.CLAUDE_CONFIG_DIR, 'projects', 'work')
mkdirSync(folder, { recursive: true })
const record = join(folder, `${conversation}.jsonl`)
// An earlier message of the very words sent later and left unread, at the start of a long conversation: it must not be taken for it.
const user = (uuid, content) => JSON.stringify({ type: 'user', uuid, message: { role: 'user', content } }) + '\n'
writeFileSync(record, user('u00', 'not read before the restart') + Array.from({ length: 250 }, (_, i) => user(`f${i}`, `Filler ${i}`)).join(''))
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
let rest = ''
let n = 0
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type !== 'user') continue
    n++
    const text = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content)
    appendFileSync(${JSON.stringify(log)}, JSON.stringify({ n, text }) + '\\n')
    // Only the first is read: it is in the conversation, the second is not.
    if (n === 1) appendFileSync(${JSON.stringify(record)}, JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: m.message.content } }) + '\\n')
  }
})
setInterval(() => {}, 1000)
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
  { mode: 0o755 },
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: 'claude' } },
  }),
)
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const start = async () => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: { ...process.env, ...env, [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  await page.clock.install()
  return { app, page }
}
const received = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

let { app, page } = await start()
try {
  const box = page.locator('.composer textarea')
  await box.fill('read before the restart')
  await box.press('Enter')
  check('the first message reaches the agent', await until(() => received().length === 1))
  await box.fill('not read before the restart')
  await box.press('Enter')
  check('the second does too, and waits above the box', (await until(() => received().length === 2)) && (await page.locator('.chat-sent-card', { hasText: 'not read before the restart' }).count()) === 1)
} finally {
  await closeApp(app)
}

// The same data folder, as after a restart: the agent's process and what it had not read are gone.
;({ app, page } = await start())
try {
  // The window's clock is moved on until the settle time has passed (SENT_SETTLE_MS in chat.tsx).
  const lost = page.locator('.chat-sent-card', { hasText: 'not read before the restart' })
  const shown = await until(async () => {
    await page.clock.fastForward(2_000)
    return (await lost.count()) === 1 && (await lost.innerText()).includes('Not delivered?')
  }, 30000)
  check('after a restart, what the agent had not read shows as not delivered', shown)
  check('with its way back into the box', (await lost.getByRole('button', { name: 'Put back in the box' }).count()) === 1)
  check('what it had read shows nothing more', (await page.locator('.chat-sent-card', { hasText: 'read before the restart' }).filter({ hasNotText: 'not read' }).count()) === 0)
} finally {
  await closeApp(app)
}

// Left as it was, it is shown again at the next restart too (the conversation is not read yet when it is kept again).
;({ app, page } = await start())
try {
  const lost = page.locator('.chat-sent-card', { hasText: 'not read before the restart' })
  check('left alone, it shows as not delivered after another restart', await until(async () => {
    await page.clock.fastForward(2_000)
    return (await lost.count()) === 1 && (await lost.innerText()).includes('Not delivered?')
  }, 30000))
  await lost.getByRole('button', { name: 'Put back in the box' }).click()
  check('put back, it is in the box and the card is gone', (await page.locator('.composer textarea').inputValue()).includes('not read before the restart') && (await lost.count()) === 0)
} finally {
  await closeApp(app)
}

// Put back once, it is not shown again at the next restart.
;({ app, page } = await start())
try {
  await pause(1500)
  await page.clock.fastForward(40_000)
  await pause(500)
  check('and not again after another restart', (await page.locator('.chat-sent-card').count()) === 0)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
