// A session the session host ran on with while the app was closed, whose agent ends before any
// window has shown it since: started again, it works as any other. Its terminal is drawn, and its
// chat gets its answers. Drives a build of the app with Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/host-behind-restart.e2e.mjs
//
// No real agent is started: the stand-in counts its runs, ends when told to, and as a chat answers
// each message with an echo.
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('host-behind-restart-')
// Room on the computer, so the turns to start are given as soon as they may be.
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  String.raw`import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args.includes('--version') ? '2.1.334 (Claude Code)' : '{"loggedIn":true}')
  process.exit(0)
}
const runs = join(process.cwd(), 'runs.txt')
appendFileSync(runs, process.pid + '\n')
const run = readFileSync(runs, 'utf8').trim().split('\n').length
setInterval(() => existsSync(join(process.cwd(), 'end' + run)) && process.exit(0), 100)
if (args.includes('-p')) {
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type !== 'user') continue
      const text = m.message.content.map((c) => c.text ?? '').join('')
      out({ type: 'system', subtype: 'init', session_id: 'conv-1', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
      out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_1' } } })
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'echo ' + run + ': ' + text } } })
    }
  })
} else process.stdout.write('RUN ' + run + ' HERE\r\n')
`,
)
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path, { recursive: true })
  return path
}
const folders = { terminal: folder('terminal'), chat: folder('chat') }
const pane = (id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id })
const chosen = { launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' }
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    activeWorkbenchId: 'wb_empty',
    workbenches: [
      { id: 'wb_empty', name: 'Empty', layout: pane(null) },
      { id: 'wb_terminal', name: 'Terminal bench', layout: pane('s_terminal') },
      { id: 'wb_chat', name: 'Chat bench', layout: pane('s_chat') },
    ],
    sessions: [
      { id: 's_terminal', vendor: 'claude', cwd: folders.terminal, title: 'In a terminal', createdAt: 1, view: 'terminal', ...chosen },
      { id: 's_chat', vendor: 'claude', cwd: folders.chat, title: 'As a chat', createdAt: 2, view: 'chat', chatOnly: true, ...chosen },
    ],
    settings: { commands: { claude: `node '${standIn}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true
  return false
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const runs = (kind) => (existsSync(join(folders[kind], 'runs.txt')) ? readFileSync(join(folders[kind], 'runs.txt'), 'utf8').trim().split('\n').map(Number) : [])

// An app that leaves its host running is started here and driven over its debugging port (the
// driver that starts an app ends what the app started with it, the host among them).
let nextPort = 9800 + Math.floor(Math.random() * 150)
const launch = async (keep) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: keep ? '1' : '0', OYAKATA_TEST_SYSTEM_ROOM: roomFile },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => !!(page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null), 20_000)
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  await page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  // The debugger socket can linger after Electron has exited. Reopen only after the process ends.
  void browser.close().catch(() => {})
  if (!(await until(() => !alive(proc.pid), 20_000))) {
    proc.kill()
    throw new Error('The app did not quit')
  }
  await sleep(500)
}

const first = await launch(true)
check('both sessions start behind', await until(() => runs('terminal').length === 1 && runs('chat').length === 1, 40_000), JSON.stringify([runs('terminal'), runs('chat')]))
await quit(first)
check('and run on while the app is closed', alive(runs('terminal')[0]) && alive(runs('chat')[0]))

const second = await launch(false)
try {
  const { page } = second
  const status = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title')
  // Found by the app, and not shown yet, their agents end.
  check('the app finds both running', await until(async () => await page.evaluate(async () => (await window.oyakata.adoptable('s_terminal')) && (await window.oyakata.adoptable('s_chat')))))
  for (const kind of ['terminal', 'chat']) writeFileSync(join(folders[kind], 'end1'), '')
  check('both end before they are shown', await until(() => !alive(runs('terminal')[0]) && !alive(runs('chat')[0])))
  await sleep(500)

  const again = async (bench, kind) => {
    await page.locator('.sidebar').getByText(bench, { exact: true }).first().click()
    // Started as it is shown, or by its Restart.
    if (!(await until(() => runs(kind).length === 2, 3_000))) await page.locator('.pane').getByRole('button', { name: 'Restart', exact: true }).first().click({ timeout: 5_000 }).catch(() => {})
    return until(() => runs(kind).length === 2)
  }
  check('the one in a terminal starts again', await again('Terminal bench', 'terminal'), String(await status('In a terminal')))
  const screen = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  check('and its terminal is drawn', await until(async () => (await screen()).includes('RUN 2 HERE')), JSON.stringify((await screen()).trim()))

  check('the chat starts again', await again('Chat bench', 'chat'), String(await status('As a chat')))
  await page.locator('.composer textarea').fill('hello')
  await page.locator('.composer').getByRole('button', { name: 'Send', exact: true }).click()
  const chat = () => page.locator('.chat-list').innerText().catch(() => '')
  check('and its answers arrive', await until(async () => (await chat()).includes('echo 2: hello')), JSON.stringify((await chat()).slice(-300)))
} finally {
  await quit(second)
}
process.exit(failed ? 1 : 0)
