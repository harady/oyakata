// End-to-end check that agents' own programs are taken out of Windows' power throttling (see
// src/main/agentPace.ts): as they start, in a chat and in a terminal, also Codex under the Node
// program npm starts it with, and one run in PowerShell; as the next app takes up sessions left
// running; and as the power changes. What an agent starts, a plain terminal, and the shell an agent
// runs in or leaves open are left as Windows has them. With the battery saver on
// (OYAKATA_AGENT_PACE=usual stands for it), agents are too. One that has ended is not asked for again:
// Windows may give its process ID to another program.
//
//   pnpm build && node e2e/agent-pace.e2e.mjs
//
// No real agent is started: the commands are stand-ins. The power is not changed either: the app is
// told of it as the system would. Runs hidden like layout.e2e.mjs.

import { _electron as electron, chromium } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('skipped: only Windows keeps programs to the slow cores this way')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await test()) return true
  return false
}

const data = tempFolder('agent-pace-')
const work = join(data, 'work')
mkdirSync(work)
// Each stand-in notes the programs it is and starts. Asked anything but to be a session, it answers and ends.
const head = `import { spawn } from 'node:child_process'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args[0] === 'login' || args[0] === 'mcp' || args.includes('--version') || args.includes('app-server')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const note = (what, pid) => appendFileSync(join(process.env.OYAKATA_E2E_DIR, 'programs.txt'), process.env.OYAKATA_SESSION_ID + '.' + what + ' ' + pid + '\\n')
`
writeFileSync(join(data, 'claude.mjs'), `${head}note('agent', process.pid)
if (process.env.OYAKATA_SESSION_ID === 's_in_shell') note('shell', process.ppid)
if (process.env.OYAKATA_SESSION_ID === 's_ends') setInterval(() => existsSync(join(process.env.OYAKATA_E2E_DIR, 'end')) && process.exit(0), 200)
else note('build', spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true }).pid)
process.stdout.write(args.includes('--input-format') ? JSON.stringify({ type: 'system', subtype: 'init', session_id: 'x', model: 'stand-in', permissionMode: 'default', slash_commands: [] }) + '\\n' : 'stand-in agent\\r\\n> ')
process.stdin.on('end', () => process.exit(0)).resume()
setInterval(() => {}, 1000)
`)
// npm's Codex: a Node program that starts codex.exe, here a moment later.
copyFileSync(process.execPath, join(data, 'codex.exe'))
writeFileSync(join(data, 'codex.mjs'), `${head}note('starter', process.pid)
setTimeout(() => {
  const codex = spawn(join(process.env.OYAKATA_E2E_DIR, 'codex.exe'), ['-e', 'console.log("stand-in codex"); setInterval(() => {}, 1000)'], { stdio: 'inherit' })
  note('agent', codex.pid)
  codex.on('exit', () => process.exit(0))
}, 1500)
`)
const vendors = { s_chat: 'claude', s_term: 'claude', s_codex: 'codex', s_in_shell: 'gemini', s_ends: 'claude', s_shell: 'shell' }
const sessions = Object.keys(vendors)
const pane = (id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id, tabs: [id] })
writeFileSync(
  join(data, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: sessions.map((id) => ({ id, vendor: vendors[id], cwd: work, title: id, createdAt: 1, lastActiveAt: Date.now(), ...(id === 's_chat' ? { view: 'chat' } : {}) })),
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'n_main', direction: 'row', sizes: [1 / 3, 1 / 3, 1 / 3], children: [0, 2, 4].map((n) => ({ kind: 'split', id: `n_${n}`, direction: 'column', sizes: [0.5, 0.5], children: sessions.slice(n, n + 2).map(pane) })) } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${join(data, 'claude.mjs')}'`, codex: `node '${join(data, 'codex.mjs')}'`, gemini: `$env:OYAKATA_E2E = '1'; node '${join(data, 'claude.mjs')}'` } },
  }),
)

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const env = { ...clean, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
const read = (name) => {
  try {
    return readFileSync(join(data, name), 'utf8')
  } catch {
    return ''
  }
}
const noted = () => Object.fromEntries(read('programs.txt').trim().split('\n').filter(Boolean).map((line) => [line.split(' ')[0], Number(line.split(' ')[1])]))
/** A shell that is not among those known yet: started by the session host, and no stand-in's. */
const shell = () => {
  const { pid } = JSON.parse(read('session-host.json') || '{}')
  const known = new Set([...Object.values(noted()), ...Object.values(programs)])
  const listed = execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid ?? 0} AND Name='powershell.exe'" -Property ProcessId | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true })
  return listed.trim().split(/\s+/).map(Number).find((id) => id && !known.has(id)) ?? 0
}
let programs = {}
const pace = (...args) => execFileSync(join(data, 'programs', 'oyakata-pace.exe'), args.map(String), { encoding: 'utf8', windowsHide: true }).trim()
const AGENTS = ['s_chat.agent', 's_term.agent', 's_codex.agent', 's_in_shell.agent']
const LEFT = ['s_chat.build', 's_term.build', 's_in_shell.build', 's_in_shell.shell', 's_shell.shell']
let ended = 0
const how = () => {
  const said = Object.fromEntries(pace('say', '-', ...Object.values(programs)).split(/\r?\n/).map((line) => line.split(' ')))
  return Object.fromEntries(Object.entries(programs).map(([name, pid]) => [name, said[pid]]))
}
const are = (names, want) => names.every((name) => how()[name] === want)
const told = () => Object.entries(how()).map(([name, is]) => `${name} ${is}`).join(', ')

/** An app that leaves its sessions running as it quits; driven over its debugging port, so that nothing ends them with it. */
let nextPort = 9900 + Math.floor(Math.random() * 400)
async function during(extra, what) {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, `--remote-debugging-port=${port}`], { env: { ...env, OYAKATA_KEEP_SESSIONS: '1', ...extra }, stdio: 'ignore' })
  let browser = null
  try {
    await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)))
    let page = null
    await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
    await what()
    void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    if (!(await until(() => proc.exitCode !== null))) throw new Error('The app did not quit')
  } finally {
    void browser?.close().catch(() => {})
    if (proc.exitCode === null) proc.kill()
  }
}

let app = null
try {
  await during({}, async () => {
    await until(() => [...AGENTS, ...LEFT, 's_ends.agent'].every((name) => name === 's_shell.shell' || noted()[name]))
    await until(() => shell() > 0)
    programs = { ...noted(), 's_shell.shell': shell() }
    check('agents are taken out of the throttling as they start, also Codex under what starts it, and one run in PowerShell', await until(() => are([...AGENTS, 's_ends.agent'], 'quick'), 45_000), told())
    check('what an agent starts, the shell it runs in, and a plain terminal are left as they are', are(LEFT, 'usual'), told())
    // What another program of an ended agent's ID would be: one that started after the agent was told of.
    const build = programs['s_term.build']
    pace('quick', '-', `${build}@${Date.now() - 3_600_000}`)
    check('a program that started later than the one meant is passed over', are(['s_term.build'], 'usual'), told())
    pace('quick', '-', `${build}@${Date.now()}`)
    check('the one meant is set', are(['s_term.build'], 'quick'), told())
    pace('usual', '-', build)
    ended = programs['s_ends.agent']
    writeFileSync(join(data, 'end'), '')
    check('an agent that ends leaves a shell open', await until(() => how()['s_ends.agent'] === 'gone' && shell() > 0), told())
    delete programs['s_ends.agent']
    programs['s_ends.shell'] = shell()
    LEFT.push('s_ends.shell')
  })
  check('the sessions run on as the app quits', Object.values(how()).every((is) => is !== 'gone'), told())
  await during({ OYAKATA_AGENT_PACE: 'usual' }, async () => {
    check('with the battery saver on, agents taken up are put back', await until(() => are(AGENTS, 'usual')), told())
  })
  app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_KEEP_SESSIONS: '0' } })
  await app.firstWindow()
  check('taken up with it off, they are out of the throttling again', await until(() => are(AGENTS, 'quick')), told())
  check('the one that ended is not asked for, by an ID that may be another program\'s', await app.evaluate((_electron, [ended, ran]) => ran.every((pid) => globalThis.oyakataTestPaced.includes(pid)) && !globalThis.oyakataTestPaced.includes(ended), [ended, ['s_term.agent', 's_in_shell.shell'].map((name) => programs[name])]), `${ended}`)
  check('they are the programs that ran before', AGENTS.every((name) => noted()[name] === programs[name]))
  // Past the second look at a program just started, so that what follows is the power's doing alone.
  await sleep(6000)
  pace('usual', '-', ...AGENTS.map((name) => programs[name]))
  check('put back by hand, they stay so', are(AGENTS, 'usual'), told())
  await app.evaluate(({ powerMonitor }) => void powerMonitor.emit('on-battery'))
  check('the battery saver is looked at again as the power changes', await until(() => are(AGENTS, 'quick'), 10_000), told())
  check('what an agent starts, and the shells, are still left as they are', are(LEFT, 'usual'), told())
  check('the one that ended is not asked for since either', await app.evaluate((_electron, ended) => !globalThis.oyakataTestPaced.includes(ended), ended))
  await app.close()
  app = null
  check('quitting ends the sessions', await until(() => Object.values(how()).every((is) => is === 'gone')), told())
} catch (error) {
  failed++
  console.log('FAIL the check stopped:', error)
} finally {
  await app?.close().catch(() => {})
}
console.log(failed ? `${failed} checks failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
