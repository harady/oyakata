// Run only on a fresh GitHub-hosted Windows runner (.github/workflows/windows-installed.yml).
// An older published version, with a program running in a shell, updates itself by its Restart button
// to the newest one (or to this branch, built into the folder CANDIDATE names), and is then uninstalled as it runs. Unlike windows-installed.mjs, the app uses its
// everyday folders here: its session host runs from %LOCALAPPDATA%\Oyakata, which a test run does not touch.
//
// The session host goes on with the program, unless the newest version says that hosts as old as that
// one must be replaced (HOST_RENEWAL in src/shared/hostRenewal.ts): then it is replaced once, and the
// shell starts anew. Which of the two is to happen is read from the sources of the two versions.
import assert from 'node:assert/strict'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, CANDIDATE: candidate, APPDATA, LOCALAPPDATA } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32' && root)
const data = join(APPDATA, 'Oyakata')
const installed = join(LOCALAPPDATA, 'Programs', 'oyakata')
const exe = join(installed, 'Oyakata.exe')
const work = join(root, 'example')
assert(!existsSync(installed) && !existsSync(data), 'Expected a clean runner')
mkdirSync(work)
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(oyakata_|node_|github_|gh_|actions_|runner_)/i.test(name)))
if (candidate) {
  const server = createServer((request, response) => {
    const name = basename(new URL(request.url, 'http://127.0.0.1').pathname)
    const file = join(candidate, name)
    if (!/^(latest\.yml|Oyakata-Setup-[\w.-]+)$/.test(name) || !existsSync(file)) return response.writeHead(404).end()
    response.writeHead(200, { 'content-length': statSync(file).size })
    createReadStream(file).pipe(response)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  env.OYAKATA_UPDATE_URL = `http://127.0.0.1:${server.address().port}/`
}
const run = (file, args) => spawnSyncHidden(file, args, { env, stdio: 'ignore', timeout: 120000 }).status
const ask = (script) => spawnSyncHidden('pwsh.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 60000 }).stdout.trim()
const version = () => ask(`(Get-Item -LiteralPath '${exe}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion`)
/** The app's processes and the program in its shell, each with its ID. */
const running = () => ask(`Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'Oyakata.exe', 'oyakata-host.exe', 'PING.EXE' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { "$($_.Name) $($_.ProcessId)" }`).split(/\r?\n/).filter(Boolean)
const idOf = (name) => running().find((line) => line.startsWith(`${name} `))
const runKey = () => ask("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'io.github.harady.oyakata'")
/** The number a version asks of a session host, from its sources; 0 for one from before there was one. */
const renewalIn = (source) => /export const HOST_RENEWAL = (\d+)/.exec(source)?.[1]
async function renewalOf(version) {
  const [, tag] = /^(\d+\.\d+\.\d+)/.exec(version) ?? []
  assert(tag, `Not a version: ${version}`)
  let reply
  // GitHub answers 503 now and then, and is asked again.
  for (const pause of [5, 20, 60, 0]) {
    reply = await fetch(`https://raw.githubusercontent.com/harady/oyakata/v${tag}/apps/desktop/src/shared/hostRenewal.ts`)
    if (reply.status < 500 || !pause) break
    await wait(pause * 1000)
  }
  if (reply.status === 404) return 0
  assert(reply.ok, `The sources of ${tag} could not be read (${reply.status})`)
  const number = renewalIn(await reply.text())
  assert(number, `${tag} has no HOST_RENEWAL`)
  return Number(number)
}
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
// A first start can open a hidden page (previous.html) that closes again on its own. Wait for the window's own page.
let page
await until(() => (page = browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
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
if (candidate) {
  const built = /^version: (\S+)/m.exec(readFileSync(join(candidate, 'latest.yml'), 'utf8'))?.[1]
  assert(built && after.startsWith(`${built}.`), `It updated to ${after}, not to the ${built} built here`)
}
const [was, asked] = [await renewalOf(before), candidate ? Number(renewalIn(readFileSync(new URL('../src/shared/hostRenewal.ts', import.meta.url), 'utf8'))) : await renewalOf(after)]
const replaced = was < asked
if (replaced) {
  const hosts = () => running().filter((line) => line.startsWith('oyakata-host.exe '))
  const [next] = hosts()
  assert(next && next !== host, `The session host was not replaced (${was} < ${asked})`)
  assert(!idOf('PING.EXE'), 'The program of the old shell is still there')
  await until(() => ask(`(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${next.split(' ')[1]}').Name`).split(/\r?\n/).some((name) => /^(pwsh|powershell|cmd)\.exe$/i.test(name)), 'The shell did not start anew')
  await wait(10000)
  assert.deepEqual(hosts(), [next], 'The session host was replaced more than once, or the old one is still there')
  assert.equal(readFileSync(join(data, 'logs', 'main.log'), 'utf8').split('Replaced a session host').length - 1, 1, 'The log does not say once that the session host was replaced')
} else {
  assert.equal(idOf('oyakata-host.exe'), host, 'The session host did not go on')
  assert.equal(idOf('PING.EXE'), program, 'The program in the shell did not go on')
}
// The updated app is started by the installer through the Windows shell, so it does not inherit this
// job's environment. The counts file is written as soon as collection starts: a test must not be counted.
assert(!existsSync(join(data, 'telemetry-counts.json')), 'The updated app collects usage counts')
console.log(`Updated from ${before} to ${after}; ${replaced ? `the session host was replaced once (${was} < ${asked}) and the shell started anew` : 'the shell and the program in it went on'}`)

// The uninstaller goes on in a copy of itself (Un_A.exe) and returns at once, so how it ended is asked of the copy.
const watcher = spawnHidden('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `'watching'; for ($i = 0; $i -lt 6000; $i++) { $copy = Get-Process -Name 'Un_*' -ErrorAction SilentlyContinue | Select-Object -First 1; if ($copy) { $null = $copy.Handle; $copy.WaitForExit(); "ended with $($copy.ExitCode) after $([int]($copy.ExitTime - $copy.StartTime).TotalMilliseconds) ms"; break }; Start-Sleep -Milliseconds 10 }`],
{ stdio: ['ignore', 'pipe', 'ignore'] })
let copy = ''
watcher.stdout.on('data', (chunk) => { copy += chunk })
await until(() => copy.includes('watching'), 'The uninstaller could not be watched')
/** What tells an uninstaller that gave up (all files and the entry are there) from one that could not remove a file. */
const aftermath = () => {
  const files = existsSync(installed) ? readdirSync(installed, { recursive: true }) : []
  const entry = ask("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -eq 'Oyakata').DisplayVersion")
  const processes = ask(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'Un_*' -or $_.ExecutablePath -like '${LOCALAPPDATA}\\*oyakata*' } | ForEach-Object { "$($_.Name) $($_.ProcessId) $($_.CommandLine)" }`)
  return [
    `The uninstaller's copy: ${copy.replace('watching', '').trim() || 'no end seen'}`,
    `In the list of installed apps: ${entry || 'no'}`,
    `Files left: ${files.length}${files.length ? ` (${files.slice(0, 20).join(', ')})` : ''}`,
    `Processes left: ${processes || 'none'}`,
  ].join('\n')
}
assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), ['/S']), 0, 'Uninstaller failed')
await until(() => !existsSync(exe) && running().length === 0, 'The app or what it ran is still there')
  .catch((error) => { throw Error(`${error.message}: ${[...(existsSync(exe) ? ['the program file'] : []), ...running()].join(', ')}\n${aftermath()}`) })
const left = { application: installed, updates: join(LOCALAPPDATA, 'oyakata-updater'), host: join(LOCALAPPDATA, 'Oyakata', 'host') }
// Up to 0.1.21 the empty folder the host's was in may stay.
if (after.localeCompare('0.1.21.0', 'en', { numeric: true }) > 0) left.hostParent = join(LOCALAPPDATA, 'Oyakata')
// The uninstaller can finish before the login entry and the folders are gone, so wait for them and name what stays.
const remaining = () => [...(runKey() ? ['Open at login'] : []), ...Object.entries(left).filter(([, path]) => existsSync(path)).map(([label]) => label)]
await until(() => remaining().length === 0, 'Left after uninstalling', 30).catch((error) => { throw Error(`${error.message}: ${remaining().join(', ')}\n${aftermath()}`) })
assert.equal(JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).sessions[0].title, 'Example')
console.log('Uninstalled as it ran: no process, program, update or login entry is left; the data is kept')
process.exit(0)
