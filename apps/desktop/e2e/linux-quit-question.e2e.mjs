// On Linux, Quit completely stops the app's sessions. It asks first when a shell runs a command (in
// front, or a job started with `&`), and not when the shell only waits at its prompt: a question asked
// every time is not read. Closing the last window leaves them running instead (linux-close-leaves.e2e.mjs);
// in a check it still ends them, so the same question is asked there too.
//
//   pnpm build && node e2e/linux-quit-question.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The app's question is answered no in the page (see dialogs.mjs).

import { _electron as electron } from 'playwright-core'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'

if (process.platform !== 'linux') {
  // Elsewhere closing folds the app to its icon (see tray.e2e.mjs).
  console.log('skipped: what quitting cuts off is counted only on Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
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

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', PS1: 'READY$ ', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const exited = new Promise((done) => app.process().once('exit', () => done(true)))
try {
  const page = await app.firstWindow()
  const questions = questionsOf(page)
  const screen = () => page.locator('.xterm-rows').innerText()
  const prompts = async () => ((await screen()).match(/READY\$/g) ?? []).length
  const until = async (test, ms = 15_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await delay(100)) if (await test()) return true
    return false
  }
  const type = async (line) => {
    const before = await prompts()
    await page.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
    return before
  }
  const close = () => page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const asked = async () => (await questions.asked()).filter((m) => m.includes('Quit anyway'))
  check('the shell waits at its prompt', await until(async () => (await prompts()) >= 1), await screen())
  await questions.sayNoTo('Quit anyway')

  // A command in front.
  await type('sleep 300')
  await delay(1_000)
  await close()
  check('quitting while the shell runs a command asks first', await until(async () => (await asked()).some((m) => m.startsWith('1 session is working or running a command. Quit anyway?'))), (await questions.asked()).join(' | '))
  check('and a no leaves the app open', !(await Promise.race([exited, delay(2_000).then(() => false)])))

  // A job started with `&`, once the one in front is stopped.
  await questions.clear()
  let before = await prompts()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+c')
  check('the command is stopped', await until(async () => (await prompts()) > before), await screen())
  before = await type('sleep 300 &')
  await until(async () => (await prompts()) > before)
  await close()
  check('quitting while a job started with & runs asks first', await until(async () => (await asked()).length > 0), (await questions.asked()).join(' | '))

  // Nothing running: it quits, and asks nothing.
  await questions.clear()
  before = await type('kill %1; wait')
  await until(async () => (await prompts()) > before)
  await delay(500)
  await close()
  check('quitting while the shell only waits quits without asking', await Promise.race([exited, delay(30_000).then(() => false)]))
} catch (error) {
  console.log(`FAIL ${error?.message ?? error}`)
  failed = true
} finally {
  await app.close().catch(() => {})
}
process.exit(failed ? 1 : 0)
