// End-to-end check of the app leaving the session host while its sessions print all the time: the host is
// told to stay in the middle of passing their output on, and they run on. A matter of timing, so the app
// comes and goes several times.
//
//   pnpm build && pnpm e2e host-left-at-work
//
// No real agent is started: the Claude Code command is a stand-in. Runs hidden like layout.e2e.mjs.

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)'); process.exit(0) }
appendFileSync(${JSON.stringify(data)} + '/' + process.env.OYAKATA_SESSION_ID + '.starts', process.pid + '\\n')
process.stdout.write('stand-in agent ready\\r\\n')
let n = 0
setInterval(() => process.stdout.write(('line ' + ++n + ' ').padEnd(400, '.') + '\\r\\n'), 1)
process.stdin.resume()
`)
const ids = ['s_1', 's_2', 's_3']
const panes = (shown) => ({ kind: 'split', id: 'sp', direction: 'row', sizes: shown.map(() => 1 / shown.length), children: shown.map((id, i) => ({ kind: 'pane', id: `p_${i}`, sessionId: id })) })
const stateFile = join(data, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  trustedFolders: [join(data, 'work')],
  sessions: ids.map((id, i) => ({ id, vendor: 'claude', cwd: join(data, 'work'), title: id, createdAt: i + 1, view: 'terminal' })),
  workbenches: [{ id: 'wb', name: 'Main', layout: panes(ids) }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))
const starts = (id) => lines(join(data, `${id}.starts`)).map(Number)
const running = (id) => starts(id).some(alive)
const hostPid = () => {
  try {
    return JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (keep) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: keep ? '1' : '0' },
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
const printed = (page) => page.evaluate(() => [...document.querySelectorAll('.pane .xterm-rows')].filter((x) => /line \d+/.test(x.textContent)).length)
const TIMES = 8

let host = 0
try {
  let ranOn = 0
  for (let n = 1; n <= TIMES; n++) {
    const app = await launch(n < TIMES)
    const all = await until(async () => (await printed(app.page)) === ids.length)
    if (n === 1) {
      host = hostPid()
      check('three agents print all the time', all && host > 0)
    } else if (all && hostPid() === host && ids.every((id) => starts(id).length === 1)) ranOn++
    // Each time at another moment of what they print.
    await sleep(200 + n * 37)
    if (!(await quit(app))) check('the app goes', false, `time ${n}`)
    await sleep(500)
  }
  check(`they run on each of the ${TIMES - 1} times the app goes and comes back`, ranOn === TIMES - 1, `${ranOn} times; starts ${ids.map((id) => starts(id).length)}`)
  check('and stop as it quits for good', await until(() => !ids.some(running) && !alive(host), 5000))
} finally {
  for (const pid of [host, hostPid(), ...ids.flatMap(starts)].filter((pid) => pid && alive(pid))) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(pid, 'SIGKILL')
  }
}

console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
