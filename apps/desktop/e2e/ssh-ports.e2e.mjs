// End-to-end check of a page served on a machine reached over SSH: its link in a terminal there
// opens here, through a port of this computer that leads to it, only once it is clicked, and that
// port goes with the app, ended or crashed. Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config (see the
// `ssh` job in .github/workflows/screen-checks.yml). So the page's own port is always taken here,
// and another one leads to it. A `LocalForward` of that host is taken too, by this check: each
// connection finds it in use. Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-ports.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { questionsOf } from './dialogs.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const host = process.platform === 'win32' ? process.argv[2] || null : null
if (!host) {
  console.log('skipped: no host of ~/.ssh/config named')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const ssh = (...args) => execFileSync('ssh', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const home = ssh('-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from('$env:USERPROFILE', 'utf16le').toString('base64')).trim()

const listen = (port, address, answer) => new Promise((done, fail) => {
  const server = createServer(answer).once('error', fail).listen(port, address, () => done(server.address().port))
})
const says = (words) => (_req, res) => res.setHeader('connection', 'close').end(words)
const page1 = await listen(0, '::1', says('page one, at ::1 only'))
const page2 = await listen(0, '127.0.0.1', says('page two, at 127.0.0.1 only'))
const own = Number(/^localforward (?:\S*[:\]])?(\d+) /m.exec(ssh('-G', host))?.[1])
if (own) await listen(own, '127.0.0.1', (_req, res) => res.end('another program'))

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_win', vendor: 'shell', cwd: `ssh://${host}/${home.replace(/\\/g, '/')}`, title: 'On Windows', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_win' } }],
  activeWorkbenchId: 'wb_main',
  settings: { browserLinksInApp: true },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const answers = (port) => new Promise((done) => {
  const probe = connect(port, '127.0.0.1', () => { probe.destroy(); done(true) })
  probe.on('error', () => done(false))
})
/** Where this computer listens at a port, as netstat says. */
const listening = (port) => execFileSync('netstat', ['-an'], { encoding: 'utf8', windowsHide: true }).split('\n')
  .map((line) => line.trim().split(/\s+/)).filter(([kind, at, from]) => kind === 'TCP' && at.endsWith(`:${port}`) && /:0$/.test(from)).map(([, at]) => at)
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' } })

let app
let page
const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
/** A page opens as a tab over the terminal: back to that. */
const toTerminal = async () => {
  await page.getByRole('tab', { name: /On Windows/ }).first().click()
  await page.locator('.pane .xterm').first().waitFor()
}
const open = async () => {
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  return until(() => toTerminal().then(() => true), 60_000)
}
/** Prints a link there, points at it, and answers where it is and what the hint says. */
const print = async (mark, address) => {
  await toTerminal()
  await page.locator('.pane .xterm').first().click()
  // The line typed holds the mark and the address apart: only the one printed is found.
  await page.keyboard.type(`'{0} {1}' -f '${mark}','${address}'`)
  await page.keyboard.press('Enter')
  const line = page.locator('.pane .xterm-rows > div', { hasText: new RegExp(`${mark}\\shttp`) }).last()
  await line.waitFor({ timeout: 30_000 })
  const at = await line.evaluate((el) => {
    const start = el.textContent.indexOf('http') + 3
    const cursor = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = cursor.nextNode(), before = 0; node; before += node.length, node = cursor.nextNode()) {
      if (before + node.length <= start) continue
      const range = document.createRange()
      range.setStart(node, start - before)
      range.setEnd(node, start - before + 1)
      const box = range.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    return null
  })
  await page.mouse.move(at.x, at.y)
  const hint = () => page.locator('.pane .term-host').first().getAttribute('title')
  await until(async () => (await hint())?.includes(address), 5_000)
  return { ...at, hint: await hint() }
}
const click = async (at) => {
  await page.keyboard.down('Control')
  await page.mouse.click(at.x, at.y)
  await page.keyboard.up('Control')
}
/** The page of the app's browser that says `words`, once there is one: its address. */
const shown = async (words) => {
  let found = null
  await until(async () => (found = await app.evaluate(async ({ webContents }, wanted) => {
    for (const guest of webContents.getAllWebContents().filter((w) => w.getType() === 'webview')) {
      if ((await guest.executeJavaScript('document.body.innerText')).includes(wanted)) return guest.getURL()
    }
    return null
  }, words)), 60_000)
  return found
}
const state = async () => `${(await text()).slice(-300)} | ${JSON.stringify(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))}`

// A dialog says why a port could not be made.
const told = async () => (await questionsOf(page).asked()).map((q) => (typeof q === 'string' ? q : JSON.stringify(q))).join(' / ')
/** The processes an app ended from outside left, and who has a connection by `port`. */
const left = (main, port) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
  `Get-CimInstance Win32_Process -Filter "ParentProcessId=${main}" | ForEach-Object { "$($_.ProcessId) $($_.Name) $(($_.CommandLine -split ' --type=')[1])".Substring(0, [Math]::Min(120, "$($_.ProcessId) $($_.Name) $(($_.CommandLine -split ' --type=')[1])".Length)) }; netstat -ano | Select-String ':${port} '`], { encoding: 'utf8', windowsHide: true }).trim()
try {
  check('a terminal shows in the pane', await open())
  const ready = () => until(async () => (await text()).includes(`${home.split('\\').pop()}>`), 240_000)
  check('PowerShell there is ready', await ready(), (await text()).slice(0, 900))

  const first = await print('ONE', `http://localhost:${page1}/one`)
  check('the hint of the link says which machine it leads to', first.hint?.includes(`Port ${page1} of ${host}`), first.hint)
  await click(first)
  const one = await shown('page one')
  check('the page there opens here, though it is served at ::1 only', !!one && one.endsWith('/one'), `${await told()} ${await state()}`)
  const port1 = Number(new URL(one ?? 'http://x:1').port)
  check('through another port, as that one is taken', port1 > 1 && port1 !== page1, String(one))
  check('which only this computer reaches', listening(port1).join() === `127.0.0.1:${port1}`, listening(port1).join())
  await captureWindow(app, join(shotsDir, 'ssh-ports-one.png')).catch(() => {})

  await click(await print('TWO', `http://127.0.0.1:${page2}/two`))
  const two = await shown('page two')
  const port2 = Number(new URL(two ?? 'http://x:1').port)
  check('a second port opens beside the first, served at 127.0.0.1 only', port2 > 1 && port2 !== page2 && port2 !== port1, `${two} ${await told()} ${await state()}`)
  check('and the first still leads there', await fetch(`http://127.0.0.1:${port1}/`).then((r) => r.text()).then((t) => t.includes('page one'), () => false))
  check('a forward of the ssh settings that is taken was in the way of neither', !!own && !(await told()), `${own} ${await told()}`)
  await click(await print('NONE', 'http://localhost:9/none'))
  check('a port no server answers at is said to be one', await until(async () => (await told()).includes('No server answers at it there'), 30_000), await told())

  check('the app closes by itself', await closeApp(app, 'first', 30_000, { leaves: true }))
  check('and both ports go with it', await until(async () => !(await answers(port1)) && !(await answers(port2)), 30_000))

  check('opened again, the terminal shows', await open())
  let at
  check('and takes what is typed', await until(async () => !!(at = await print('AGAIN', `http://localhost:${page1}/again`)), 90_000))
  await click(at)
  const again = await shown('page one')
  const port3 = Number(new URL(again ?? 'http://x:1').port)
  check('the link opens again', port3 > 1 && port3 !== page1, `${again} ${await state()}`)
  // As a crash ends it: nothing of the app has a say in what it leaves.
  const main = app.process().pid
  app.process().kill('SIGKILL')
  if (!(await until(() => !listening(port3).length, 10_000))) {
    // ssh stays while a page is connected by it, and Electron's own processes may outlive the main one.
    const kept = left(main, port3)
    console.log(`left 10 s after the app was ended:\n${kept}`)
    for (const [, pid] of kept.matchAll(/^(\d+) electron\.exe/gm)) try { process.kill(Number(pid)) } catch { /* Gone meanwhile. */ }
  }
  check('the port goes with an app that crashed, once nothing of it is left', await until(() => !listening(port3).length, 10_000), left(main, port3))
} catch (error) {
  check('the check ran to its end', false, error?.stack ?? String(error))
  await closeApp(app, 'failed', 30_000, { leaves: true }).catch(() => {})
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
