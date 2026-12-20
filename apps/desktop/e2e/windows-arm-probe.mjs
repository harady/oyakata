// Run only on a fresh GitHub-hosted Windows runner (.github/workflows/windows-arm-probe.yml).
// Reports where time goes on the published installer: which program files are x64 or arm64, how long the
// app, a shell and the Codex stand-in each take to start, and whether a shell outlives closing the app.
import assert from 'node:assert/strict'
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, SystemRoot, LOCALAPPDATA, OYAKATA_USER_DATA: data } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32' && root && data)
const installed = join(LOCALAPPDATA, 'Programs', 'oyakata')
const exe = join(installed, 'Oyakata.exe')
const sample = join(root, 'sample')
const state = join(data, 'state.json')
const probeLog = join(root, 'stand-in-times.txt')
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const env = { ...process.env }
for (const key of Object.keys(env)) if (/^(path$|git_|github_|gh_|node_|actions_|runner_)/i.test(key)) delete env[key]
env.PATH = [join(SystemRoot, 'System32'), join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), SystemRoot].join(';')
env.CODEX_HOME = join(root, 'codex')
env.PROBE_LOG = probeLog
const options = { cwd: root, env, stdio: 'ignore' }
log('runner', process.arch, 'node', process.version)

function machine(file) {
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(4096)
    readSync(fd, head, 0, 4096, 0)
    if (head.readUInt16LE(0) !== 0x5a4d) return 'not-pe'
    const at = head.readUInt32LE(0x3c)
    const m = at + 4 < 4090 ? head.readUInt16LE(at + 4) : -1
    return { 0x8664: 'x64', 0xaa64: 'arm64', 0x14c: 'x86' }[m] ?? '0x' + m.toString(16)
  } finally { closeSync(fd) }
}
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(exe|dll|node)$/i.test(name)) out.push(p)
  }
  return out
}

assert.equal(spawnSyncHidden(join(root, 'setup.exe'), ['/S'], { ...options, timeout: 120000 }).status, 0, 'Silent installation failed')
const files = walk(installed)
const counts = {}
for (const f of files) {
  const m = machine(f)
  counts[m] = (counts[m] ?? 0) + 1
  if (/(Oyakata|oyakata-host|Uninstall Oyakata)\.exe$/i.test(f) || /(pty|conpty|conout|winpty)[^\\]*\.(node|exe|dll)$/i.test(f) || /\.node$/i.test(f)) log('machine', m, f.slice(installed.length + 1))
}
log('all program files by machine', JSON.stringify(counts))
for (const p of ['System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'System32\\cmd.exe']) log('machine', machine(join(SystemRoot, p)), p)

// Baseline: the stand-in with no app, cold and warm.
const ps = join(import.meta.dirname, 'windows-chat.ps1')
for (const label of ['cold', 'warm']) {
  const t = Date.now()
  spawnSyncHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', ps, '--version'], { ...options, timeout: 120000 })
  log('baseline: stand-in --version,', label, Date.now() - t, 'ms')
}

// A copy of the stand-in that writes a time stamp at its start and at every request.
let source = readFileSync(ps, 'utf8')
const mark = "function Mark($m) { Add-Content -LiteralPath $env:PROBE_LOG -Value ('{0} {1}' -f [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(), $m) }\r\nMark ('start ' + ($args -join ' '))\r\n"
source = source.replace('$ErrorActionPreference', mark + '$ErrorActionPreference').replace('function Write-Frame', 'Mark \'after-get-command\'\r\nfunction Write-Frame').replace('while ($null -ne', 'Mark \'before-loop\'\r\nwhile ($null -ne').replace('$request = $line | ConvertFrom-Json', '$request = $line | ConvertFrom-Json; Mark (\'request \' + $request.method)')
const timed = join(root, 'timed-chat.ps1')
writeFileSync(timed, source)

async function until(test, reason, seconds = 120) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) if (await test()) return
  throw Error(reason)
}
const configure = (extra) => writeFileSync(state, JSON.stringify({
  version: 2, chosenPermissions: true,
  settings: { commands: { codex: 'powershell.exe -NoProfile -NonInteractive -File "' + timed + '"' }, trustedFolders: [sample] },
  sessions: [{ id: 's_sample', vendor: 'shell', title: 'Example', cwd: sample, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_sample' } }],
  activeWorkbenchId: 'wb_main', ...extra,
}))
const hostsRunning = () => spawnSyncHidden('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*\\host\\*' -or $_.Name -like 'oyakata-host*' } | ForEach-Object { \"$($_.Name):$($_.ProcessId)\" }"], { ...options, stdio: 'pipe', encoding: 'utf8' }).stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)

async function open() {
  const t0 = Date.now()
  const app = spawnHidden(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { ...options, stdio: ['ignore', 'ignore', 'pipe'] })
  let out = ''
  app.stderr.on('data', c => { out = (out + c).slice(-16384) })
  const port = () => out.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  await until(port, 'The installed app did not open')
  log('app: debug port', Date.now() - t0, 'ms after start')
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port())
  const context = browser.contexts()[0]
  const page = context.pages()[0] ?? await context.waitForEvent('page')
  page.setDefaultTimeout(60000)
  await page.locator('.sidebar').waitFor()
  log('app: sidebar', Date.now() - t0, 'ms after start')
  return { app, browser, page, t0 }
}
const screen = (page) => page.locator('.pane .xterm-rows').first().innerText()
async function quit({ app, browser, page }) {
  await page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await until(() => app.exitCode !== null, 'App did not quit', 60).catch(() => app.kill())
  await browser.close().catch(() => {})
}

mkdirSync(sample, { recursive: true })
mkdirSync(data, { recursive: true })
try {
  // 1. A shell in the first window, and a variable that only that shell knows.
  configure({})
  let a = await open()
  await a.page.locator('.pane .xterm').first().waitFor()
  log('shell: terminal shown', Date.now() - a.t0, 'ms after start')
  await until(async () => />\s*$/.test(await screen(a.page)), 'The shell shows no prompt')
  log('shell: prompt', Date.now() - a.t0, 'ms after start')
  await a.page.locator('.pane .xterm').first().click()
  await a.page.keyboard.type('$env:KEPT=\'same-shell\'; "pid=$PID"')
  await a.page.keyboard.press('Enter')
  await until(async () => /pid=\d+/.test(await screen(a.page)), 'The shell did not answer')
  const pid1 = (await screen(a.page)).match(/pid=(\d+)/)[1]
  const hosts1 = hostsRunning()
  log('shell pid', pid1, 'hosts', hosts1.join(','))
  for (const f of existsSync(join(data, 'host')) ? walk(join(data, 'host')) : []) log('host file', machine(f), f.slice(data.length + 1))

  // 3. Close the app. Does the shell go on, and is it the same one after opening again?
  await quit(a)
  await wait(2000)
  const hosts2 = hostsRunning()
  log('after closing the app: hosts', hosts2.join(',') || 'none')
  a = await open()
  try {
    await a.page.locator('.pane .xterm').first().waitFor({ timeout: 20000 })
    await until(async () => (await screen(a.page)).length > 0, 'No terminal text')
    log('shell after reopening: terminal text', Date.now() - a.t0, 'ms after start')
    const kept = await until(async () => /pid=\d+/.test(await screen(a.page)), 'Earlier output not shown again', 20).then(() => true, () => false)
    await a.page.locator('.pane .xterm').first().click()
    await a.page.keyboard.type('"again=$env:KEPT pid=$PID"')
    await a.page.keyboard.press('Enter')
    await until(async () => /again=\S* pid=\d+/.test(await screen(a.page)), 'The shell did not answer after reopening', 60)
    const after = (await screen(a.page)).match(/again=(\S*) pid=(\d+)/)
    log('earlier output shown again:', kept)
    log('same shell after reopening:', after[2] === pid1, 'pid', after[2], 'variable kept:', after[1] === 'same-shell', 'hosts', hostsRunning().join(','))
  } catch (e) {
    log('shell after reopening: not shown;', String(e.message).split('\n')[0])
    log('pane text:', JSON.stringify((await a.page.locator('.pane').first().innerText()).slice(0, 600)))
    log('hosts', hostsRunning().join(','))
  }
  // 2. The first answer of a chat, with the time of each step.
  await a.page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const form = a.page.locator('.new-page')
  await form.getByRole('radio', { name: /^Codex/ }).click()
  await form.locator('.pick-item[title]', { hasText: 'sample' }).click()
  await form.locator('textarea').fill('Say hello')
  const clicked = Date.now()
  await form.getByRole('button', { name: /Start chat/ }).click()
  log('chat: Start chat clicked')
  await a.page.getByText('Hello from the sample chat!', { exact: true }).first().waitFor({ timeout: 120000 }).catch(async e => { console.log('probe log', existsSync(probeLog) ? readFileSync(probeLog, 'utf8') : 'none'); console.log('page', JSON.stringify((await a.page.locator('body').innerText()).slice(0, 800))); throw e })
  const answered = Date.now()
  log('chat: answer shown', answered - clicked, 'ms after the click')
  for (const line of existsSync(probeLog) ? readFileSync(probeLog, 'utf8').trim().split(/\r?\n/) : []) {
    const [ms, ...rest] = line.split(' ')
    log('stand-in:', rest.join(' '), Number(ms) - clicked, 'ms after the click')
  }

  await quit(a)
} finally {
  const remove = join(installed, 'Uninstall Oyakata.exe')
  if (existsSync(remove)) spawnSyncHidden(remove, ['/S'], { ...options, timeout: 120000 })
}
