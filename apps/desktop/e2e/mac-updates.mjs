// A trial, not a check: on a Mac, the published version in /Applications finds the newest one on GitHub,
// downloads it, and becomes it when Restart is pressed. WAY is the version to end at.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { APP_EXE: exe, WAY: to, CHECK_ROOT: root, GITHUB_ACTIONS } = process.env
assert(GITHUB_ACTIONS === 'true' && process.platform === 'darwin' && exe && to)
const data = join(homedir(), 'Library', 'Application Support', 'Oyakata')
const work = join(homedir(), 'sample')
assert(!existsSync(data))
mkdirSync(data, { recursive: true }); mkdirSync(work); mkdirSync(join(root, 'shots'), { recursive: true })
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|oyakata_|git_|node_|github_|gh_|actions_|runner_|npm_|pnpm_|app_|way$|version$|agent$)/i.test(name)))
Object.assign(env, { DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en', SHELL: '/bin/zsh' })
const ask = (file, args) => spawnSyncHidden(file, args, { encoding: 'utf8' }).stdout.trim()
const installed = () => ask('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '/Applications/Oyakata.app/Contents/Info.plist'])
const processes = () => ask('/bin/ps', ['-axo', 'pid=,args=']).split('\n').map((line) => line.trim())
const running = () => processes().filter((line) => /^\d+ \/Applications\/Oyakata\.app\/Contents\/MacOS\/Oyakata( |$)/.test(line) && !line.includes('--type=') && !/\.js( |$)/.test(line)).map((line) => line.split(' ')[0])
const hosts = () => processes().filter((line) => /host\.js/.test(line)).map((line) => line.split(' ')[0]).join(' ')
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) if (await test()) return
  throw Error(reason)
}
async function open(port) {
  const app = spawnHidden(exe, ['--remote-debugging-port=' + port, '--remote-debugging-address=127.0.0.1'], { env, stdio: 'ignore' })
  let browser, page
  await until(async () => (browser = await chromium.connectOverCDP('http://127.0.0.1:' + port).catch(() => null)), 'The app did not open', 90)
  await until(() => (page = browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'No window')
  page.setDefaultTimeout(30000)
  await page.locator('.sidebar').waitFor()
  return { app, browser, page }
}
async function shell(page, line, prints) {
  const rows = page.locator('.pane .xterm-rows').first()
  await rows.waitFor()
  await until(async () => /[%>$#]\s*$/.test((await rows.innerText()).trimEnd()), 'The shell shows no prompt')
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
  await until(async () => (await rows.innerText()).includes(prints), 'The shell did not print ' + prints + ': ' + (await rows.innerText()).slice(-500), 30)
}
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, settings: { trustedFolders: [work], updateChannel: 'latest' },
  sessions: [{ id: 's_shell', vendor: 'shell', title: 'Shell here', cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }], activeWorkbenchId: 'wb_main',
}))
const from = installed()
assert.notEqual(from, to)
console.log(from, 'to become', to)
const first = await open(9301)
await shell(first.page, "kept=before; echo $$ $kept > before.txt; echo set''-$kept", 'set-before')
await first.page.evaluate(() => window.oyakata.checkForUpdates())
let status
await until(async () => (status = await first.page.evaluate(() => window.oyakata.updateStatus())).kind === 'ready', 'not ready', 300).catch(() => { throw Error('No update became ready: ' + JSON.stringify(status)) })
assert.equal(status.version, to)
console.log('PASS the newest version is found and downloaded')
await first.page.screenshot({ path: join(root, 'shots', '1-ready.png') })
const was = running(), hostWas = hosts(), keeps = await first.page.evaluate(() => window.oyakata.updateKeepsSessions())
console.log('running', was, 'host', hostWas, 'keeps sessions:', keeps)
await first.page.getByRole('button', { name: 'Update ' + to + ' ready · Restart' }).click()
await until(() => first.app.exitCode !== null || first.app.signalCode !== null, 'The app did not quit to update', 180)
await until(() => installed() === to, 'The version installed is ' + installed(), 180).catch((e) => { console.log(processes().filter((l) => /yakata|ShipIt/.test(l)).join('\n')); throw e })
console.log('PASS the update is installed')
await until(() => running().some((pid) => !was.includes(pid)), 'The new version did not start by itself', 90)
await wait(10000)
const now = running().filter((pid) => !was.includes(pid))
assert(now.length, 'The new version did not stay')
console.log('PASS the new version starts by itself and stays')
if (keeps) { assert(hostWas && hosts() === hostWas, 'The sessions were ended: ' + hostWas + ' now ' + hosts()); console.log('PASS the sessions run on') }
console.log('signature:', spawnSyncHidden('/usr/sbin/spctl', ['-a', '-vv', '/Applications/Oyakata.app'], { encoding: 'utf8' }).stderr.trim())
// Typed as a person would, into the window that came back by itself: nothing is closed or attached to in between.
const script = (...lines) => { const r = spawnSyncHidden('/usr/bin/osascript', lines.flatMap((line) => ['-e', line]), { encoding: 'utf8' }); return (r.stdout + r.stderr).trim() }
const picture = (name) => spawnSyncHidden('/usr/sbin/screencapture', ['-x', join(root, 'shots', name + '.png')])
const process1 = `first process whose unix id is ${now[0]}`
console.log('window:', script(`tell application "System Events" to tell (${process1})`, 'set frontmost to true', 'delay 2', 'return {position of window 1, size of window 1}', 'end tell'))
picture('2-back')
const after = join(work, 'after.txt')
for (let i = 1; i <= 3 && !existsSync(after); i++) {
  console.log('typed', i, script(`tell application "System Events" to tell (${process1})`, 'set frontmost to true', 'set {x, y} to position of window 1', 'set {w, h} to size of window 1', 'click at {x + (w * 0.6) as integer, y + (h * 0.5) as integer}', 'delay 1', `keystroke "echo $$ $kept > after.txt; echo still-$kept"`, 'delay 1', 'key code 36', 'end tell'))
  await wait(5000)
  picture('3-typed-' + i)
}
assert(existsSync(after), 'Nothing typed reached the shell')
const [was1, now1] = ['before.txt', 'after.txt'].map((name) => readFileSync(join(work, name), 'utf8').trim())
console.log('before:', was1, 'after:', now1)
assert.equal(now1, was1)
assert(/^\d+ before$/.test(now1))
assert.deepEqual(running().filter((pid) => !was.includes(pid)), now, 'The app was started again in between')
console.log('PASS the same shell takes what is typed after the update')
process.exit(0)
