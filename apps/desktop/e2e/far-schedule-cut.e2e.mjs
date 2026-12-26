// End-to-end check of a scheduled task on another machine whose connection goes while its agent works:
// when only the connection went, the agent works on there and the task's next run is not started
// beside it, whether Oyakata connects again by itself or leaves that to the person; when the agent
// ended with the machine, the next run starts. An agent spoken to over ACP is not taken up again: the
// one left there is ended before the next run starts. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for "ssh" (as for
// far-schedule.e2e.mjs), so it is checked on Linux only. Node is downloaded from nodejs.org.
// The time is not waited for: the check tells the app to look at its tasks as if it were then.
//
//   pnpm build && pnpm e2e far-schedule-cut

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tomorrowAt } from './scheduledTime.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'linux') {
  console.log('skipped: it needs Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-schedule-cut-'))
const [home, there, bin, down, jumps] = ['home', 'there', 'bin', 'down', 'jumps'].map((name) => join(root, name))
const [api, turns, asked] = ['api', 'turns', 'asked'].map((name) => join(there, name))
for (const folder of [join(home, '.ssh'), bin, join(there, 'bin'), api, turns, asked]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(there, '.bashrc'), 'PATH=$HOME/bin:$PATH\n')
for (const name of ['.bash_profile', '.profile']) writeFileSync(join(there, name), '. ~/.bashrc\n')
// An agent that never ends its turn: it says that it began by its hook, as Claude Code does.
writeFileSync(join(there, 'bin', 'claude.js'), `const { readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0) }
if (args.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
const session_id = args[args.indexOf('--session-id') + 1]
const hook = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks.UserPromptSubmit[0].hooks[0]
const headers = Object.fromEntries(Object.entries(hook.headers ?? {}).map(([k, v]) => [k, v.replace(/\\$\\{?(\\w+)\\}?/g, (_, name) => process.env[name] ?? '')]))
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id }))
require('node:readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line)
  if (m.type === 'control_request') console.log(JSON.stringify({ type: 'control_response', session_id, response: { subtype: 'success', request_id: m.request_id, response: {} } }))
  if (m.type !== 'user') return
  writeFileSync(${JSON.stringify(turns)} + '/' + process.pid, '')
  await fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id, prompt: 'Work' }) })
})
`)
writeFileSync(join(there, 'bin', 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${join(there, 'bin', 'claude.js')}' "$@"\n`, { mode: 0o755 })
// An agent spoken to over ACP that never answers what it is asked.
writeFileSync(join(there, 'bin', 'agy.js'), `if (process.argv[2] !== 'acp') { console.log('1.5.25'); process.exit(0) }
const out = (o) => console.log(JSON.stringify({ jsonrpc: '2.0', ...o }))
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: '0a0b0c0d-2222-7222-8333-' + String(process.pid).padStart(12, '0') } })
  else if (m.method === 'session/prompt') require('node:fs').writeFileSync(${JSON.stringify(asked)} + '/' + process.pid, '')
  else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
})
`)
writeFileSync(join(there, 'bin', 'agy'), `#!/bin/sh\nexec '${process.execPath}' '${join(there, 'bin', 'agy.js')}' "$@"\n`, { mode: 0o755 })
// Its settings, when asked for them; else what it is given is run here, unless the machine is away.
writeFileSync(join(bin, 'ssh'), `#!/bin/sh
if [ "$1" = -G ]; then printf 'user me\\nhostname dev-box\\n'; if [ -e '${jumps}' ]; then echo 'proxyjump gate'; fi; exit 0; fi
if [ -e '${down}' ]; then echo 'ssh: connect to host dev-box port 22: Network is unreachable' >&2; exit 255; fi
for last; do :; done
export HOME='${there}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })
const place = `ssh://dev-box${api}`
const created = tomorrowAt(9, 30)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place] },
}))
writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks: [{ id: 'far', name: 'Work there', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'claude', cwd: place, prompt: 'Work', createdAt: created }], runs: {}, checkedAt: { far: created } }))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
/** What runs of this check, by a word of its command. */
const programs = (word) => readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map(Number).filter((pid) => {
  try {
    const line = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return pid !== process.pid && line.includes(there) && line.includes(word)
  } catch {
    return false
  }
})
const end = (word) => {
  const found = programs(word)
  for (const pid of found) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // It ended with another.
    }
  }
  return found.length
}
const cut = () => {
  writeFileSync(down, '')
  return end('connect.js') + end('far.js')
}

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))), HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
try {
  const page = await app.firstWindow({ timeout: 60_000 })
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  const connected = await page.evaluate(() => window.oyakata.connectMachine({ kind: 'ssh', name: 'dev-box' }, true))
  check('that machine is reached', connected.ok, JSON.stringify(connected))
  const lookAt = (hour) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), tomorrowAt(hour, 0, 20))
  const runs = async () => ((await page.evaluate(() => window.oyakata.scheduledTasks())).runs.far ?? []).map((r) => r.status).join()
  const rows = async () => (await page.locator('.sidebar .session .status').allInnerTexts()).map((x) => x.replace(/[^A-Za-z ]/g, '').trim()).sort().join()
  const began = () => readdirSync(turns).length
  const said = async () => JSON.stringify({ runs: await runs(), rows: await rows(), began: began(), there: programs('claude.js').length })

  await lookAt(10)
  check('its run starts there and works', await until(async () => began() === 1 && (await rows()) === 'Working', 90_000), await said())

  // Oyakata connects again by itself.
  check('the connection goes', cut() > 0)
  check('the run reads as reconnecting', await until(async () => (await rows()) === 'Reconnecting'), await said())
  await lookAt(11)
  check('its next time comes meanwhile: that run is left out', (await runs()) === 'started,skipped-running', await said())
  // From the next connection on, the way there may ask the person something.
  writeFileSync(jumps, '')
  rmSync(down)
  check('connected again, it works on', await until(async () => (await rows()) === 'Working', 60_000), await said())

  // Oyakata leaves it to the person: the session reads as ended, though its agent works on there.
  await page.waitForTimeout(2_000)
  check('the connection goes again', cut() > 0)
  check('it reads as exited, its agent at work there', (await until(async () => (await rows()) === 'Exited')) && programs('claude.js').length === 1, await said())
  rmSync(down)
  await lookAt(12)
  check('the next run reaches the machine and finds it at work', await until(async () => (await rows()) === 'Working' && (await runs()) === 'started,skipped-running,skipped-running', 60_000), await said())
  await page.waitForTimeout(3_000)
  check('and is not started beside it', began() === 1 && programs('claude.js').length === 1, await said())

  // The machine goes down, and its programs with it.
  check('the machine goes down', cut() > 0 && end('claude.js') === 1)
  check('the run has ended', await until(async () => (await rows()) === 'Exited'), await said())
  end('')
  rmSync(down)
  // A run that started less than 10 seconds ago counts as at work (SETTLE_MS in scheduledTasks.ts), and that is counted by
  // the real clock: the hours above can go by in less.
  const startedAt = await page.evaluate(async () => (await window.oyakata.scheduledTasks()).runs.far.find((r) => r.status === 'started').at)
  await page.waitForTimeout(Math.max(0, startedAt + 11_000 - Date.now()))
  await lookAt(13)
  check('its next run starts', await until(async () => began() === 2 && (await runs()) === 'started,skipped-running,skipped-running,started', 60_000), await said())

  // An agent over ACP, whose connection goes while it works.
  const acp = async () => ((await page.evaluate(() => window.oyakata.scheduledTasks())).runs.acp ?? []).map((r) => r.status).join()
  const acpSaid = async () => JSON.stringify({ runs: await acp(), asked: readdirSync(asked), there: programs('agy.js') })
  await page.evaluate((task) => window.oyakata.saveScheduledTask(task), { id: 'acp', name: 'Work over ACP', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'antigravity', cwd: place, prompt: 'Work', createdAt: tomorrowAt(13, 30) })
  await lookAt(14)
  check('a run over ACP starts there and works', await until(async () => readdirSync(asked).length === 1, 60_000), await acpSaid())
  const [first] = programs('agy.js')
  await page.waitForTimeout(2_000)
  check('its connection goes', cut() > 0)
  await page.waitForTimeout(2_000)
  check('and its agent stays there', programs('agy.js').join() === String(first), await acpSaid())
  rmSync(down)
  await lookAt(15)
  check('the next run over ACP starts', await until(async () => readdirSync(asked).length === 2, 60_000), await acpSaid())
  check('the one left there having ended', programs('agy.js').length === 1 && !programs('agy.js').includes(first), await acpSaid())
} finally {
  check('the app closes by itself', await closeApp(app, 'the schedule'))
  end('')
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
