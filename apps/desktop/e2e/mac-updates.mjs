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
// What the system's installer wrote, and when each process of the app came and went.
const seen = new Map()
const tell = () => {
  for (const line of processes().filter((one) => /yakata|ShipIt/.test(one) && !/--type=|mac-updates/.test(one))) if (!seen.has(line)) seen.set(line, new Date().toISOString())
}
const watching = setInterval(tell, 500)
process.on('exit', () => {
  clearInterval(watching)
  console.log('--- processes, first seen'); for (const [line, at] of seen) console.log(at, line.slice(0, 160))
  const cache = join(homedir(), 'Library', 'Caches', 'io.github.harady.oyakata.ShipIt')
  for (const file of [join(cache, 'ShipIt_stderr.log'), join(cache, 'ShipIt_stdout.log'), join(data, 'logs', 'main.log')]) if (existsSync(file)) console.log('--- ' + file.split('/').at(-1) + '\n' + readFileSync(file, 'utf8').slice(-5000))
  console.log('--- end')
})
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
const picture = (name) => spawnSyncHidden('/usr/sbin/screencapture', ['-x', join(root, 'shots', name + '.png')])
// As a person would, with the system's own mouse and keyboard. The first try presses nothing, only types.
async function typeAsPerson(pid, name) {
  const file = join(work, name + '.txt')
  for (let i = 1; i <= 4 && !existsSync(file); i++) {
    const r = spawnSyncHidden('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `
      ObjC.import('CoreGraphics')
      const events = Application('System Events')
      const one = events.processes.whose({ unixId: ${pid} })[0]
      one.frontmost = true
      delay(1)
      const [x, y] = one.windows[0].position(), [w, h] = one.windows[0].size()
      if (${i} > 1) {
        const at = $.CGPointMake(x + w * 0.6, y + h * 0.5)
        for (const kind of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
          $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), kind, at, $.kCGMouseButtonLeft))
          delay(0.2)
        }
      }
      delay(1)
      events.keystroke('echo $$ $kept > ${name}.txt')
      delay(1)
      events.keyCode(36)
      JSON.stringify({ front: events.processes.whose({ frontmost: true })[0].name(), window: [x, y, w, h] })
    `], { encoding: 'utf8' })
    await wait(4000)
    console.log(name, 'try', i, i > 1 ? 'pressed first' : 'only typed', (r.stdout + r.stderr).trim())
    picture(name + '-' + i)
  }
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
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
const typedBefore = await typeAsPerson(running()[0], 'control')
// wait: ready by itself, pressed 25 s later. recheck: a check in between, then pressed at once. atonce: pressed as soon as it is offered.
const kind = process.env.AGENT
assert(['wait', 'recheck', 'atonce', 'fiveminutes', 'later'].includes(kind))
let status
await until(async () => (status = await first.page.evaluate(() => window.oyakata.updateStatus())).kind === 'ready', 'not ready', 300).catch(() => { throw Error('No update became ready: ' + JSON.stringify(status)) })
assert.equal(status.version, to)
console.log('PASS the newest version is found and downloaded')
if (kind !== 'atonce') await wait(kind === 'fiveminutes' ? 310000 : 25000)
if (kind === 'recheck' || kind === 'later') await first.page.evaluate(() => { void window.oyakata.checkForUpdates() }).then(() => wait(kind === 'later' ? 60000 : 2000))
console.log(kind, 'pressed at', new Date().toISOString())
const was = running(), hostWas = hosts(), keeps = await first.page.evaluate(() => window.oyakata.updateKeepsSessions())
console.log('running', was, 'host', hostWas, 'keeps sessions:', keeps)
await first.page.getByRole('button', { name: 'Update ' + to + ' ready · Restart' }).click()
await until(() => first.app.exitCode !== null || first.app.signalCode !== null, 'The app did not quit to update', 180)
const took = Date.now()
const done = await until(() => installed() === to, '', 60).then(() => true, () => false)
console.log('RESULT', kind, done ? 'installed after ' + Math.round((Date.now() - took) / 1000) + ' s' : 'NOT installed after 60 s; host ' + (hosts() === hostWas ? 'the same' : 'another'))
if (!done) {
  // What a person would do next: close it. Does the update go in then, and does the app open?
  picture('not-installed')
  const back = running()
  console.log('running again:', back)
  // The button is offered again: pressed again with the system's mouse, where the picture shows it.
  console.log('pressed again', spawnSyncHidden('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `
    ObjC.import('CoreGraphics')
    const one = Application('System Events').processes.whose({ unixId: ${back[0]} })[0]
    one.frontmost = true
    delay(1)
    const [x, y] = one.windows[0].position()
    const at = $.CGPointMake(x + 324, y + 18)
    for (const kind of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), kind, at, $.kCGMouseButtonLeft)); delay(0.2) }
    'at ' + (x + 324) + ',' + (y + 18)
  `], { encoding: 'utf8' }).stdout.trim())
  if (await until(() => installed() === to, '', 60).then(() => true, () => false)) {
    await wait(15000)
    const again = running()
    console.log('RESULT', kind, 'after pressing Restart again: installed,', again.length && again.join() !== back.join() ? 'and it opened by itself' : 'but it is not open', '; host', hosts() === hostWas ? 'the same' : 'another')
    picture('pressed-again')
    process.exit(1)
  }
  console.log('RESULT', kind, 'after pressing Restart again: not installed')
  picture('pressed-again')
  for (const pid of running()) process.kill(Number(pid), 'SIGTERM')
  const then = await until(() => installed() === to, '', 90).then(() => true, () => false)
  console.log('RESULT', kind, 'after closing it once:', then ? 'installed' : 'still ' + installed())
  if (!running().length) { spawnSyncHidden('/usr/bin/open', ['-a', '/Applications/Oyakata.app']); await wait(15000) }
  console.log('RESULT', kind, 'opened again:', running().length ? 'runs, version ' + installed() : 'does not run')
  picture('opened-again')
  process.exit(1)
}
console.log('PASS the update is installed')
const itself = await until(() => running().some((pid) => !was.includes(pid)), '', 60).then(() => true, () => false)
if (!itself) {
  console.log('RESULT', kind, 'nothing opened; host', hosts() === hostWas ? 'the same' : 'another')
  spawnSyncHidden('/usr/bin/open', ['-a', '/Applications/Oyakata.app'])
  await until(() => running().length, 'It did not open by hand', 30)
  await wait(10000)
  const typed = await typeAsPerson(running()[0], 'after')
  console.log('RESULT', kind, 'opened by hand: version', installed(), '; host', hosts() === hostWas ? 'the same' : 'another', '; shell before', typedBefore, 'after', typed)
  process.exit(1)
}
await wait(10000)
const now = running().filter((pid) => !was.includes(pid))
assert(now.length, 'The new version did not stay')
console.log('PASS the new version starts by itself and stays')
if (keeps) { assert(hostWas && hosts() === hostWas, 'The sessions were ended: ' + hostWas + ' now ' + hosts()); console.log('PASS the sessions run on') }
console.log('signature:', spawnSyncHidden('/usr/sbin/spctl', ['-a', '-vv', '/Applications/Oyakata.app'], { encoding: 'utf8' }).stderr.trim())
// Nothing is closed or attached to between the update and the typing.
const typedAfter = await typeAsPerson(now[0], 'after')
assert.deepEqual(running().filter((pid) => !was.includes(pid)), now, 'The app was started again in between')
console.log('before the update:', typedBefore, '| after it:', typedAfter)
assert(typedBefore, 'Typing did not work before the update either: the way of typing is at fault')
assert(typedAfter, 'Nothing typed reached the shell after the update')
assert(/^\d+ before$/.test(typedAfter))
assert.equal(typedAfter, typedBefore)
console.log('PASS the same shell takes what is typed after the update')
process.exit(0)
