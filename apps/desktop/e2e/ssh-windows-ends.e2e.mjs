// End-to-end check that an agent on a Windows machine reached over SSH ends when its session is
// stopped or removed, with what it started, that it can be started again, and that another session
// of the same machine runs on. For an administrator and for an ordinary user: Windows refuses the
// second its `taskkill` over SSH. Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as in ssh-windows-chat.e2e.mjs (and
// after far-windows.e2e.mjs, which leaves Node there), so what runs there is seen from here. No
// real agent is started: `claude.cmd` there starts a small stand-in, which starts a program of its
// own and waits. Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-ends.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const host = process.platform === 'win32' ? process.argv[2] || null : null
if (!host) {
  console.log('skipped: no host of ~/.ssh/config named')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const home = there('$env:USERPROFILE')
const root = join(home, `oyakata ends ${Date.now().toString(36)}`)
const bin = join(root, 'bin')
const folderOf = (id) => join(root, id)
for (const folder of [bin, folderOf('s_ends'), folderOf('s_stays')]) mkdirSync(folder, { recursive: true })
const hostFolder = join(home, '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nSET "_prog=%dp0%\\node.exe"\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n')
// What it starts stays out of the job Node keeps its own in, as a program of a shell does: ended
// only when it is looked for.
writeFileSync(join(bin, 'cli.js'), `const { appendFileSync } = require('node:fs')
const { spawn } = require('node:child_process')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (!args.includes('-p')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true, detached: true })
appendFileSync('runs.log', process.pid + ' ' + kid.pid + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: args[args.findIndex((a) => a === '--session-id' || a === '--resume') + 1], ...o }) + '\\n')
let rest = ''
// Its input ending does not end it: a turn under way goes on, too.
setInterval(() => {}, 1000)
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    else if (m.type === 'user') {
      appendFileSync('told.log', process.pid + ' ' + JSON.stringify(m.message.content) + '\\n')
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Still here: ' + process.pid }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  }
})
`)

const slashed = (path) => path.replace(/\\/g, '/')
const place = (id) => `ssh://${host}/${slashed(folderOf(id))}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_ends', vendor: 'claude', cwd: place('s_ends'), title: 'Ends', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 's_stays', vendor: 'claude', cwd: place('s_stays'), title: 'Stays', createdAt: 2, view: 'chat', chatOnly: true },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp_1', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_ends' }, { kind: 'pane', id: 'p_2', sessionId: 's_stays' }] } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place('s_ends'), place('s_stays')] },
}))
const psText = (text) => `'${text.replace(/'/g, "''")}'`
const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
/** Each start in that session's folder: the agent's number and that of the program it started. */
const runs = (id) => {
  try {
    return readFileSync(join(folderOf(id), 'runs.log'), 'utf8').trim().split('\n').map((line) => line.split(' ').map(Number))
  } catch {
    return []
  }
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}
const allRun = (pids) => pids.length === 2 && pids.every(alive)
const said = (pids) => pids.map((pid) => `${pid} ${alive(pid) ? 'runs' : 'ended'}`).join(', ')

let app
try {
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)
  app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  const page = await app.firstWindow({ timeout: 30_000 })
  const shown = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 900)
  check('both start there, each with a program of its own', await until(() => allRun(runs('s_ends')[0] ?? []) && allRun(runs('s_stays')[0] ?? []), 240_000), await shown())
  const stays = runs('s_stays')[0] ?? []
  const first = runs('s_ends')[0] ?? []

  // By then the host there knows whether Windows refuses it `taskkill`, which takes five seconds to say.
  await page.waitForTimeout(8000)
  const asked = Date.now()
  const stopped = await page.evaluate(() => window.oyakata.stopProcess('s_ends'))
  check(`stopped, it says that it ended (${Date.now() - asked} ms)`, stopped === true)
  check('and it has, with what it started', await until(() => !first.some(alive), 10_000), said(first))
  check('the other session runs on', allRun(stays), said(stays))

  // The page, loaded again, starts what does not run.
  await page.reload()
  check('it starts again', await until(() => runs('s_ends').length === 2 && allRun(runs('s_ends')[1]), 60_000), await shown())
  const second = runs('s_ends')[1] ?? []
  // As a restart does: ended and started at once, not waited for.
  await page.evaluate(() => window.oyakata.kill('s_ends', true))
  await page.reload()
  check('restarted, a new one runs', await until(() => runs('s_ends').length === 3 && allRun(runs('s_ends')[2]), 60_000), await shown())
  check('and the one before ended, with what it started', await until(() => second.length === 2 && !second.some(alive), 20_000), said(second))
  check('the other session was not started again', runs('s_stays').length === 1 && allRun(stays), said(stays))
  const third = runs('s_ends')[2] ?? []

  await page.locator('.sidebar .session[data-session-id="s_ends"]').first().click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Remove…' }).click()
  check('removed, it leaves the list', await until(async () => (await page.locator('.sidebar .session[data-session-id="s_ends"]').count()) === 0), await shown())
  check('and it ended there, with what it started', await until(() => third.length === 2 && !third.some(alive), 20_000), said(third))
  check('the other session still runs', allRun(stays), said(stays))
  const box = page.locator('.composer textarea').first()
  await until(() => box.isEnabled(), 30_000)
  await box.fill('are you there')
  await box.press('Enter')
  // It keeps no record of the conversation, which the page would show: it says itself what reached it.
  const told = () => (existsSync(join(folderOf('s_stays'), 'told.log')) ? readFileSync(join(folderOf('s_stays'), 'told.log'), 'utf8') : '')
  check('and is told what is sent to it', await until(() => told().startsWith(`${stays[0]} `) && told().includes('are you there'), 30_000), `${told()} ${await shown()}`)
} finally {
  if (app) check('the app closes by itself', await closeApp(app).catch(() => false))
  there(`[Environment]::SetEnvironmentVariable('Path', ${pathBefore ? psText(pathBefore) : '$null'}, 'User')`)
  // Those of this check alone, by the numbers they wrote themselves.
  for (const pid of [...runs('s_ends'), ...runs('s_stays')].flat()) if (alive(pid)) try { process.kill(pid) } catch { /* Ended already. */ }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
