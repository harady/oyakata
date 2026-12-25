// The app in /Applications, a released one, takes an update as Restart in the top bar does it, on a
// GitHub Mac only (.github/workflows/mac-updates.yml). The update comes from a server here that offers the
// files of TO under a higher number, so that TO can be a draft, and can be updated to itself.
//
// WAY says how the person comes to press Restart:
//   waited         the app found the update by itself, and it has been ready for a while
//   checked-again  the app looked again just before, and found the same update
//   newer-came     the app looked again just before, and found a newer one
import assert from 'node:assert/strict'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

// Up to this version a second look unpacks the update again, and Restart pressed in those seconds misses it.
const FAULT_UP_TO = '0.3.2'

const { FROM: from, TO: to, WAY: way, FILES: files, SHOTS: shots, GITHUB_ACTIONS } = process.env
assert(GITHUB_ACTIONS === 'true' && process.platform === 'darwin', 'Only on a GitHub Mac: it replaces the app in /Applications')
assert(['waited', 'checked-again', 'newer-came'].includes(way))
const bundle = '/Applications/Oyakata.app'
const exe = bundle + '/Contents/MacOS/Oyakata'
const data = join(homedir(), 'Library', 'Application Support', 'Oyakata')
const installerLog = join(homedir(), 'Library', 'Caches', 'io.github.harady.oyakata.ShipIt', 'ShipIt_stderr.log')
const work = join(homedir(), 'sample')
assert(!existsSync(data))
for (const folder of [data, work, shots]) mkdirSync(folder, { recursive: true })

const ask = (file, args) => spawnSyncHidden(file, args, { encoding: 'utf8' }).stdout.trim()
const version = () => ask('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', bundle + '/Contents/Info.plist'])
const processes = () => ask('/bin/ps', ['-axo', 'pid=,args=']).split('\n').map((line) => line.trim())
const pids = (test) => processes().filter((line) => test(line.slice(line.indexOf(' ') + 1))).map((line) => Number(line.split(' ')[0]))
// The app itself: not its helpers, nor the copy it starts to read the shell's environment.
const apps = () => pids((line) => line === exe || line.startsWith(exe + ' --remote-debugging-port='))
const hosts = () => pids((line) => line.includes('/host.js '))
const alive = (pid) => pids(() => true).includes(pid)
const picture = (name) => spawnSyncHidden('/usr/sbin/screencapture', ['-x', join(shots, name + '.png')])
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) if (await test()) return
  throw Error(reason)
}

// The app macOS opens again gets its environment from here, not from this check.
assert.equal(ask('/bin/launchctl', ['getenv', 'DO_NOT_TRACK']), '1', 'Usage counts are not off for the app that macOS opens again')

let offered = '98.0.0'
const server = createServer((request, response) => {
  const name = basename(new URL(request.url, 'http://127.0.0.1').pathname)
  if (name === 'latest-mac.yml') return response.end(readFileSync(join(files, name), 'utf8').replace(/^version: .*$/m, 'version: ' + offered))
  const file = join(files, name)
  if (name !== `Oyakata-${to}-arm64.zip`) return response.writeHead(404).end()
  response.writeHead(200, { 'content-length': statSync(file).size })
  createReadStream(file).pipe(response)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, settings: { trustedFolders: [work] },
  sessions: [{ id: 's_shell', vendor: 'shell', title: 'Shell here', cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }], activeWorkbenchId: 'wb_main',
}))
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|oyakata_|git_|node_|github_|gh_|actions_|runner_|npm_|pnpm_|from$|to$|way$|files$|shots$)/i.test(name)))
Object.assign(env, { DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en', SHELL: '/bin/zsh', OYAKATA_UPDATE_URL: `http://127.0.0.1:${server.address().port}/` })

async function update() {
  assert.equal(version(), from)
  const app = spawnHidden(exe, ['--remote-debugging-port=9301', '--remote-debugging-address=127.0.0.1'], { env, stdio: 'ignore' })
  let browser, page
  await until(async () => (browser = await chromium.connectOverCDP('http://127.0.0.1:9301').catch(() => null)), 'The app did not open', 90)
  await until(() => (page = browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'No window')
  page.setDefaultTimeout(60_000)
  const rows = page.locator('.pane .xterm-rows').first()
  await rows.waitFor()
  await until(async () => /[%>$#]\s*$/.test((await rows.innerText()).trimEnd()), 'The shell shows no prompt')
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type('echo $$ > shell.txt')
  await page.keyboard.press('Enter')
  const written = join(work, 'shell.txt')
  await until(() => existsSync(written) && readFileSync(written, 'utf8').trim(), 'The shell did not answer')
  const shell = Number(readFileSync(written, 'utf8'))

  const status = () => page.evaluate(() => window.oyakata.updateStatus())
  await until(async () => (await status()).kind === 'ready', 'No update became ready by itself', 180)
  // The installer waits for the app to quit once it has unpacked the update.
  await until(() => existsSync(installerLog) && readFileSync(installerLog, 'utf8').includes('install request'), 'macOS did not unpack the update')
  await wait(20_000)
  if (way !== 'waited') {
    if (way === 'newer-came') offered = '99.0.0'
    await page.evaluate(() => { void window.oyakata.checkForUpdates() })
    await wait(2000)
  }
  picture('1-ready')
  const before = { app: apps(), hosts: hosts(), bundle: statSync(bundle + '/Contents/Info.plist').ino }
  assert(before.hosts.length && alive(shell))
  assert(await page.evaluate(() => window.oyakata.updateKeepsSessions()), 'This version moves the sessions to a new host: say so in the check')
  console.log(new Date().toISOString(), 'Restart', JSON.stringify(before), 'shell', shell)
  await page.getByRole('button', { name: /^Update .* ready · Restart$/ }).click()
  await until(() => app.exitCode !== null || app.signalCode !== null, 'The app did not quit to update', 120)
  await until(() => statSync(bundle + '/Contents/Info.plist', { throwIfNoEntry: false })?.ino !== before.bundle && existsSync(exe), 'The update was not installed')
  await until(() => version() === to, 'The version installed is ' + version(), 20)
  await until(() => apps().length, 'The update was installed, but the app did not open again')
  const back = apps()
  await wait(10_000)
  assert.deepEqual(apps(), back, 'The app did not stay open')
  assert.deepEqual(hosts(), before.hosts, 'The sessions were ended')
  assert(alive(shell), 'The shell was ended')
  const signature = spawnSyncHidden('/usr/sbin/spctl', ['-a', '-vv', bundle], { encoding: 'utf8' }).stderr
  assert.match(signature, /accepted[\s\S]*Notarized Developer ID/)
}

const older = (a, b) => a.localeCompare(b, 'en', { numeric: true }) <= 0
let fault
try {
  await update()
} catch (error) { fault = error }
picture('2-after')
if (existsSync(installerLog)) console.log('--- the installer\n' + readFileSync(installerLog, 'utf8').split('\n').filter((line) => / ShipIt\[/.test(line)).join('\n'))
if (!fault) console.log(`PASS ${from} took the update, ${way}`)
else if (way !== 'waited' && older(from, FAULT_UP_TO)) console.log(`::warning::Known in ${from} (${way}), which is out already: ${fault.message}`)
else console.error(fault)
const counted = existsSync(join(data, 'telemetry-counts.json'))
console.log(counted ? 'FAIL the app collected usage counts' : 'PASS no usage counts were collected')
process.exit(counted || (fault && (way === 'waited' || !older(from, FAULT_UP_TO))) ? 1 : 0)
