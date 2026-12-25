// End-to-end check of the app started while its list of sessions (state.json) cannot be read, and the copy
// before it stands in: a session made since that copy, which a session host left running runs, is not
// ended as one the app no longer has. Read again at the next start, it is taken up as it runs.
//
//   pnpm build && pnpm e2e list-not-read
//
// No real agent is started: the Claude Code command is a stand-in. Runs hidden like layout.e2e.mjs.

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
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
setInterval(() => {}, 1000)
process.stdin.resume()
`)
const ids = ['s_kept', 's_new']
const titles = { s_kept: 'Kept', s_new: 'New' }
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
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('.pane .xterm-rows')].map((x) => x.textContent).join())

let host = 0
try {
  const first = await launch(true)
  check('two agents run', await until(() => ids.every(running)))
  check('the app goes, and they run on', (await quit(first)) && ids.every(running))
  host = hostPid()

  // The copy is the list as it was before the last change to it, which added a session.
  const state = JSON.parse(readFileSync(stateFile, 'utf8'))
  const before = structuredClone(state)
  before.sessions = before.sessions.filter((s) => s.id !== 's_new')
  before.workbenches[0].layout = { kind: 'pane', id: 'p_0', sessionId: 's_kept' }
  writeFileSync(`${stateFile}.bak`, JSON.stringify(before))
  // A folder in its place, which no one can read as a file: rights taken away would not do, as an
  // administrator's programs, such as those of a test machine, may read all the same.
  renameSync(stateFile, `${stateFile}.aside`)
  mkdirSync(stateFile)
  const second = await launch(true)
  check('the copy stands in for a list that cannot be read', await until(async () => (await shown(second.page)).includes('stand-in agent ready')) && (await second.page.locator('.sidebar .session').count()) === 1)
  await sleep(3000)
  check('a session the copy does not name runs on', running('s_new'))
  check('as the one it names does', running('s_kept'))
  await quit(second)

  rmdirSync(stateFile)
  renameSync(`${stateFile}.aside`, stateFile)
  const third = await launch(false)
  check('read again, both are taken up', await until(async () => (await shown(third.page)).split('stand-in agent ready').length === 3))
  check('as they ran, on the same host', ids.every((id) => starts(id).length === 1 && running(id)) && hostPid() === host, ids.map((id) => starts(id).length).join())
  await quit(third)
} finally {
  for (const pid of [host, hostPid(), ...ids.flatMap(starts)].filter((pid) => pid && alive(pid))) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(pid, 'SIGKILL')
  }
}

console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
