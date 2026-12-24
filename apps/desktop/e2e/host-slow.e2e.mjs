// End-to-end check of a session host slow to start (a computer that has just been turned on, say):
// the app waits for it as long as its process runs, and says so in the chats and terminals that wait.
// Once it has started the words go, and a message written meanwhile is given once. One that does not
// start at all: the chat says what helps, and quitting still asks about a terminal's working agent.
// Quitting meanwhile leaves no host behind. Drives a build of the app with Playwright, hidden like
// layout.e2e.mjs; the host is a stand-in that waits for a file before it becomes the real one, and
// the app's waits are shortened (OYAKATA_TEST_HOST_WAITS_MS).
//
//   pnpm build && pnpm e2e host-slow

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, giveCue, rootArgs, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { questionsOf } from './dialogs.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const WAITS = 'Oyakata is taking longer than usual to get ready'
const NEVER = 'Oyakata could not finish getting ready, so chats cannot start. Quit Oyakata completely and open it again.'

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [])
const command = (file) => (process.platform === 'win32' ? `node "${file}"` : `node '${file}'`)

async function open(waits) {
  const data = tempFolder()
  const work = join(data, 'work')
  const cues = join(data, 'cues')
  for (const dir of [work, cues, join(data, 'claude-home'), join(data, 'codex-home')]) mkdirSync(dir)
  const go = join(data, 'go')
  const hostPids = join(data, 'hosts.log')
  const host = join(data, 'late-host.cjs')
  writeFileSync(host, `const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(hostPids)}, process.pid + '\\n')
const wait = setInterval(() => {
  if (!fs.existsSync(${JSON.stringify(go)})) return
  clearInterval(wait)
  require(${JSON.stringify(join(appDir, 'out', 'main', 'host.js'))})
}, 50)
`)
  // Stand-ins: Codex's app-server, which notes each turn it is asked for, and a Claude Code that
  // posts the app's hook for a turn when a file named after its session appears.
  const codex = join(data, 'fake-codex.mjs')
  const turns = join(data, 'turns.log')
  writeFileSync(codex, `import { appendFileSync } from 'node:fs'
if (process.argv.slice(2).join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (process.argv.includes('--version')) { console.log('codex-cli 0.172.0'); process.exit(0) }
if (!process.argv.includes('app-server')) process.exit(0)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i = rest.indexOf('\\n'); i >= 0; i = rest.indexOf('\\n')) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    const thread = '0a0b0c0d-1111-7222-8333-' + String(process.pid).padStart(12, '0')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'thread/start') out({ id: m.id, result: { thread: { id: thread, cwd: m.params.cwd }, model: 'stand-in' } })
    else if (m.method === 'turn/start') {
      appendFileSync(${JSON.stringify(turns)}, JSON.stringify(m.params.input) + '\\n')
      const id = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id } } })
      out({ method: 'turn/started', params: { threadId: thread, turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/completed', params: { threadId: thread, turn: { id, status: 'completed', error: null } } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
  const claude = join(data, 'fake-claude.mjs')
  writeFileSync(claude, `import { existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)'); process.exit(0) }
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const cue = ${JSON.stringify(cues)} + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {
  if (!existsSync(cue)) return
  rmSync(cue)
  const url = settings.hooks?.UserPromptSubmit?.[0]?.hooks?.[0]?.url
  if (url) void fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'stand-in' }) }).catch(() => {})
}, 100)
process.stdin.resume()
`)
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    trustedFolders: [work],
    sessions: [
      { id: 's_chat', vendor: 'codex', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true },
      { id: 's_agent', vendor: 'claude', cwd: work, title: 'Agent', createdAt: 2, view: 'terminal' },
    ],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p0', sessionId: 's_chat' }, { kind: 'pane', id: 'p1', sessionId: 's_agent' }] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { codex: command(codex), claude: command(claude) } },
  }))
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_HOST_SCRIPT: host, OYAKATA_TEST_HOST_WAITS_MS: waits, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home') },
  })
  const page = await app.firstWindow()
  return {
    app, page, go, turns, cues,
    hosts: () => lines(hostPids).map(Number),
    note: () => page.locator('.composer-note', { hasText: WAITS }),
    terminal: async () => (await page.locator('.xterm-rows').allInnerTexts()).join('\n'),
  }
}

// --- It starts later than the app used to wait for it.
{
  const { app, page, go, turns, hosts, note, terminal } = await open('1500,60000,5000')
  try {
    check('a chat says that Oyakata takes longer to get ready', await until(async () => (await note().count()) === 1))
    check('and does not ask to write below meanwhile', (await page.getByText('No messages yet').count()) === 0)
    check('and so does a terminal, in its own line', await until(async () => (await terminal()).replace(/\s+/g, ' ').includes(WAITS)), await terminal())
    await captureWindow(app, join(shotsDir, 'host-slow-1-waits.png'))
    // A message written in a new chat meanwhile, for longer than a first message waits for its agent.
    await page.clock.install()
    await page.getByRole('button', { name: 'New session', exact: true }).click()
    const draft = page.locator('.new-page')
    await draft.waitFor()
    await draft.locator('.agent[data-vendor="codex"]').click()
    await draft.locator('[aria-label="Folder"] .pick-item').first().click()
    await draft.locator('textarea').fill('Written while it waits')
    const start = draft.getByRole('button', { name: /Start chat/ })
    await until(() => start.isEnabled())
    await start.click()
    check('a new chat says so too, with its first message waiting', await until(async () => (await draft.count()) === 0 && (await note().count()) > 0 && (await page.getByText('Written while it waits').count()) > 0))
    await page.clock.runFor(100_000)
    check('which is not given up while the host starts', (await page.getByText('could not be sent').count()) === 0 && lines(turns).length === 0)
    check('the host is not started over', hosts().length === 1, hosts().join())
    writeFileSync(go, '')
    check('once it has started, the words go', await until(async () => {
      await page.clock.runFor(500)
      return (await note().count()) === 0 && !(await terminal()).includes('Oyakata is taking')
    }), await terminal())
    check('and the message is given', await until(async () => {
      await page.clock.runFor(500)
      return lines(turns).length > 0
    }))
    await page.clock.runFor(5_000)
    await pause(1_000)
    check('once', lines(turns).length === 1 && lines(turns)[0].includes('Written while it waits'), lines(turns).join(' | '))
    check('on the one host started', hosts().length === 1 && alive(hosts()[0]), hosts().join())
  } finally {
    await closeApp(app)
  }
}

// --- It does not start: its process runs, and never says that it listens.
{
  const { app, page, hosts, note, cues, terminal } = await open('1000,3000,1500')
  try {
    const stopped = page.locator('.composer-stopped')
    check('the chat says what helps when the host did not start', await until(async () => (await stopped.innerText()).includes(NEVER), 30_000), await stopped.innerText().catch(() => ''))
    const said = await stopped.innerText().catch(() => '')
    check('and nothing else: no Restart, nor the app’s own word for it', !said.includes('Restart') && !said.includes('host'), said)
    check('and no longer that it waits', (await note().count()) === 0)
    check('nor to write below', (await page.getByText('No messages yet').count()) === 0)
    check('both that were started have ended', hosts().length === 2 && await until(() => hosts().every((pid) => !alive(pid))), hosts().join())
    await captureWindow(app, join(shotsDir, 'host-slow-2-never.png'))
    // The terminal runs in the app: its working agent is asked about before it is stopped.
    const questions = questionsOf(page)
    check('the terminal runs all the same', await until(async () => (await terminal()).includes('stand-in agent ready')), await terminal())
    await questions.sayNoTo('Quit anyway')
    giveCue(join(cues, 's_agent'), 'work')
    check('its agent works', await until(async () => (await page.locator('.sidebar').innerText()).includes('Working')))
    await page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    check('quitting completely still asks about it', await until(async () => (await questions.asked()).some((m) => m.startsWith('1 session is working') && m.includes('Quit anyway?'))), (await questions.asked()).join(' | '))
    await questions.sayNoTo(null)
  } finally {
    await closeApp(app)
  }
}

// --- The app goes while the host still starts.
{
  const { app, hosts, note } = await open('1000,60000,5000')
  let pids = []
  try {
    check('it waits', await until(async () => (await note().count()) === 1 && hosts().length === 1))
    pids = hosts()
  } finally {
    const from = Date.now()
    await closeApp(app)
    check('quitting does not wait for it', Date.now() - from < 15_000, `${Date.now() - from} ms`)
  }
  check('and leaves no host behind', pids.length === 1 && await until(() => !alive(pids[0]), 5_000) && hosts().length === 1, hosts().join())
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
