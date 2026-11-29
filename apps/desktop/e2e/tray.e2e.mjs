// End-to-end check of closing the window: the app runs on by its icon in the notification
// area (the menu bar on macOS), with its sessions; the first close says where it went; the
// icon opens the window again, or quits completely. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/tray.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. A test run puts no icon on the screen: what the icon would
// do is called through globalThis.oyakataTestTray, and what it would say is kept there.

import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'

if (process.platform === 'linux') {
  // Linux quits on closing, as before (the icon often has no place to show there).
  console.log('skipped: closing the window quits on Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(join(userData, 'work'))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: join(userData, 'work'), title: 'One', createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(150)
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const appEnv = (language) => ({ ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language })
const launch = (language = 'en') => electron.launch({ executablePath: electronPath, args: [appDir], env: appEnv(language) })
const toldFile = join(userData, 'told-of-tray')
const hostNote = join(userData, 'session-host.json')

let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 20_000 })
  const questions = questionsOf(() => page)
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
  const closeWindow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  const tray = () => app.evaluate(() => ({ words: globalThis.oyakataTestTray?.words, told: globalThis.oyakataTestTray?.told }))
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  const run = async (line) => {
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }

  await until(async () => /\S/.test(await screen()), 20_000)
  await page.waitForTimeout(1500)
  await run('echo BEFORE-CLOSE')
  await until(async () => (await screen()).includes('BEFORE-CLOSE'))
  check('the icon offers to open and to quit completely', JSON.stringify((await tray()).words) === JSON.stringify({ open: 'Open', quit: 'Quit completely' }), JSON.stringify((await tray()).words))

  // Closed: the window goes, the app and its session stay, with no question.
  await questions.clear()
  await closeWindow()
  check('closing the window hides it, and the app runs on', await until(async () => JSON.stringify(await visible()) === '[false]'), JSON.stringify(await visible()))
  check('with no question asked', (await questions.asked()).length === 0, (await questions.asked()).join(' | '))
  const told = (await tray()).told
  check(
    'the first close says where the app went, and how to stop it',
    told?.length === 1 && /keeps running at the bottom right\. To stop it, right-click its icon → Quit completely\./.test(told[0].content) || (process.platform === 'darwin' && /menu bar/.test(told?.[0]?.content)),
    JSON.stringify(told),
  )
  check('and remembers it said so', existsSync(toldFile))
  check('the session host runs on', existsSync(hostNote))

  // The icon opens it again, with the same session.
  await app.evaluate(() => globalThis.oyakataTestTray.open())
  check('the icon opens the window again', await until(async () => JSON.stringify(await visible()) === '[true]'), JSON.stringify(await visible()))
  await run('echo AFTER-OPEN')
  check('with the session as it was, still running', await until(async () => /BEFORE-CLOSE[\s\S]*AFTER-OPEN/.test(await screen())), (await screen()).slice(-200))

  // Closed again: nothing more is said.
  await closeWindow()
  await until(async () => JSON.stringify(await visible()) === '[false]')
  await page.waitForTimeout(500)
  check('a second close says nothing more', (await tray()).told.length === 1, JSON.stringify((await tray()).told))

  // Started again while closed (from its shortcut, say): the window comes back.
  const second = spawn(electronPath, [appDir], { env: appEnv('en'), stdio: 'ignore' })
  const secondEnded = await until(() => second.exitCode !== null, 20_000)
  check('starting the app again while it is closed shows its window', secondEnded && (await until(async () => JSON.stringify(await visible()) === '[true]')), `${second.exitCode} ${JSON.stringify(await visible())}`)

  // Quitting completely from the icon ends it all, session host included. Its process is watched
  // by its ID: once it has gone, the test driver forgets it, and asking the driver would fail.
  const appPid = app.process().pid
  const alive = (pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  await app.evaluate(() => globalThis.oyakataTestTray.quit())
  const quit = await until(() => !alive(appPid), 20_000)
  check('quitting completely from the icon quits the app', quit)
  check('and ends the session host', await until(() => !existsSync(hostNote)), String(existsSync(hostNote)))
  await app.close().catch(() => {})

  // In Japanese, the icon's words; the note is said once only, across starts too.
  app = await launch('ja')
  page = await app.firstWindow({ timeout: 20_000 })
  check('the icon’s words follow the app’s language', await until(async () => JSON.stringify((await tray()).words) === JSON.stringify({ open: '開く', quit: '完全に終了' })), JSON.stringify((await tray()).words))
  await closeWindow()
  await until(async () => JSON.stringify(await visible()) === '[false]')
  await page.waitForTimeout(500)
  check('the note is not said again after a restart', (await tray()).told.length === 0, JSON.stringify((await tray()).told))
  rmSync(toldFile, { force: true })
  await app.evaluate(() => globalThis.oyakataTestTray.open())
  await closeWindow()
  const toldJa = await until(async () => (await tray()).told.length === 1) && (await tray()).told[0]
  check(
    'and in Japanese',
    toldJa?.title === '親方' && (toldJa.content === '親方は右下で動き続けています。止めるときは右クリック → 完全に終了' || (process.platform === 'darwin' && toldJa.content.includes('メニューバー'))),
    JSON.stringify(toldJa),
  )
} finally {
  await app.close().catch(() => {})
  await sleep(800)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
