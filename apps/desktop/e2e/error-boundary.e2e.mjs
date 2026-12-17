// A part of the window that fails to draw: only it says so, the rest goes on, and the log gets
// where it failed and none of its words. A test run asks a part to fail by setting state from a
// layout effect without end (see errorBoundary.tsx), as one once did.
//
// Runs hidden like layout.e2e.mjs. Only plain shells are started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 8000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(50)) if (await fn()) return true
  return false
}

const userData = tempFolder()
const session = (id, title) => ({ id, vendor: 'shell', cwd: userData, title, createdAt: 1 })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_left', 'Left shell'), session('s_right', 'Right shell')],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'split', direction: 'row', sizes: [1, 1], children: [
    { kind: 'pane', id: 'p_left', sessionId: 's_left' },
    { kind: 'pane', id: 'p_right', sessionId: 's_right' },
  ] } }],
  activeWorkbenchId: 'wb_main',
}))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  const terminals = page.locator('.pane .xterm')
  await until(page, async () => (await terminals.count()) === 2, 20_000)
  const breakPart = (id) => page.evaluate((detail) => window.dispatchEvent(new CustomEvent('oyakata-test-break', { detail })), id)
  const failedPane = page.locator('.pane.render-error')
  const retry = failedPane.getByRole('button', { name: 'Retry' })
  const reload = failedPane.getByRole('button', { name: 'Reload' })

  await breakPart('pane:s_left')
  check('a pane that fails to draw says so in its own place', await until(page, async () => (await failedPane.count()) === 1))
  check('the other pane and the sidebar go on', (await terminals.count()) === 1 && (await page.locator('aside.sidebar .session').count()) === 2)
  check('with no button to reload the window yet', (await reload.count()) === 0)
  await captureWindow(app, join(shotsDir, 'error-boundary-pane.png'))

  const logPath = await app.evaluate(({ app }) => app.getPath('logs'))
  const logFile = [join(userData, 'logs', 'main.log'), join(logPath, 'main.log')].find((file) => existsSync(file))
  const log = () => (logFile && existsSync(logFile) ? readFileSync(logFile, 'utf8') : '')
  const line = () => log().split('\n').find((l) => l.includes('A part of a page failed (pane)')) ?? ''
  check('the log gets the kind of the error and where it was', await until(page, async () => /Maximum update depth|React error #185/.test(line()) && line().includes('; at ') && line().includes('; in ')), line())

  await retry.click()
  check('Retry brings the pane back', await until(page, async () => (await failedPane.count()) === 0 && (await terminals.count()) === 2))
  await breakPart('pane:s_left')
  check('failing again at once also offers to reload the window', await until(page, async () => (await reload.count()) === 1))
  await retry.click()
  await until(page, async () => (await terminals.count()) === 2)

  await page.evaluate(() => setTimeout(() => { throw new TypeError('words of a conversation') }))
  check('an error nothing caught is logged without its words', (await until(page, async () => log().includes('Uncaught error in a page: TypeError'))) && !log().includes('words of a conversation'))

  await breakPart('sidebar')
  check('a sidebar that fails leaves the panes', await until(page, async () => (await page.locator('.sidebar.render-error').count()) === 1) && (await terminals.count()) === 2)

  await breakPart('app')
  const failedApp = page.locator('.app.render-error')
  check('a failure outside the parts does not leave a blank window', await until(page, async () => (await failedApp.getByRole('button', { name: 'Reload' }).count()) === 1))
  await captureWindow(app, join(shotsDir, 'error-boundary-app.png'))
  await failedApp.getByRole('button', { name: 'Reload' }).click()
  check('and reloading brings the window back', await until(page, async () => (await page.locator('.pane .xterm').count()) === 2 && (await page.locator('.render-error').count()) === 0, 20_000))

  await breakPart('pane:s_left')
  await failedPane.getByRole('button', { name: 'Close' }).click()
  check('a failed pane can be closed, and its session is kept', await until(page, async () => (await page.locator('.pane').count()) === 1 && (await page.locator('.render-error').count()) === 0) && (await page.locator('aside.sidebar .session').count()) === 2)
} finally {
  await closeApp(app)
}

process.exit(failed ? 1 : 0)
