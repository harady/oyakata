// On Linux, closing the last window ends the app and leaves its sessions running in the session host:
// a shell keeps running its command, and is found again, the same one, when the app starts. The first
// time, the app says so. A file being saved is waited for first. Quit completely stops them all.
//
//   pnpm build && node e2e/linux-close-leaves.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Checks close windows to end the app, so this one asks for the
// sessions to be left (OYAKATA_LEAVE_ON_CLOSE).

import { _electron as electron } from 'playwright-core'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { alive, tempFolder } from './testData.mjs'

if (process.platform !== 'linux') {
  // Elsewhere closing folds the app to its icon (see tray.e2e.mjs).
  console.log('skipped: closing the last window ends the app only on Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 'shell', vendor: 'shell', cwd: userData, title: 'Shell', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'main', sessionId: 'shell', tabs: ['shell'] } }],
  activeWorkbenchId: 'wb_main',
  // A shell with nothing of the person's own: its prompt is known, and it starts nothing by itself.
  settings: { shell: 'bash --norc --noprofile' },
}))

let failed = false
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed = true
}
const until = async (test, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await delay(150)) if (await test()) return true
  return false
}
const hostPid = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const launch = async (extra = {}) => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_LEAVE_ON_CLOSE: '1', PS1: 'READY$ ', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), ...extra },
  })
  const exited = new Promise((done) => app.process().once('exit', () => done(true)))
  const page = await app.firstWindow()
  return { app, page, exited }
}
const screen = (page) => page.locator('.xterm-rows').innerText().catch(() => '')
const type = async (page, line) => {
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}
const pidIn = (text, tag) => Number(new RegExp(`${tag}=(\\d+)=END`).exec(text)?.[1] ?? 0)

let shell = 0
let host = 0
let worker = 0
let first = null
let again = null
try {
  first = await launch()
  check('the shell waits at its prompt', await until(async () => /READY\$/.test(await screen(first.page))), await screen(first.page))
  // The line typed shows `$$` and `$!`; only what the shell printed has numbers there.
  await delay(1_000)
  await type(first.page, 'sleep 300 & echo SHELL=$$=END WORKER=$!=END')
  await until(async () => (shell = pidIn(await screen(first.page), 'SHELL')) > 0 && (worker = pidIn(await screen(first.page), 'WORKER')) > 0)
  host = hostPid()
  check('a shell runs a command, in the session host', shell > 0 && worker > 0 && host > 0, `shell ${shell} worker ${worker} host ${host}`)

  // A file being saved as the window closes: waited for, and not asked about as an edit to discard.
  const mainQuestions = () => first.app.evaluate(() => globalThis.oyakataTestMainQuestions ?? [])
  await first.page.evaluate(() => window.oyakata.setFileEdits(true, true))
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  check('closing the last window while a file is saved waits for it', !(await Promise.race([first.exited, delay(2_000).then(() => false)])))
  check('and asks nothing then', !(await mainQuestions()).length, (await mainQuestions()).join(' | '))
  await first.page.evaluate(() => window.oyakata.setFileEdits(false, false))
  check('once it is saved, the window closes and the app ends', await Promise.race([first.exited, delay(30_000).then(() => false)]))
  check('the session host runs on, with the shell and its command', alive(host) && alive(shell) && alive(worker), `host ${alive(host)} shell ${alive(shell)} worker ${alive(worker)}`)
  check('and the app said so, once', existsSync(join(userData, 'told-of-closing')))
  first = null

  again = await launch({ OYAKATA_HOST_AS_INSTALLED: '1' })
  check('started again, the app goes on with the same host', await until(() => hostPid() === host && alive(host)), `${hostPid()}, was ${host}`)
  check('and shows the shell as it was', await until(async () => /SHELL=\d+=END/.test(await screen(again.page)), 20_000), (await screen(again.page)).slice(0, 300))
  await type(again.page, 'echo AGAIN=$$=END')
  let self = 0
  await until(async () => (self = pidIn(await screen(again.page), 'AGAIN')) > 0)
  check('the shell is the same one', self === shell, `${self}, was ${shell}`)

  // Quit completely: asked first, as the shell still runs its command; a no keeps it all.
  const questions = questionsOf(again.page)
  await questions.sayNoTo('Quit anyway')
  void again.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  check('quitting completely asks first', await until(async () => (await questions.asked()).some((m) => m.includes('Quit anyway'))), (await questions.asked()).join(' | '))
  check('and a no keeps the app and the shell', !(await Promise.race([again.exited, delay(2_000).then(() => false)])) && alive(shell))
  await questions.sayNoTo(null)
  // The way the note at the first closing names: ☰ → File → Quit completely.
  await again.page.locator('.app-menu-button', { hasText: '☰' }).click()
  await again.page.getByRole('menuitem', { name: 'File' }).hover()
  await again.page.locator('.app-menu-sub .app-menu-item', { hasText: 'Quit completely' }).click({ noWaitAfter: true })
  check('a yes ends the app', await Promise.race([again.exited, delay(30_000).then(() => false)]))
  check('and stops the host, the shell and its command', await until(() => !alive(host) && !alive(shell) && !alive(worker)), `host ${alive(host)} shell ${alive(shell)} worker ${alive(worker)}`)
  again = null
} catch (error) {
  console.log(`FAIL ${error?.message ?? error}`)
  failed = true
} finally {
  for (const run of [first, again]) await run?.app.close().catch(() => {})
  for (const pid of [worker, shell, host]) if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
}
process.exit(failed ? 1 : 0)
