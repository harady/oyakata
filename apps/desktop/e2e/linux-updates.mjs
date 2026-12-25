// Run only on a machine made for the run, by .github/workflows/linux-distros.yml, as a user that is not
// root: an older published version is installed, and the app itself finds the newest one on GitHub,
// downloads it, and installs it when its Restart button is pressed, as for a person. The newer version must
// start again by itself, with the sessions still running, and a shell must answer.
//
//   FORM=deb APP_EXE=/opt/Oyakata/oyakata TO=0.2.3 node --experimental-strip-types e2e/linux-updates.mjs
//
// FORM is deb, rpm or appimage; APP_EXE the installed program, or the AppImage; TO the version to end at.
// PICTURES is a folder to save a picture of each step in.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { FORM: form, APP_EXE: older, TO: to, PICTURES: pictures, GITHUB_ACTIONS } = process.env
assert(GITHUB_ACTIONS === 'true', 'Installs over the system: only on a machine made for it')
assert(older && existsSync(older) && to, 'APP_EXE and TO are needed')
const data = join(homedir(), '.config', 'Oyakata')
const work = join(homedir(), 'sample')
assert(!existsSync(data), 'Expected a clean home')
for (const folder of [data, work, pictures]) if (folder) mkdirSync(folder, { recursive: true })
// Its updater takes no part in a run with OYAKATA_HIDDEN, so the app runs as it does for a person, on a virtual screen.
const env = { ...process.env, OYAKATA_LANGUAGE: 'en', DO_NOT_TRACK: '1' }
delete env.OYAKATA_HIDDEN

async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) if (await test()) return
  throw Error(reason)
}
const shoot = (page, name) => pictures ? page.screenshot({ path: join(pictures, `${form}-${name}.png`) }).catch(() => {}) : undefined

/** The version installed now, as the system names it; for an AppImage, as its file does. */
function installed() {
  const ask = (file, args) => spawnSyncHidden(file, args, { encoding: 'utf8' }).stdout.trim()
  if (form === 'deb') return ask('dpkg-query', ['-W', '-f=${Version}', ask('dpkg-query', ['-S', older]).split(':')[0]])
  if (form === 'rpm') return ask('rpm', ['-qf', '--qf', '%{VERSION}', older])
  return /\d+\.\d+\.\d+/.exec(program())?.[0]
}
const program = () => form === 'appimage' ? join(dirname(older), readdirSync(dirname(older)).find((name) => name.endsWith('.AppImage')) ?? basename(older)) : older

/** The app's main processes: its program, started with no --type. */
function running() {
  return readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).filter((pid) => {
    try {
      // Chromium writes its own line anew, with spaces between.
      const [file, ...args] = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split(/[\0 ]/)
      return /\/(opt\/Oyakata|\.mount_[^/]+)\/oyakata$/.test(file) && !args.some((arg) => /^--type=|\.[cm]?js$/.test(arg))
    } catch {
      return false
    }
  })
}

/** The session host, which keeps the sessions while the app is replaced. */
const host = () => spawnSyncHidden('pgrep', ['-f', '/oyakata-host '], { encoding: 'utf8' }).stdout.trim().split('\n')[0]

const listRunning = () => console.log('Running:', spawnSyncHidden('ps', ['-eo', 'pid,ppid,user,stat,wchan:20,args'], { encoding: 'utf8' }).stdout.split('\n').filter((line) => /yakata|Xvfb/.test(line)).map((line) => line.slice(0, 260)).join('\n'))

async function open() {
  const app = spawnHidden(program(), ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const out of [app.stdout, app.stderr]) out.on('data', (chunk) => { log = (log + chunk).slice(-65536) })
  const port = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  await until(port, 'The app did not open', 90).catch((error) => {
    console.log('Program said:', log.slice(-4000), app.exitCode, app.signalCode)
    listRunning()
    throw error
  })
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port())
  const context = browser.contexts()[0]
  let page
  await until(() => (page = context.pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
  page.setDefaultTimeout(30_000)
  await page.locator('.sidebar').waitFor()
  return { app, browser, page, log: () => log }
}

/** Types a line into the shell on show and waits for what it prints. */
async function shell(page, line, prints) {
  const rows = page.locator('.pane .xterm-rows').first()
  await rows.waitFor()
  await until(async () => /[>$#]\s*$/.test((await rows.innerText()).trimEnd()), 'The shell shows no prompt')
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
  await until(async () => (await rows.innerText()).includes(prints), `The shell did not print ${prints}: ${(await rows.innerText()).slice(-500)}`, 30)
}

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  settings: { trustedFolders: [work], updateChannel: 'latest' },
  sessions: [{ id: 's_shell', vendor: 'shell', title: 'Shell here', cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
}))

const from = installed()
assert(from && from !== to, `Expected an older version than ${to}: ${from}`)
console.log(`${form}: ${from}, to become ${to}`)
const first = await open()
try {
  await shell(first.page, "kept=before; echo set''-$kept", 'set-before')
  await first.page.evaluate(() => window.oyakata.checkForUpdates())
  let status
  await until(async () => (status = await first.page.evaluate(() => window.oyakata.updateStatus())).kind === 'ready', 'No update became ready', 240)
    .catch((error) => { throw Error(`${error.message}: ${JSON.stringify(status)}`) })
  assert.equal(status.version, to)
  console.log('PASS the newest version is found and downloaded')
  await shoot(first.page, '1-ready')
  const was = running()
  assert(was.length, 'The running app was not found among the processes')
  const keeps = await first.page.evaluate(() => window.oyakata.updateKeepsSessions())
  const hostWas = host()
  await first.page.getByRole('button', { name: `Update ${to} ready · Restart` }).click()
  await until(() => first.app.exitCode !== null || first.app.signalCode !== null, 'The app did not quit to update', 180)
  await until(() => installed() === to, `The version installed is ${installed()}`, 120)
  console.log('PASS the update is installed')
  await until(() => running().some((pid) => !was.includes(pid)), 'The new version did not start by itself', 60)
  console.log('PASS the new version starts by itself')
  // Long enough to see that it stays.
  await wait(8000)
  const now = running().filter((pid) => !was.includes(pid))
  assert(now.length, 'The new version did not stay')
  // Between two versions whose hosts differ too much, the app says before that it ends the sessions.
  if (keeps) {
    assert(hostWas && host() === hostWas, `The sessions were ended: host ${hostWas}, now ${host()}`)
    console.log('PASS the sessions run on through the update')
  } else console.log('The sessions are started again by this update, as the app says')
  // Asked to end so, the app ends its sessions too.
  for (const pid of now) process.kill(Number(pid), 'SIGTERM')
  await until(() => !running().length, 'The new version did not quit', 60)
} catch (error) {
  await shoot(first.page, 'failed')
  console.log('Program said:', first.log().slice(-4000))
  listRunning()
  throw error
} finally {
  await first.browser.close().catch(() => {})
}

const second = await open()
try {
  await shell(second.page, "echo answers''-now", 'answers-now')
  console.log('PASS a shell answers in the newer version')
  await shoot(second.page, '2-updated')
  await second.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await until(() => second.app.exitCode !== null || second.app.signalCode !== null, 'The app did not quit', 60)
} catch (error) {
  await shoot(second.page, 'failed-2')
  console.log('Program said:', second.log().slice(-4000))
  throw error
} finally {
  await second.browser.close().catch(() => {})
  if (second.app.exitCode === null) second.app.kill()
}
// The app that started by itself after the update too.
assert(!existsSync(join(data, 'telemetry-counts.json')), 'The app collected usage counts')
console.log(`All good: ${form}, ${from} to ${to}`)
process.exit(0)
