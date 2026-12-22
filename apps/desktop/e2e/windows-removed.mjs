// Run only on a fresh GitHub-hosted Windows runner (.github/workflows/windows-installed.yml).
// An older published version, with a program running in a shell, updates itself by its Restart button
// to the newest one, and is then uninstalled as it runs. Unlike windows-installed.mjs, the app uses its
// everyday folders here: its session host runs from %LOCALAPPDATA%\Oyakata, which a test run does not touch.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, APPDATA, LOCALAPPDATA } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32' && root)
const data = join(APPDATA, 'Oyakata')
const installed = join(LOCALAPPDATA, 'Programs', 'oyakata')
const exe = join(installed, 'Oyakata.exe')
const work = join(root, 'example')
assert(!existsSync(installed) && !existsSync(data), 'Expected a clean runner')
mkdirSync(work)
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(oyakata_|node_|github_|gh_|actions_|runner_)/i.test(name)))
const run = (file, args) => spawnSyncHidden(file, args, { env, stdio: 'ignore', timeout: 120000 }).status
const ask = (script) => spawnSyncHidden('pwsh.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 60000 }).stdout.trim()
const version = () => ask(`(Get-Item -LiteralPath '${exe}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion`)
/** The app's processes and the program in its shell, each with its ID. */
const running = () => ask(`Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'Oyakata.exe', 'oyakata-host.exe', 'PING.EXE' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { "$($_.Name) $($_.ProcessId)" }`).split(/\r?\n/).filter(Boolean)
const idOf = (name) => running().find((line) => line.startsWith(`${name} `))
const runKey = () => ask("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'io.github.harady.oyakata'")
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(1000)) if (await test()) return
  throw Error(reason)
}

assert.equal(run(join(root, 'setup.exe'), ['/S']), 0, 'Silent installation failed')
const before = version()
mkdirSync(data)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  settings: { updateChannel: 'latest', trustedFolders: [work] },
  sessions: [{ id: 's_1', vendor: 'shell', title: 'Example', cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_1' } }],
  activeWorkbenchId: 'wb_main',
}))
spawnHidden(exe, ['--remote-debugging-port=9222', '--remote-debugging-address=127.0.0.1'], { env, stdio: 'ignore', detached: true }).unref()
let browser = null
await until(async () => !!(browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => null)), 'The installed app did not open')
const page = browser.contexts()[0].pages()[0] ?? await browser.contexts()[0].waitForEvent('page')
await page.locator('.pane .xterm').first().waitFor()
await until(async () => />\s*$/.test(await page.locator('.pane .xterm-rows').first().innerText()), 'The shell shows no prompt')
await page.locator('.pane .xterm').first().click()
await page.keyboard.type('ping -t 127.0.0.1')
await page.keyboard.press('Enter')
assert.equal(await page.evaluate(() => window.oyakata.setOpenAtLogin(true)), true, 'Open at login was not turned on')
await until(() => idOf('PING.EXE') && runKey(), 'The program did not start in the shell')
await until(async () => (await page.evaluate(() => window.oyakata.updateStatus())).kind === 'ready', 'No newer version was offered', 240)
const [app, host, program] = ['Oyakata.exe', 'oyakata-host.exe', 'PING.EXE'].map(idOf)
assert(app && host && program)
await page.getByRole('button', { name: /Restart/ }).click()
await until(() => version() && version() !== before && idOf('Oyakata.exe') && idOf('Oyakata.exe') !== app, 'The update was not installed', 120)
await wait(15000)
const after = version()
assert.equal(idOf('oyakata-host.exe'), host, 'The session host did not go on')
assert.equal(idOf('PING.EXE'), program, 'The program in the shell did not go on')
// The updated app is started by the installer through the Windows shell, so it does not inherit this
// job's environment. The counts file is written as soon as collection starts: a test must not be counted.
assert(!existsSync(join(data, 'telemetry-counts.json')), 'The updated app collects usage counts')
console.log(`Updated from ${before} to ${after}; the shell and the program in it went on`)

assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), ['/S']), 0, 'Uninstaller failed')
await until(() => !existsSync(exe) && running().length === 0, 'The app or what it ran is still there')
const left = { application: installed, updates: join(LOCALAPPDATA, 'oyakata-updater'), host: join(LOCALAPPDATA, 'Oyakata', 'host') }
// Up to 0.1.21 the empty folder the host's was in may stay.
if (after.localeCompare('0.1.21.0', 'en', { numeric: true }) > 0) left.hostParent = join(LOCALAPPDATA, 'Oyakata')
// The uninstaller can finish before the login entry and the folders are gone, so wait for them and name what stays.
const remaining = () => [...(runKey() ? ['Open at login'] : []), ...Object.entries(left).filter(([, path]) => existsSync(path)).map(([label]) => label)]
await until(() => remaining().length === 0, 'Left after uninstalling', 30).catch((error) => { throw Error(`${error.message}: ${remaining().join(', ')}`) })
assert.equal(JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).sessions[0].title, 'Example')
console.log('Uninstalled as it ran: no process, program, update or login entry is left; the data is kept')
process.exit(0)
