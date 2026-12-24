// End-to-end check of what is asked of the app while a session host left running has not answered yet
// (a computer with much to do): the app leaving it for its next version leaves its sessions running, a
// session archived meanwhile ends once the host is there, and quitting stops it with all it runs.
//
//   pnpm build && pnpm e2e host-found-late
//
// The host is this version's own behind a stand-in that holds it up as long as a file is there. No real
// agent is started: the Claude Code command is a stand-in. Runs hidden like layout.e2e.mjs.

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
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [])

const data = tempFolder()
for (const dir of ['work', 'claude-home', 'codex-home']) mkdirSync(join(data, dir))
const hold = join(data, 'hold')
const held = join(data, 'held')
const hostScript = join(data, 'held-host.cjs')
writeFileSync(hostScript, `const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(join(data, 'hosts.log'))}, process.pid + '\\n')
setInterval(() => {
  if (!fs.existsSync(${JSON.stringify(hold)})) return
  fs.writeFileSync(${JSON.stringify(held)}, '')
  while (fs.existsSync(${JSON.stringify(hold)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
}, 50)
require(${JSON.stringify(join(appDir, 'out', 'main', 'host.js'))})
`)
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)'); process.exit(0) }
appendFileSync(${JSON.stringify(data)} + '/' + process.env.OYAKATA_SESSION_ID + '.starts', process.pid + '\\n')
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {}, 1000)
process.stdin.resume()
`)
const ids = ['s_kept', 's_shown', 's_behind']
const titles = { s_kept: 'Kept', s_shown: 'Shown', s_behind: 'Behind' }
const panes = (shown) => ({ kind: 'split', id: 'sp', direction: 'row', sizes: shown.map(() => 1 / shown.length), children: shown.map((id, i) => ({ kind: 'pane', id: `p_${i}`, sessionId: id })) })
const stateFile = join(data, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  trustedFolders: [join(data, 'work')],
  sessions: ids.map((id, i) => ({ id, vendor: 'claude', cwd: join(data, 'work'), title: titles[id], createdAt: i + 1, view: 'terminal' })),
  workbenches: [{ id: 'wb', name: 'Main', layout: panes(ids) }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))
const starts = (id) => lines(join(data, `${id}.starts`)).map(Number)
const running = (id) => starts(id).some(alive)
const hosts = () => lines(join(data, 'hosts.log')).map(Number)

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (keep) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: keep ? '1' : '0', OYAKATA_HOST_SCRIPT: hostScript, OYAKATA_HOST_AS_INSTALLED: '1', OYAKATA_TEST_HOST_WAITS_MS: '1500' },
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
  const gone = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  if (!gone) proc.kill()
  return gone
}
const holdUp = async () => {
  rmSync(held, { force: true })
  writeFileSync(hold, '')
  if (!(await until(() => existsSync(held)))) throw new Error('The host was not held up')
}
const letGo = () => rmSync(hold, { force: true })
const waits = (page) => until(() => page.evaluate(() => window.oyakata.hostSlow()))

try {
  const first = await launch(true)
  check('three agents run', await until(() => ids.every(running)), ids.map((id) => starts(id).join()).join(' | '))
  await until(() => hosts().length === 1)
  check('the app goes, and they run on', (await quit(first)) && ids.every(running))
  // One of them is in no pane, as one behind another tab or on another workbench.
  const state = JSON.parse(readFileSync(stateFile, 'utf8'))
  state.workbenches[0].layout = panes(['s_kept', 's_shown'])
  writeFileSync(stateFile, JSON.stringify(state))

  // --- It goes again before the host has answered, as to install an update.
  await holdUp()
  const second = await launch(true)
  check('the app waits for a host that does not answer', await waits(second.page))
  check('it can go meanwhile', await quit(second))
  letGo()
  await sleep(3000)
  check('the sessions run on without it', ids.every(running) && alive(hosts()[0]), ids.map((id) => `${id} ${running(id)}`).join())

  // --- Sessions archived before the host has answered.
  await holdUp()
  const third = await launch(true)
  await waits(third.page)
  for (const id of ['s_shown', 's_behind']) {
    await third.page.locator('.sidebar .session', { hasText: titles[id] }).click({ button: 'right' })
    await third.page.locator('.session-menu .mi-label').filter({ hasText: /^Archive$/ }).click()
  }
  await until(() => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.filter((s) => s.archived).length === 2)
  letGo()
  check('a session shown and archived meanwhile ends once the host is there', await until(() => !running('s_shown'), 10_000))
  check('and so does one that was not shown', await until(() => !running('s_behind'), 10_000))
  check('the other is taken up as it runs', await until(async () => (await third.page.locator('.pane .xterm-rows').first().innerText()).includes('stand-in agent ready')) && running('s_kept'))
  check('none was started again, on the same host', ids.every((id) => starts(id).length === 1) && hosts().length === 1, `${ids.map((id) => starts(id).length)} hosts ${hosts().length}`)
  await quit(third)

  // --- Quitting, which stops the sessions, before the host has answered.
  await holdUp()
  const fourth = await launch(false)
  await waits(fourth.page)
  check('quitting is not held up by a host that does not answer', await quit(fourth))
  check('and stops it, with what it runs', await until(() => !alive(hosts()[0]) && !running('s_kept'), 5000), `host ${alive(hosts()[0])} session ${running('s_kept')}`)
} finally {
  letGo()
  await sleep(500)
  for (const pid of [...hosts(), ...ids.flatMap(starts)].filter(alive)) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(pid, 'SIGKILL')
  }
}

console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
