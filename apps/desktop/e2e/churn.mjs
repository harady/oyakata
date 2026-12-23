// Repeats one operation many times and says what is left over: handles, memory and processes.
//   node e2e/churn.mjs <operation> [rounds]
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { standInRelay } from './standInRelay.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const op = process.argv[2]
const rounds = Number(process.argv[3] ?? 100)
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const win = process.platform === 'win32'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 30_000, what = '') => {
  let last
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await Promise.resolve().then(fn).catch((e) => ((last = e), false))) return
  throw new Error(`waited in vain: ${what} ${last ?? ''}`)
}

const data = tempFolder()
const work = join(data, 'work')
const claudeHome = join(data, 'claude-home')
for (const d of [work, claudeHome]) mkdirSync(d, { recursive: true })
execFileSync('git', ['init', '-q', work])
for (let i = 0; i < 20; i++) writeFileSync(join(work, `file${i}.txt`), 'text\n')
const agent = join(data, 'agent.mjs')
writeFileSync(agent, `const args = process.argv.slice(2)
if (args[0] === 'auth') console.log('{"loggedIn":true,"subscriptionType":"max"}')
else if (args.includes('--version')) console.log('2.1.351 (Claude Code)')
else if (args.includes('/usage')) console.log('Current week (all models): 16% used · resets Dec 30, 11am (Asia/Tokyo)')
else {
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const m = JSON.parse(rest.slice(0, i))
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
      if (m.type !== 'user') continue
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Heard' }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  }).on('end', () => process.exit(0))
}
`)
const command = `node "${agent}"`
const env = { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: claudeHome }
const settings = { commands: { claude: command, codex: 'missing-codex' }, trustedFolders: [work] }

// The phone's relay, with the page it serves.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
let relay
if (op.startsWith('phone')) {
  relay = await standInRelay((req, res) => {
    const path = new URL(req.url, 'http://relay').pathname
    const file = join(appDir, 'out/renderer', path === '/' ? 'mobile.html' : path)
    if (!existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
  })
  writeFileSync(join(data, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'e2e-invitation' }))
  Object.assign(settings, { mobile: true, mobileRelay: true })
  env.OYAKATA_MOBILE_PORT = String(20000 + Math.floor(Math.random() * 20000))
  env.OYAKATA_TEST_TAILSCALE = JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true })
}
// The other machine: this one behind a stand-in for ssh (as in far-folder).
const root = tempFolder('churn-')
const pids = join(root, 'pids')
if (op.startsWith('far') && !win) {
  const there = join(root, 'there')
  const bin = join(root, 'bin')
  for (const d of [join(root, 'home', '.ssh'), join(there, 'work'), bin]) mkdirSync(d, { recursive: true })
  writeFileSync(join(root, 'home', '.ssh', 'config'), 'Host dev-box\n  User me\n')
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\necho $$ >> '${pids}'\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })
  Object.assign(env, { HOME: join(root, 'home'), PATH: `${bin}${delimiter}${process.env.PATH}` })
}
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_shell', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 },
    { id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 2, view: 'chat', chatOnly: true },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb_main',
  settings,
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
let phoneApp
const api = (name, ...args) => page.evaluate(([name, args]) => window.oyakata[name](...args), [name, args])
const page = await app.firstWindow()
await page.waitForSelector('.sidebar', { timeout: 40_000 })
const appPid = await app.evaluate(() => process.pid)
/** What is measured: this app, or the other computer's. */
let seen = { app, page, pid: appPid }
let home

const children = () => {
  const all = win
    ? JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 1e8 })).map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, name: p.Name }))
    : execFileSync('ps', ['-eo', 'pid=,ppid=,comm='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/)).map(([pid, parent, name]) => ({ pid: +pid, parent: +parent, name }))
  const mine = new Set([seen.pid])
  for (let grew = true; grew; ) {
    grew = false
    for (const p of all) if (!mine.has(p.pid) && mine.has(p.parent)) grew = !!mine.add(p.pid)
  }
  const names = {}
  for (const p of all) if (mine.has(p.pid)) names[p.name] = (names[p.name] ?? 0) + 1
  return names
}
/** What the main process holds open, by kind. */
const handles = () => {
  const kinds = {}
  if (win) {
    const said = execFileSync(process.env.HANDLE_EXE, ['-accepteula', '-nobanner', '-s', '-p', String(seen.pid)], { encoding: 'utf8' })
    for (const [, kind, n] of said.matchAll(/^\s*(.+?)\s*:\s*(\d+)\s*$/gm)) kinds[kind] = Number(n)
  } else {
    for (const fd of readdirSync(`/proc/${seen.pid}/fd`)) {
      try {
        const kind = readlinkSync(`/proc/${seen.pid}/fd/${fd}`).replace(/\d{2,}/g, 'N').replace(/:\[.*/, '')
        kinds[kind] = (kinds[kind] ?? 0) + 1
      } catch {}
    }
    kinds.total = Object.values(kinds).reduce((a, b) => a + b, 0)
  }
  return kinds
}
const measure = async () => {
  await wait(4000)
  const memory = await seen.app.evaluate(async ({ ipcMain, app }) => {
    const v8 = process.getBuiltinModule('node:v8')
    v8.setFlagsFromString('--expose-gc')
    const gc = process.getBuiltinModule('node:vm').runInNewContext('gc')
    for (let i = 0; i < 4; i++) {
      gc()
      await new Promise((r) => setTimeout(r, 200))
    }
    const active = {}
    for (const kind of process.getActiveResourcesInfo()) active[kind] = (active[kind] ?? 0) + 1
    const listeners = {}
    for (const [name, on] of Object.entries({ ipcMain, app, process })) for (const e of on.eventNames()) listeners[`${name}.${String(e)}`] = on.listenerCount(e)
    return { heapKb: Math.round(process.memoryUsage().heapUsed / 1024), rssMb: Math.round(process.memoryUsage().rss / 1048576), active, listeners }
  })
  const cdp = await seen.page.context().newCDPSession(seen.page)
  await cdp.send('HeapProfiler.collectGarbage')
  const { usedSize } = await cdp.send('Runtime.getHeapUsage')
  const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
  await cdp.detach()
  return { handles: handles(), main: { heapKb: memory.heapKb, rssMb: memory.rssMb }, active: memory.active, listeners: memory.listeners, page: { heapKb: Math.round(usedSize / 1024), nodes, jsEventListeners }, processes: children() }
}

const far = win ? { kind: 'wsl', name: 'Ubuntu-24.04' } : { kind: 'ssh', name: 'dev-box' }
let made = 0
const shell = async (command = '') => {
  const sessionId = `s_churn${++made}`
  const said = await api('spawn', { sessionId, vendor: 'shell', cwd: work, command, cols: 80, rows: 24 })
  if (said && said.ok === false) throw new Error(JSON.stringify(said))
  return sessionId
}
const OPS = {
  idle: { each: () => wait(500) },
  terminals: { each: async () => {
    const id = await shell()
    await wait(300)
    await api('kill', id)
  } },
  watch: { each: async () => {
    if (!(await api('watchFolder', work))) throw new Error('not watched')
    writeFileSync(join(work, 'file1.txt'), String(Math.random()))
    await wait(100)
    await api('unwatchFolder', work)
  } },
  agents: { each: () => api('checkAgent', 'claude', command, true) },
  usage: { each: () => api('readUsage', { claude: command }, true) },
  breakdown: { each: async () => {
    await api('openUsageBreakdown')
    await until(async () => (await api('usageBreakdown', 0)) !== null, 5000, 'breakdown')
    await api('closeUsageBreakdown')
  } },
  chat: { before: () => wait(4000), each: async () => {
    await api('streamSend', 's_chat', 'hello', [])
    await wait(200)
  } },
  bots: { each: async () => {
    const said = await api('createBot', { name: `Bot ${++made}`, role: 'Looks after the docs', projects: [work], vendor: 'claude' })
    if (!said.ok) throw new Error(said.error)
    await wait(100)
    const gone = await api('removeBot', said.bot.id)
    if (!gone.ok) throw new Error(gone.error)
  } },
  settings: { each: async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.locator('.modal.settings').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.modal.settings').waitFor({ state: 'detached' })
  } },
  // The phone's page opened anew each time: a new way in through the relay.
  phone: { before: pair, each: async () => {
    await phone.reload()
    await phone.locator('.phone-session').first().waitFor()
    await until(async () => (await phone.locator('.phone-lost').count()) === 0, 15_000, 'the phone connected')
    await wait(150)
  } },
  // The computer's own way to the relay cut, and made again.
  phonecut: { before: pair, each: async () => {
    const n = relay.computers.length
    relay.computers.at(-1).cut()
    await until(() => relay.computers.length > n, 60_000, 'the relay again')
    await wait(200)
  } },
  // Another computer's tab opened and closed: this one measured, or (served) the one that serves it.
  tab: { before: () => otherComputer(false), each: openTab },
  served: { before: () => otherComputer(true), each: openTab },
  far: { before: async () => {
    const said = await api('connectMachine', far, true)
    if (!said.ok) throw new Error(JSON.stringify(said))
  }, each: async () => {
    const said = await api('machineFolders', far, '')
    if (said.problem) throw new Error(said.message)
    // The line goes: what this check itself started as ssh.
    const lines = win
      ? execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${appPid} and Name='wsl.exe'").ProcessId`], { encoding: 'utf8' }).trim().split(/\s+/)
      : readFileSync(pids, 'utf8').trim().split('\n')
    if (win && !lines[0]) throw new Error('no line to cut')
    for (const pid of lines) {
      try {
        process.kill(Number(pid))
      } catch {}
    }
    if (!win) writeFileSync(pids, '')
    await wait(200)
    const again = await api('connectMachine', far, false)
    if (!again.ok) throw new Error(JSON.stringify(again))
  } },
}
const guest = (js) => app.evaluate(({ webContents, session }, js) => {
  const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session !== session.fromPartition('persist:oyakata-browser'))
  if (!g) throw new Error('no page of another computer')
  return Promise.race([g.executeJavaScript(js, true), new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 5000))])
}, js)
const openDialog = async () => {
  await page.locator('.pane .tab-new').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
  await page.locator('dialog.other-computer').waitFor()
}
const listed = () => until(async () => (await guest("document.querySelectorAll('.phone-session').length")) > 0, 30_000, 'its sessions')
const closeTab = async () => {
  await page.locator('.web-tab').first().getByRole('button', { name: /^Close tab/ }).click()
  await until(() => app.evaluate(({ webContents, session }) => !webContents.getAllWebContents().some((w) => w.getType() === 'webview')), 15_000, 'its page gone')
}
async function openTab() {
  await openDialog()
  await page.locator('dialog.other-computer .other-computer-open').first().click()
  await listed()
  await closeTab()
}
async function otherComputer(measured) {
  const homeData = tempFolder()
  const port = 20000 + Math.floor(Math.random() * 20000)
  writeFileSync(join(homeData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true,
    sessions: [{ id: 's_docs', vendor: 'shell', cwd: work, title: 'Docs', createdAt: 2 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main', settings: { ...settings, mobile: true },
  }))
  home = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...env, OYAKATA_USER_DATA: homeData, OYAKATA_MOBILE_PORT: String(port), OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }) } })
  const homePage = await home.firstWindow()
  await homePage.waitForSelector('.sidebar', { timeout: 40_000 })
  await until(async () => (await fetch(`http://127.0.0.1:${port}`)).status === 200, 30_000, 'home serves')
  await openDialog()
  const dialog = page.locator('dialog.other-computer')
  await dialog.getByLabel('Link from the other computer').fill(`http://127.0.0.1:${port}/#pair=${(await homePage.evaluate(() => window.oyakata.mobilePair())).code}`)
  await dialog.getByRole('button', { name: 'Connect' }).click()
  await listed()
  await closeTab()
  if (measured) seen = { app: home, page: homePage, pid: await home.evaluate(() => process.pid) }
}
let phone
async function pair() {
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await modal.locator('[data-relay-state="connected"]').waitFor()
  await modal.getByRole('button', { name: 'Show a pairing code' }).click()
  const address = await modal.locator('.mobile-qr').getAttribute('data-text')
  await page.keyboard.press('Escape')
  const phoneData = tempFolder()
  writeFileSync(join(phoneData, 'main.cjs'), `const { app, BrowserWindow } = require('electron')
app.setPath('userData', ${JSON.stringify(join(phoneData, 'browser'))})
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
  w.once('ready-to-show', () => w.showInactive())
  void w.loadURL('about:blank')
})
`)
  phoneApp = await electron.launch({ executablePath: electronPath, args: [join(phoneData, 'main.cjs'), ...rootArgs] })
  phone = await phoneApp.firstWindow()
  await phone.goto(address)
  await phone.locator('.phone-session').first().waitFor()
}

let code = 0
try {
  await wait(5000)
  const { before, each } = OPS[op]
  await before?.()
  const run = async (n) => {
    const start = Date.now()
    for (let i = 0; i < n; i++) await each()
    return ((Date.now() - start) / 1000).toFixed(0)
  }
  // The first ones make what is made once.
  await run(Math.max(10, Math.floor(rounds / 5)))
  const at = [await measure()]
  for (const _ of [1, 2]) {
    const s = await run(rounds)
    at.push(await measure())
    console.log(`${op}: ${rounds} rounds in ${s} s`)
  }
  for (const part of Object.keys(at[0])) {
    for (const key of new Set(at.flatMap((a) => Object.keys(a[part])))) {
      const [a, b, c] = at.map((x) => x[part][key] ?? 0)
      const always = ['total', 'heapKb', 'rssMb', 'nodes', 'Total handles'].includes(key)
      if (always || a !== b || b !== c) console.log(`ROW ${op} ${part}.${key}: ${a} -> ${b} -> ${c}  (${b - a >= 0 ? '+' : ''}${b - a}, ${c - b >= 0 ? '+' : ''}${c - b})`)
    }
  }
} catch (e) {
  code = 1
  console.log(`FAILED ${op}: ${e.stack}`)
}
await phoneApp?.close()
if (home) await closeApp(home).catch(() => {})
await closeApp(app).catch(() => {})
process.exit(code)
