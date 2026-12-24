// End-to-end check of the session host: the sessions' terminals run in a process of their own
// (src/host/index.ts), which says where it is in the data folder, goes when the app goes, and,
// if it stops, takes its terminals with it (they show as ended) and is started again for the
// next one; and when the app's main process is killed outright, the host and its terminals go
// too. Left running when the app goes (as tests ask for now), it is found again by the app started
// again, which takes its terminals up as they run. It runs on the app's own Node, from a copy of
// what it needs outside the app's files (in the data folder for a test run). Drives a build of the
// app with Playwright.
//
//   pnpm build && node e2e/host.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.
// The shared cleanup owns all tempFolder directories. It can retry locked files on Windows
// after the check ends, without obscuring the check's result.

import { _electron as electron, chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { constants, getPriority } from 'node:os'
import { fileURLToPath } from 'node:url'
import { giveCue, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one', tabs: ['s_one', 's_two'] } }],
    activeWorkbenchId: 'wb_main',
    // Off by default: on here, so that the host keeps to fewer processors from the start.
    settings: { keepProcessorsFree: true },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const infoFile = join(userData, 'session-host.json')
/** How often the app's log says its host went by itself. */
const hostLost = () => {
  try {
    return readFileSync(join(userData, 'logs', 'main.log'), 'utf8').split('The session host stopped on its own').length - 1
  } catch {
    return 0
  }
}
const hostInfo = () => {
  try {
    return JSON.parse(readFileSync(infoFile, 'utf8'))
  } catch {
    return null
  }
}
const until = async (test, ms = 15_000) => {
  const start = Date.now()
  const end = start + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(Math.min(200, 20 + (Date.now() - start)))
  }
  return false
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Proceed as soon as the prompt is drawn. Allow the previous startup interval
// for shells with a custom prompt.
const waitForPrompt = (...readers) => until(async () => {
  const lines = await Promise.all(readers.map((read) => read()))
  return lines.every((line) => /[>$#%]\s*$/.test(line))
}, 1500)
const ps = (command) => spawnSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).stdout.trim()
const lower = (s) => s.toLowerCase()
/** A path as the system has it (on macOS, the temporary folder is reached through a link). */
const real = (path) => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
/** What macOS says of the files a process has mapped: its program first. */
const mappedOnMac = (pid) => spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'txt', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').filter((line) => line.startsWith('n/')).map((line) => line.slice(1))
/** The program a process runs, and the files of the parts it loaded. */
const programOf = (pid) => {
  if (process.platform === 'win32') return ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ExecutablePath`)
  if (process.platform === 'linux') return readlinkSync(`/proc/${pid}/exe`)
  return mappedOnMac(pid)[0] ?? ''
}
const loadedBy = (pid) => {
  if (process.platform === 'win32') return ps(`(Get-Process -Id ${pid}).Modules | ForEach-Object { $_.FileName }`).split(/\r?\n/).filter(Boolean)
  if (process.platform === 'linux') return [...new Set(readFileSync(`/proc/${pid}/maps`, 'utf8').split('\n').map((line) => line.slice(line.indexOf('/'))).filter((path) => path.startsWith('/')))]
  return mappedOnMac(pid)
}
/** Whether a path is in a folder, as the system has both. */
const isIn = (path, folder) => lower(real(path)).startsWith(lower(real(folder)) + (process.platform === 'win32' ? '\\' : '/'))
const hostHome = join(userData, 'host')
// Copies of the host no host uses: an old runtime, an old host's code, one left half made.
const stale = ['runtime-0.0.1-000000000000', '0123456789abcdef', '0123456789abcdef.part-1234abcd'].map((name) => join(hostHome, name))
for (const dir of stale) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'left'), '')
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
let firstHost = null
let secondHost = null
let secondPipe = ''
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const terminalText = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const waitForText = (pattern, ms = 20_000) => until(async () => pattern.test(await terminalText()), ms)
  const run = async (command) => {
    await page.locator('.pane .xterm').click()
    await page.keyboard.insertText(command)
    await page.keyboard.press('Enter')
  }

  // As long as the app waits for it to start without a word (HOST_SLOW_MS in sessionHost.ts): a copy just made
  // starts slowly on a busy computer, a full run of these checks, say.
  check('the host says where it is, in the data folder', await until(() => hostInfo()?.pid > 0, 30_000), String(hostInfo()?.pid))
  firstHost = hostInfo()?.pid
  check('and runs', !!firstHost && alive(firstHost))

  // A terminal runs in it: the shell's parent process is the host.
  const parent =
    process.platform === 'win32'
      ? 'Write-Output ("PARENT=" + (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId + "=END SELF=" + $PID + "=END")'
      : 'echo "PARENT=$PPID=END SELF=$$=END"'
  await waitForText(/\S/)
  await waitForPrompt(terminalText)
  await run(parent)
  check('a session’s shell runs in the host', await waitForText(new RegExp(`PARENT=${firstHost}=END`)), (await terminalText()).slice(-200))
  const shell = Number(/SELF=(\d+)=END/.exec(await terminalText())?.[1] ?? 0)

  // A session's program runs below normal priority, and on Windows on three quarters of the
  // processors the app may use, as the host does; the host keeps the app's priority. (A test runs
  // the app below normal itself: the priority is told apart in src/sessionPriority.test.ts.)
  const appPid = app.process().pid
  check('a session’s program runs below normal priority', shell > 0 && getPriority(shell) >= constants.priority.PRIORITY_BELOW_NORMAL, String(shell > 0 && getPriority(shell)))
  check('and the host keeps the app’s', getPriority(firstHost) === getPriority(appPid), `${getPriority(firstHost)} ${getPriority(appPid)}`)
  if (process.platform === 'win32') {
    // Read the three masks in a single PowerShell process. Keep that same sample for diagnostics.
    const cores = () => ps(
      'foreach ($id in ' + [appPid, firstHost, shell].join(',') + ') { [long](Get-Process -Id $id).ProcessorAffinity }',
    ).split(/\s+/).map((mask) => [...BigInt(mask).toString(2)].filter((b) => b === '1').length)
    const initial = cores()
    const [appCores] = initial
    let [, hostCores, shellCores] = initial
    const bothUse = (count) => {
      const sample = cores()
      hostCores = sample[1]
      shellCores = sample[2]
      return hostCores === count && shellCores === count
    }
    if (!appCores || !hostCores || !shellCores) throw new Error('Missing processor affinity')
    const want = Math.max(1, Math.floor((appCores * 3) / 4))
    // Turned on in the settings above (off by default). Set by a PowerShell of the host's own once the
    // app has told it to, as it connects: a moment after.
    const kept = appCores < 2 || (await until(() => bothUse(want), 30_000))
    check('the host, and a session’s program, keep to three quarters of the app’s processors', kept, `app ${appCores} host ${hostCores} session ${shellCores}`)

    // Both are settings, changed at once for the sessions running.
    const setting = (name) => page.getByRole('checkbox', { name })
    await page.getByRole('button', { name: 'Settings' }).click()
    await setting('Keep processors free for using the computer').uncheck()
    await setting('Run agents at low priority').uncheck()
    const freed = await until(() => bothUse(appCores) && getPriority(shell) === constants.priority.PRIORITY_NORMAL, 30_000)
    check('turned off, the host and a running session use every processor, the session at the usual priority', freed, `app ${appCores} host ${hostCores} session ${shellCores} priority ${getPriority(shell)}`)
    await setting('Keep processors free for using the computer').check()
    await setting('Run agents at low priority').check()
    const keptAgain = await until(() => bothUse(want) && getPriority(shell) >= constants.priority.PRIORITY_BELOW_NORMAL, 30_000)
    check('turned on again, they keep to fewer, below normal, at once', appCores < 2 || keptAgain, `host ${hostCores} session ${shellCores} priority ${getPriority(shell)}`)
    check('the host keeps its own priority through both', getPriority(firstHost) === getPriority(appPid), `${getPriority(firstHost)} ${getPriority(appPid)}`)
    await page.keyboard.press('Escape')
  }

  // It runs on the app's own Electron as Node, from its copy (the installed app's is outside its
  // installation folder), unchanged: on Windows and Linux the program renamed, with its licences
  // beside it; on macOS the whole app bundle, its signature as good as the app's. It holds none of
  // the app's files: an update can replace them.
  {
    const exe = programOf(firstHost)
    const copyOfRuntime = {
      win32: /[\\/]runtime-electron-[^\\/]+[\\/]oyakata-host\.exe$/i,
      linux: /\/runtime-electron-[^/]+\/oyakata-host$/,
      darwin: /\/runtime-electron-[^/]+\/app\.noindex\/[^/]+\.app\/Contents\/MacOS\/[^/]+$/,
    }[process.platform]
    check('the host runs on Electron, from its copy', isIn(exe, hostHome) && copyOfRuntime.test(exe), exe)
    check('the app’s program as it is', statSync(exe).size === statSync(electronPath).size, `${statSync(exe).size} ${statSync(electronPath).size}`)
    // The folder the app's own Electron is in: on macOS its app bundle.
    const appRuntime = process.platform === 'darwin' ? resolve(electronPath, '../../..') : dirname(electronPath)
    if (process.platform === 'darwin') {
      const bundle = resolve(exe, '../../..')
      const verify = (path) => spawnSync('codesign', ['--verify', '--strict', path], { encoding: 'utf8' })
      const [app, copy] = [verify(appRuntime), verify(bundle)]
      check('a whole copy of the app bundle, signed as it is', existsSync(join(bundle, 'Contents', 'Info.plist')) && app.status === copy.status, `app ${app.status} ${app.stderr.trim()} copy ${copy.status} ${copy.stderr.trim()}`)
    } else {
      const beside = readdirSync(dirname(exe))
      const needs = process.platform === 'linux' ? ['LICENSE', 'libffmpeg.so', 'icudtl.dat'] : ['LICENSE', 'icudtl.dat']
      check('with what it needs to run as Node beside it, and only that', needs.every((name) => beside.includes(name)) && !beside.includes('resources') && !beside.includes('locales'), beside.join(', '))
    }
    const loaded = loadedBy(firstHost)
    const parts = loaded.filter((m) => /\.node$/i.test(m))
    check('its terminal library is its copy’s', parts.length > 0 && parts.every((m) => isIn(m, hostHome)), parts.join(' | '))
    const theApps = loaded.filter((m) => isIn(m, appDir) || isIn(m, appRuntime))
    check('and nothing it loaded is the app’s', theApps.length === 0, theApps.join(' | '))
    check('restarting to update would leave the sessions running', (await page.evaluate(() => window.oyakata.updateKeepsSessions())) === true)
  }
  if (process.platform !== 'win32') {
    // A socket in the app's data folder, where the system does not clear old files away; in the
    // temporary folder only when that path would be too long for a socket.
    const pipe = hostInfo()?.pipe ?? ''
    const fits = Buffer.byteLength(join(userData, 'oyakata-host-0123456789abcdef.sock')) < (process.platform === 'darwin' ? 104 : 108)
    check('the host listens in the app’s data folder', !fits || dirname(pipe) === userData, `${pipe} fits ${fits}`)
  }
  check('copies of the host no host uses are removed', await until(() => stale.every((dir) => !existsSync(dir))), stale.filter((dir) => existsSync(dir)).join(' | '))

  // The host stops: its terminals end, and say so.
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(firstHost), '/F'], { stdio: 'ignore' })
  else process.kill(firstHost, 'SIGKILL')
  check('when the host stops, its sessions show as ended', await waitForText(/process exited/), (await terminalText()).slice(-200))
  check('and their processes do not run on', shell > 0 && (await until(() => !alive(shell), 10_000)), String(shell))
  check('the log says the host stopped on its own', await until(() => hostLost() === 1, 10_000), String(hostLost()))

  // The next session started starts a new host. The tab behind ran in the host too (every tab runs
  // from when the app opens), so it ended with it: started again, it starts the new host.
  await page.locator('.pane .tab', { hasText: 'Two' }).click()
  check('the tab behind ran in the host too, and ended with it', await waitForText(/process exited/), (await terminalText()).slice(-200))
  await page.getByRole('button', { name: 'Restart', exact: true }).click()
  check('the next session starts a new host', await until(() => hostInfo()?.pid > 0 && hostInfo().pid !== firstHost), String(hostInfo()?.pid))
  secondHost = hostInfo()?.pid
  secondPipe = hostInfo()?.pipe ?? ''
  await waitForText(/\S/)
  await waitForPrompt(terminalText)
  await run(parent)
  check('and runs in it', await waitForText(new RegExp(`PARENT=${secondHost}=END`)), (await terminalText()).slice(-200))
} finally {
  await app.close()
  // The host goes with the app, and takes its note of where it was with it.
  check('the host goes when the app does', await until(() => !secondHost || !alive(secondHost), 10_000), String(secondHost))
  check('and its note goes too', await until(() => !existsSync(infoFile), 5_000))
  // On Windows a pipe, which goes with the host by itself.
  if (process.platform !== 'win32') check('and the socket it listened on', !secondPipe || (await until(() => !existsSync(secondPipe), 5_000)), secondPipe)
  check('a host the app ends is not logged as stopping on its own', hostLost() === 1, String(hostLost()))
  for (const pid of [firstHost, secondHost]) {
    if (pid && alive(pid)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(pid, 'SIGKILL')
    }
  }
  await sleep(500)
}

// The app's main process killed outright (as the system's task manager does): its host and the
// agent in it do not stay behind. Started without Playwright, which does not outlive the app it
// drives being killed; the agent, a stand-in, writes down its process ID.
const crashData = tempFolder()
mkdirSync(join(crashData, 'work'))
const agentPid = join(crashData, 'agent.pid')
const standIn = join(crashData, 'stand-in.mjs')
// Asked whether it is signed in or its version (the app checks each agent), it answers and ends; started as a
// session's agent, it starts a child of its own (as an agent starts its servers) and waits.
writeFileSync(
  standIn,
  `import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
if (process.argv.includes('auth') || process.argv.includes('--version')) {
  console.log(process.argv.includes('auth') ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'ignore' })
writeFileSync(${JSON.stringify(agentPid)}, process.pid + ' ' + child.pid)
setInterval(() => {}, 1 << 30)
`,
)
writeFileSync(
  join(crashData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'claude', cwd: join(crashData, 'work'), title: 'One', createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${standIn}'` } },
  }),
)
/** The stand-in agent's process ID and its child's, once it has started. */
const readAgent = () => {
  try {
    const [agent, child] = readFileSync(agentPid, 'utf8').split(' ').map(Number)
    return agent > 0 && child > 0 ? [agent, child] : null
  } catch {
    return null
  }
}
const readNumber = (file, key) => {
  try {
    const text = readFileSync(file, 'utf8')
    return Number(key ? JSON.parse(text)[key] : text) || 0
  } catch {
    return 0
  }
}
// Quitting: the agent, which the terminal's shell started, ends with the app too.
{
  const quitter = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...env, OYAKATA_USER_DATA: crashData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_STATUS_SOURCE: 'activity' },
  })
  let agent = null
  try {
    await quitter.firstWindow({ timeout: 20_000 })
    await until(() => (agent = readAgent()), 30_000)
  } finally {
    await quitter.close()
  }
  check(
    'when the app quits, the agent its shell started ends too, with what it started',
    !!agent && (await until(() => agent.every((pid) => !alive(pid)), 10_000)),
    `agent and its child ${agent} (${agent?.map(alive)})`,
  )
  for (const pid of agent ?? []) if (alive(pid)) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  rmSync(agentPid, { force: true })
}

const launched = spawn(electronPath, [appDir, ...rootArgs], {
  env: { ...env, OYAKATA_USER_DATA: crashData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_STATUS_SOURCE: 'activity' },
  stdio: 'ignore',
})
let crashHost = 0
let crashAgent = null
let crashMain = 0
try {
  await until(() => (crashHost = readNumber(join(crashData, 'session-host.json'), 'pid')) > 0, 30_000)
  await until(() => (crashAgent = readAgent()), 30_000)
  // The app's main process is the host's parent (what was launched may be another in front of it).
  crashMain =
    process.platform === 'win32'
      ? Number(spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${crashHost}").ParentProcessId`], { encoding: 'utf8' }).stdout.trim())
      : Number(spawnSync('ps', ['-o', 'ppid=', '-p', String(crashHost)], { encoding: 'utf8' }).stdout.trim())
  // Not found, it is not killed: elsewhere than Windows, 0 would kill this check's own group.
  if (crashMain > 1) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(crashMain), '/F'], { stdio: 'ignore' })
    else process.kill(crashMain, 'SIGKILL')
  }
  check(
    'when the app’s main process is killed outright, its host and the agent in it go too, with what it started',
    // Ending a whole tree of processes takes a while on a busy computer.
    crashMain > 1 && crashHost > 0 && !!crashAgent && (await until(() => !alive(crashHost) && crashAgent.every((pid) => !alive(pid)), 30_000)),
    `main ${crashMain} host ${crashHost} (${alive(crashHost)}) agent and its child ${crashAgent} (${crashAgent?.map(alive)})`,
  )
} finally {
  for (const pid of [launched.pid, crashMain, crashHost, ...(crashAgent ?? [])]) {
    if (pid && alive(pid)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(pid, 'SIGKILL')
    }
  }
  await sleep(800)
}

// Left running when the app goes (OYAKATA_KEEP_SESSIONS=1), the host is found again by the app
// started again, which takes its terminals up as they run: the same shell, what it printed drawn
// again, what was set in it kept. A terminal of a session the app has no more ends.
const keptData = tempFolder()
mkdirSync(join(keptData, 'work'))
const keptState = (ids) => ({
  version: 2,
  chosenPermissions: true,
  sessions: ids.map((id, i) => ({ id, vendor: 'shell', cwd: join(keptData, 'work'), title: id, createdAt: i })),
  workbenches: [
    {
      id: 'wb_main',
      name: 'Main',
      layout:
        ids.length === 1
          ? { kind: 'pane', id: 'p_0', sessionId: ids[0] }
          : { kind: 'split', id: 'sp', direction: 'row', sizes: ids.map(() => 1), children: ids.map((id, i) => ({ kind: 'pane', id: `p_${i}`, sessionId: id })) },
    },
  ],
  activeWorkbenchId: 'wb_main',
})
writeFileSync(join(keptData, 'state.json'), JSON.stringify(keptState(['s_kept', 's_gone'])))
const keptInfo = () => {
  try {
    return JSON.parse(readFileSync(join(keptData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const inPane = (page, n) => ({
  text: () => page.evaluate((i) => document.querySelectorAll('.pane .xterm-rows')[i]?.textContent ?? '', n),
  run: async (command) => {
    await page.locator('.pane .xterm').nth(n).click()
    await page.keyboard.insertText(command)
    await page.keyboard.press('Enter')
  },
})
const selfLine = process.platform === 'win32' ? (tag) => `Write-Output ("${tag}=" + $PID + "=END")` : (tag) => `echo "${tag}=$$=END"`
// An app that leaves its host running is started here and driven over its debugging port: the
// driver that starts an app ends what the app started with it when it goes, the host among them,
// which an app started from the system's menu never sees.
let nextPort = 9400 + Math.floor(Math.random() * 400)
const launchKeeping = async (data = keptData, extra = {}) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1', ...extra },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
    return !!browser
  }, 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null), 20_000)
  return { proc, browser, page }
}
const hostOf = (data) => {
  try {
    return JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
/** Quits an app started by launchKeeping (from its menu, as a person quits it completely), and waits for its main process to end. */
const quitKeeping = async ({ proc, browser, page }) => {
  // On a restart the retained host still points to its original parent. The process we launched
  // identifies this instance, whether it started the host or took it up.
  // Electron can exit before its renderer replies to this evaluation. The process exit is the
  // signal that quitting finished, so start watching for it without waiting for that reply.
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null, 20_000)
  // The app has its own process. Let Playwright disconnect without waiting for the
  // closed browser to finish the remote debugging connection's close handshake.
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
let keptHost = 0
let keptShell = 0
let goneShell = 0
{
  const first = await launchKeeping()
  try {
    const page = first.page
    await page.locator('.pane .xterm').nth(1).waitFor({ timeout: 20_000 })
    const kept = inPane(page, 0)
    const gone = inPane(page, 1)
    await until(async () => /\S/.test(await kept.text()) && /\S/.test(await gone.text()))
    await waitForPrompt(kept.text, gone.text)
    // A short prompt: the shell writes the one it is at again when the terminal's size changes, and one
    // longer than a line (a computer's long name in it) goes over the line above it, in any terminal.
    await kept.run(process.platform === 'win32' ? "$kept = 'kept-7'; " + selfLine('SELF') : "PS1='$ '; kept=kept-7; " + selfLine('SELF'))
    await until(async () => (keptShell = Number(/SELF=(\d+)=END/.exec(await kept.text())?.[1] ?? 0)) > 0)
    await gone.run(selfLine('GONE'))
    await until(async () => (goneShell = Number(/GONE=(\d+)=END/.exec(await gone.text())?.[1] ?? 0)) > 0)
    keptHost = keptInfo()
  } finally {
    await quitKeeping(first)
  }
  check(
    'asked to, the host and its terminals stay when the app goes',
    keptHost > 0 && alive(keptHost) && alive(keptShell) && alive(goneShell),
    `host ${keptHost} (${alive(keptHost)}) shells ${keptShell} (${alive(keptShell)}) ${goneShell} (${alive(goneShell)})`,
  )
}
// The state cannot be read when the app starts again (broken, say): it says nothing about the
// sessions, so nothing the host runs is ended. (Left running again, for what follows.)
writeFileSync(join(keptData, 'state.json'), '{ not json')
{
  const broken = await launchKeeping()
  await broken.page.locator('.sidebar').waitFor({ timeout: 20_000 })
  await broken.page.waitForTimeout(3000)
  check('a state that cannot be read ends none of the terminals left running', alive(keptShell) && alive(goneShell), `${keptShell} (${alive(keptShell)}) ${goneShell} (${alive(goneShell)})`)
  await quitKeeping(broken)
}
// One session is no more when the app starts again.
writeFileSync(join(keptData, 'state.json'), JSON.stringify(keptState(['s_kept'])))
{
  const again = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: keptData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  try {
    const page = await again.firstWindow({ timeout: 20_000 })
    await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
    const kept = inPane(page, 0)
    check('the app started again finds the host it left', await until(() => keptInfo() === keptHost), `${keptInfo()} ${keptHost}`)
    await page.waitForTimeout(1000)
    check('a host of the same code shows no mark', (await page.locator('.host-other-code').count()) === 0)
    check('and draws the terminal again from what it printed', await until(async () => new RegExp(`SELF=${keptShell}=END`).test(await kept.text())), (await kept.text()).slice(-200))
    await page.waitForTimeout(1000)
    await kept.run(process.platform === 'win32' ? 'Write-Output ("AGAIN=" + $PID + " " + $kept + "=END")' : 'echo "AGAIN=$$ $kept=END"')
    check('the same shell runs on, what was set in it kept', await until(async () => new RegExp(`AGAIN=${keptShell} kept-7=END`).test(await kept.text())), (await kept.text()).slice(-200))
    // Its `oyakata` command posts to the host's endpoint, at the address the app that went gave
    // it: the host passes it on to the app started again.
    await kept.run('oyakata session rename Reached')
    check(
      'the session’s oyakata command, at the address it was given before, reaches the app started again',
      await until(async () => (await page.locator('.pane .tab', { hasText: 'Reached' }).count()) > 0),
      (await kept.text()).slice(-200),
    )
    check('the terminal of a session the app has no more ends', await until(() => !alive(goneShell), 10_000), String(goneShell))
  } finally {
    await again.close()
  }
  check('quit as usual, the host and its terminals go', await until(() => !alive(keptHost) && !alive(keptShell), 10_000), `host ${keptHost} (${alive(keptHost)}) shell ${keptShell} (${alive(keptShell)})`)
  for (const pid of [keptHost, keptShell, goneShell]) {
    if (pid && alive(pid)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(pid, 'SIGKILL')
    }
  }
  await sleep(800)
}

// A note left behind (the computer restarted, say) whose process ID is another program's now:
// nothing answers on its pipe, so the note is only removed, and that program left alone.
{
  const staleData = tempFolder()
  writeFileSync(
    join(staleData, 'state.json'),
    JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }], activeWorkbenchId: 'wb_main' }),
  )
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'ignore' })
  const pipeName = process.platform === 'win32' ? '\\\\.\\pipe\\oyakata-host-not-there' : join(staleData, 'not-there.sock')
  writeFileSync(join(staleData, 'session-host.json'), JSON.stringify({ pid: other.pid, pipe: pipeName, protocol: 1, token: 'stale' }))
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: staleData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    await page.locator('.sidebar').waitFor({ timeout: 20_000 })
    const readPid = () => {
      try {
        return JSON.parse(readFileSync(join(staleData, 'session-host.json'), 'utf8')).pid
      } catch {
        return 0
      }
    }
    check('a note nothing answers for is replaced by the app’s own host', await until(() => readPid() > 0 && readPid() !== other.pid), String(readPid()))
    check('and the program its process ID names is left alone', alive(other.pid), String(other.pid))
  } finally {
    await app.close()
    other.kill()
    await sleep(500)
  }
}

// A permission prompt posted to the host's endpoint (as Claude Code's hook does): held while the
// app is there, and answered with its answer; let go with no decision when the app goes while it
// is held, and at once while no app is there. A token of no session, or of another session, is
// refused.
{
  const promptData = tempFolder()
  mkdirSync(join(promptData, 'work'))
  const sitting = join(promptData, 'sitting.mjs')
  writeFileSync(sitting, "if (process.argv.includes('auth')) { console.log('{\"loggedIn\":true}'); process.exit(0) }\nsetInterval(() => {}, 1 << 30)\n")
  writeFileSync(
    join(promptData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [
        { id: 's_asks', vendor: 'claude', cwd: join(promptData, 'work'), title: 'Asks', createdAt: 1 },
        { id: 's_other', vendor: 'claude', cwd: join(promptData, 'work'), title: 'Other', createdAt: 2 },
      ],
      workbenches: [
        {
          id: 'wb_main',
          name: 'Main',
          layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [{ kind: 'pane', id: 'p_0', sessionId: 's_asks' }, { kind: 'pane', id: 'p_1', sessionId: 's_other' }] },
        },
      ],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { claude: `node '${sitting}'` } },
    }),
  )
  const hookUrl = (id) => {
    try {
      const settings = JSON.parse(readFileSync(join(promptData, 'session-hooks', id, 'claude-settings.json'), 'utf8'))
      return settings.hooks?.PermissionRequest?.[0]?.hooks?.[0]?.url ?? ''
    } catch {
      return ''
    }
  }
  const ask = (url) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'x', tool_name: 'Write', tool_input: { file_path: 'a.txt', content: 'hello' } }),
    }).then(async (r) => ({ status: r.status, body: await r.text() }), () => ({ status: 0, body: '' }))
  const app = await launchKeeping(promptData)
  let url = ''
  let other = ''
  try {
    await until(() => (url = hookUrl('s_asks')) !== '' && (other = hookUrl('s_other')) !== '', 30_000)
    // Held while the app decides; the app's answer comes back.
    const answered = ask(url)
    let pending = []
    await until(async () => (pending = await app.page.evaluate(() => window.oyakata.pendingApprovals())).length > 0)
    await app.page.evaluate((id) => window.oyakata.answerApproval(id, { behavior: 'allow' }), pending[0]?.id)
    const got = await answered
    check('a prompt is held for the app, and its answer comes back', got.status === 200 && got.body.includes('allow'), `${got.status} ${got.body.slice(0, 120)}`)
    // Tokens: one of no session, and the session's own on another session's address.
    const wrong = await ask(url.replace(/\/[0-9a-f]{64}/, `/${'0'.repeat(64)}`))
    const swapped = await ask(url.replace('session=s_asks', 'session=s_other'))
    check('a token of no session is refused', wrong.status === 404, String(wrong.status))
    check('a session’s token does not speak for another', swapped.status === 404, String(swapped.status))
    // Held while the app goes: let go with no decision (the agent asks in its own screen).
    const held = ask(url)
    await until(async () => (await app.page.evaluate(() => window.oyakata.pendingApprovals())).length > 0)
    await quitKeeping(app)
    const letGo = await held
    check('a prompt held when the app goes is let go with no decision', letGo.status === 204, String(letGo.status))
    // No app there: no decision at once.
    const started = Date.now()
    const alone = await ask(url)
    check('with no app there, a prompt gets no decision at once', alone.status === 204 && Date.now() - started < 5000, `${alone.status} ${Date.now() - started}ms`)
  } finally {
    const host = hostOf(promptData)
    if (host && alive(host)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(host), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(host, 'SIGKILL')
    }
    if (alive(app.proc.pid)) spawnSync('taskkill', ['/PID', String(app.proc.pid), '/T', '/F'], { stdio: 'ignore' })
    await sleep(800)
  }
}

// A host of an earlier version's code found running (the app was updated while it ran on): it is
// replaced at once, with nothing to ask or click, and its sessions start again on a new host.
{
  const renewData = tempFolder()
  mkdirSync(join(renewData, 'work'))
  writeFileSync(
    join(renewData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: ['One', 'Behind', 'Other'].map((title, i) => ({ id: `s_${title.toLowerCase()}`, vendor: 'shell', cwd: join(renewData, 'work'), title, createdAt: i })),
      workbenches: [
        { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_one', tabs: ['s_one', 's_behind'] } },
        { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_1', sessionId: 's_other' } },
      ],
      activeWorkbenchId: 'wb_main',
    }),
  )
  let oldHost = 0
  let oldShell = 0
  const earlier = await launchKeeping(renewData, { OYAKATA_HOST_FINGERPRINT: 'an-earlier-version' })
  try {
    const shell = inPane(earlier.page, 0)
    await until(async () => /\S/.test(await shell.text()), 20_000)
    await waitForPrompt(shell.text)
    await shell.run(selfLine('SELF'))
    await until(async () => (oldShell = Number(/SELF=(\d+)=END/.exec(await shell.text())?.[1] ?? 0)) > 0)
    oldHost = hostOf(renewData)
  } finally {
    await quitKeeping(earlier)
  }
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: renewData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  let newHost = 0
  let newShell = 0
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    const shell = inPane(page, 0)
    check('a host of an earlier version’s code is replaced at once, with its terminals', await until(() => !alive(oldHost) && !alive(oldShell), 15_000), `host ${oldHost} (${alive(oldHost)}) shell ${oldShell} (${alive(oldShell)})`)
    check('with nothing shown to ask or click', (await page.locator('.host-other-code').count()) === 0 && (await page.getByText('Update background service').count()) === 0)
    await until(() => (newHost = hostOf(renewData)) > 0 && newHost !== oldHost, 15_000)
    await waitForPrompt(shell.text)
    // The prompt read may be the one from before, shown above the new start: what is typed before the
    // new shell reads is not answered, and is typed again.
    for (let tries = 0; tries < 3 && !newShell; tries++) {
      await shell.run(selfLine('NEW'))
      await until(async () => (newShell = Number(/NEW=(\d+)=END/.exec(await shell.text())?.[1] ?? 0)) > 0, 7_000)
    }
    check('the session starts again on a new host', newHost > 0 && newHost !== oldHost && newShell > 0 && newShell !== oldShell, `host ${newHost} shell ${newShell}`)
    // Not only the one in front: the tab behind and the workbench not shown start again too, unshown.
    const shellsOfNew = () =>
      process.platform === 'win32'
        ? ps(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${newHost}" | Where-Object { $_.Name -ne 'conhost.exe' -and $_.Name -ne 'OpenConsole.exe' } | ForEach-Object { $_.ProcessId }`).split(/\r?\n/).filter(Boolean).length
        : spawnSync('pgrep', ['-P', String(newHost)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length
    check('the tab behind and the workbench not shown start again on it too, unshown', await until(() => shellsOfNew() === 3, 20_000), String(shellsOfNew()))
  } finally {
    await app.close()
    for (const pid of [oldHost, oldShell, newHost, newShell]) {
      if (pid && alive(pid)) {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
        else process.kill(pid, 'SIGKILL')
      }
    }
    await sleep(800)
  }
}

// A session that waits for nothing but the host (a chat-only Codex one, run as a pipe in the host)
// starts while a host of an earlier version's code is being replaced, slow to end as one with many
// agents' processes is: it waits for the new host, and is not told there is none.
{
  const slowData = tempFolder()
  mkdirSync(join(slowData, 'work'))
  const starts = join(slowData, 'starts.log')
  const fake = join(slowData, 'fake-codex.mjs')
  writeFileSync(fake, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(starts)}, process.argv.slice(2).join(' ') + '\\n')\nprocess.stdin.resume()\n`)
  const startsSoFar = () => (existsSync(starts) ? readFileSync(starts, 'utf8').split('\n').filter((l) => l.includes('app-server')).length : 0)
  writeFileSync(
    join(slowData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [
        { id: 's_codex', vendor: 'codex', cwd: join(slowData, 'work'), title: 'Codex', createdAt: 0, view: 'chat', chatOnly: true },
        { id: 's_shell', vendor: 'shell', cwd: join(slowData, 'work'), title: 'Shell', createdAt: 1 },
      ],
      workbenches: [
        { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_codex' } },
        { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } },
      ],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { codex: `node '${fake}'` } },
    }),
  )
  let oldHost = 0
  const earlier = await launchKeeping(slowData, { OYAKATA_HOST_FINGERPRINT: 'an-earlier-version' })
  try {
    await until(() => (oldHost = hostOf(slowData)) > 0 && startsSoFar() > 0, 20_000)
  } finally {
    await quitKeeping(earlier)
  }
  const before = startsSoFar()
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: slowData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_HOST_STOP_MS: '6000' } })
  let newHost = 0
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    check('an old host slow to end is replaced', oldHost > 0 && (await until(() => !alive(oldHost), 15_000)), String(oldHost))
    check('a chat-only session started meanwhile starts on the new host', await until(() => startsSoFar() > before && (newHost = hostOf(slowData)) > 0 && newHost !== oldHost, 30_000), `starts ${before} → ${startsSoFar()}, host ${newHost}`)
    check('and is not told there is no host', (await page.getByText('could not finish getting ready').count()) === 0)
  } finally {
    await app.close()
    for (const pid of [oldHost, newHost]) {
      if (pid && alive(pid)) {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
        else process.kill(pid, 'SIGKILL')
      }
    }
    await sleep(800)
  }
}

// A host of an earlier version, which keeps no statuses: the app keeps those of its terminals
// itself, for the sessions it takes up there as for those it starts there.
{
  const oldData = tempFolder()
  const oldWork = join(oldData, 'work')
  const cues = join(oldData, 'cues')
  for (const dir of [oldWork, cues, join(oldData, 'claude-home')]) mkdirSync(dir)
  // A stand-in for Claude Code: it posts the app's hooks when a file named after its session says so.
  const standIn = join(oldData, 'stand-in.mjs')
  writeFileSync(
    standIn,
    `import { existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const hook = (name) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  return url && fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in' }) }).catch(() => {})
}
const cue = process.env.OYAKATA_E2E_CUE_DIR + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'work') void hook('UserPromptSubmit')
  if (what === 'stop') void hook('Stop')
}, 150)
process.stdin.resume()
`,
  )
  writeFileSync(
    join(oldData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_agent', vendor: 'claude', cwd: oldWork, title: 'Agent', createdAt: 1 }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_agent' } }],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { claude: `node '${standIn}'` } },
    }),
  )
  const extra = { OYAKATA_E2E_CUE_DIR: cues.replace(/\\/g, '/'), CLAUDE_CONFIG_DIR: join(oldData, 'claude-home') }
  const cue = (what) => giveCue(join(cues, 's_agent'), what)
  const rowText = (page) => page.locator('.sidebar .session', { hasText: 'Agent' }).innerText()
  const ready = (page) => until(async () => /stand-in agent ready/.test(await inPane(page, 0).text()), 20_000)
  let oldHost = 0
  const first = await launchKeeping(oldData, { ...extra, OYAKATA_HOST_NO_STATUS: '1' })
  try {
    await ready(first.page)
    oldHost = hostOf(oldData)
    cue('work')
    check('with a host that keeps no statuses, the app keeps them itself', await until(async () => (await rowText(first.page)).includes('Working')), await rowText(first.page))
  } finally {
    await quitKeeping(first)
  }
  const second = await launchKeeping(oldData, extra)
  try {
    await ready(second.page)
    check('the app started again takes up the session on that host', oldHost > 0 && hostOf(oldData) === oldHost, `${hostOf(oldData)} ${oldHost}`)
    check('its status as the host last heard it', await until(async () => (await rowText(second.page)).includes('Working')), await rowText(second.page))
    cue('stop')
    check('and it goes on changing there: the turn ends', await until(async () => (await rowText(second.page)).includes('Done')), await rowText(second.page))
    cue('work')
    check('and starts again', await until(async () => (await rowText(second.page)).includes('Working')), await rowText(second.page))
  } finally {
    await quitKeeping(second)
    if (oldHost && alive(oldHost)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(oldHost), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(oldHost, 'SIGKILL')
    }
    await sleep(800)
  }
}

// The host runs on the app's runtime, from the app's files, without a copy of the runtime for it (a
// system it makes none for), and when its copy does not start (the system lacks something it
// needs, say) rather than the terminals running in the app. Restarting to update then ends the
// sessions, asking first.
for (const kind of ['no copy', 'a copy that does not start']) {
  const plainData = tempFolder()
  mkdirSync(join(plainData, 'work'))
  if (kind === 'a copy that does not start') {
    const version = createRequire(join(appDir, 'package.json'))('electron/package.json').version
    const runtime = join(plainData, 'host', `runtime-electron-${version}-${statSync(electronPath).size}`)
    const bundle = resolve(electronPath, '../../..')
    const program = { win32: 'oyakata-host.exe', linux: 'oyakata-host', darwin: join('app.noindex', basename(bundle), 'Contents', 'MacOS', basename(electronPath)) }[process.platform]
    mkdirSync(dirname(join(runtime, program)), { recursive: true })
    writeFileSync(join(runtime, program), '')
  }
  writeFileSync(
    join(plainData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_one', vendor: 'shell', cwd: join(plainData, 'work'), title: 'One', createdAt: 1 }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_one' } }],
      activeWorkbenchId: 'wb_main',
    }),
  )
  const noCopy = kind === 'no copy' ? { OYAKATA_HOST_RUNTIME: '0' } : {}
  const plain = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: plainData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...noCopy } })
  let plainHost = 0
  try {
    const page = await plain.firstWindow({ timeout: 20_000 })
    const shell = inPane(page, 0)
    await until(async () => /\S/.test(await shell.text()), 20_000)
    plainHost = JSON.parse(readFileSync(join(plainData, 'session-host.json'), 'utf8')).pid
    check(`${kind}: the host runs on the app’s runtime`, lower(real(programOf(plainHost))) === lower(real(electronPath)), programOf(plainHost))
    await waitForPrompt(shell.text)
    await shell.run(selfLine('PLAIN'))
    check(`${kind}: and runs its sessions`, await until(async () => /PLAIN=\d+=END/.test(await shell.text())), (await shell.text()).slice(-150))
    check(`${kind}: restarting to update would end them`, (await page.evaluate(() => window.oyakata.updateKeepsSessions())) === false)
    if (kind === 'no copy') check('and no copy of the host is made', !existsSync(join(plainData, 'host')))
  } finally {
    await plain.close()
    if (plainHost && alive(plainHost)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(plainHost), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(plainHost, 'SIGKILL')
    }
    await sleep(800)
  }
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
