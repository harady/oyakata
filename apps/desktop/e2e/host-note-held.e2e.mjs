// End-to-end check of the app started while another program holds the note of the session host left
// running (session-host.json), as a virus scanner or a backup may: nothing is started till the note
// can be read, and then the session goes on as the one it was. Only Windows refuses the reading of a
// file held so: elsewhere there is nothing to check. A note that cannot be read at all is not waited for:
// each session says why it does not start. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e host-note-held
//
// No real agent is started: the Claude Code command is a stand-in.

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('skipped: it needs Windows')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const note = join(data, 'session-host.json')
const shots = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
/** Longer than any other file is waited for. */
const HELD_MS = 10_000

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  ${detail}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true
  return false
}
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}
const hostPid = () => Number(/"pid":(\d+)/.exec(read(note))?.[1] ?? 0)
const starts = () => read(data, 'starts').split('\n').filter(Boolean).map(Number)

for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync } from 'node:fs'
if (process.argv[2] === 'auth') console.log('{"loggedIn":true}')
else if (process.argv.includes('--version')) console.log('2.1.333 (Claude Code)')
else {
  appendFileSync(${JSON.stringify(join(data, 'starts'))}, process.pid + '\\n')
  process.stdout.write('stand-in agent ready\\r\\n')
  process.stdin.resume()
}
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_agent', vendor: 'claude', title: 'Agent', cwd: join(data, 'work'), createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_agent' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Started here and driven over its debugging port, as in host-runs-on.e2e.mjs: the host must outlive the app.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (extra = {}) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1', ...extra },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)))
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  check('the app closes by itself', exited)
}
const endPid = (pid) => pid && alive(pid) && spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })

let host = 0
let held = null
let app = null
try {
  app = await launch()
  await until(() => starts().length > 0)
  host = hostPid()
  check('a session runs in the host', host > 0 && starts().length === 1, `host ${host}, starts ${starts()}`)
  await quit(app)
  app = null
  check('both run on without the app', alive(host) && alive(starts()[0]))

  held = spawn('powershell.exe', ['-NoProfile', '-Command', `$s=[IO.File]::Open('${note}','Open','ReadWrite','None');$s.Lock(0,$s.Length);[Console]::Out.WriteLine('held');Start-Sleep -Milliseconds ${HELD_MS};$s.Close()`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const out of [held.stdout, held.stderr]) out.on('data', (d) => (said += d))
  let free = false
  held.once('exit', () => (free = true))
  await until(() => free || said.includes('held'))
  await sleep(300)
  check('no one can read the note', !read(note), said)
  app = await launch()
  check('the window is there while the note is held', await until(async () => (await app.page.locator('.sidebar .session', { hasText: 'Agent' }).count()) === 1) && !free)
  await until(() => free)
  check('the session is taken up once it is free', await until(async () => (await app.page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')).includes('stand-in agent ready')))
  // Time for a second start, were there one.
  await sleep(3000)
  check('its agent was started once', starts().length === 1 && alive(starts()[0]), `starts ${starts()}`)
  check('and the host is the one it was', hostPid() === host && alive(host), `${hostPid()}, was ${host}`)
  check('the log says what it waited for', read(data, 'logs', 'main.log').includes('session-host.json is held by another program'), read(data, 'logs', 'main.log'))
  await quit(app)
  app = null

  // A folder in its place, which no one can read as a file: rights taken away would not do, as an
  // administrator's programs, such as those of a test machine, may read all the same.
  const runs = alive(host)
  renameSync(note, `${note}.aside`)
  mkdirSync(note)
  check('the host runs on, and its note cannot be read', runs && !read(note))
  for (const language of ['en', 'ja']) {
    app = await launch({ OYAKATA_LANGUAGE: language })
    const shown = () => app.page.evaluate(() => document.querySelector('.pane')?.textContent ?? '')
    check(`the session says why it does not start (${language})`, await until(async () => (await shown()).includes('session-host.json')), (await shown()).slice(0, 300))
    await app.page.screenshot({ path: join(shots, `host-note-refused-${language}.png`), timeout: 10_000 }).catch((err) => console.log(`no picture: ${err.message}`))
    if (language === 'en') check('and nothing else to try', !(await shown()).includes('To try again'))
    check(`and no agent is started (${language})`, starts().length === 1, `starts ${starts()}`)
    await quit(app)
    app = null
  }
  rmdirSync(note)
  renameSync(`${note}.aside`, note)
  check('the host is left as it was', hostPid() === host && alive(host), `${hostPid()}, was ${host}`)
} finally {
  held?.kill()
  endPid(app?.proc.pid)
  for (const pid of [host, hostPid(), ...starts()]) endPid(pid)
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
