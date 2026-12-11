// Reset terminal, from a tab's Terminal list: the terminal is cleared of what a program left on, the
// program is asked to draw again (the size changes by a column and back), and it keeps running.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const shell = join(userData, 'shell.mjs')
// A program that turns on mouse reporting and the other screen, then draws a line.
writeFileSync(shell, `
process.stdout.write('\\x1b[?1000h\\x1b[?1049hSTUCK SCREEN LINE\\r\\n')
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 'shell', vendor: 'shell', cwd: userData, title: 'Stuck terminal', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'main', sessionId: 'shell', tabs: ['shell'] } }],
  activeWorkbenchId: 'wb_main',
  settings: { shell: `"${process.execPath}" "${shell}"` },
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  await page.locator('.xterm-rows').getByText('STUCK SCREEN LINE').waitFor({ timeout: 20_000 })
  // The sizes the app has set on the terminal, as the test run keeps them.
  const sizes = () => app.evaluate(() => Object.values(globalThis.oyakataTestTerminalSizes ?? {})[0] ?? [])
  // The terminal may be at the size the process started with, which is not set again: only what the reset sets counts.
  const before = (await sizes()).length

  await page.getByRole('tab', { name: 'Stuck terminal' }).click({ button: 'right' })
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
  await page.getByRole('menuitemradio', { name: /^Reset terminal/ }).click()

  for (const end = Date.now() + 8000; (await sizes()).length < before + 2 && Date.now() < end;) await delay(100)
  const seen = (await sizes()).slice(before)
  const [narrow, normal] = seen.map((s) => s.split('x').map(Number))
  assert.equal(seen.length, 2, `sizes set after the reset: ${seen.join(' ')}`)
  assert.deepEqual([narrow[0] + 1, narrow[1]], normal, `sizes set after the reset: ${seen.join(' ')}`)
  console.log('PASS Reset terminal has the program draw again: the size changes by a column and back')

  // The program keeps running: the tab is still there and its screen is still drawn.
  assert.equal(await page.locator('.xterm-rows').count(), 1)
  assert.equal(await page.getByRole('tab', { name: 'Stuck terminal' }).count(), 1)
  console.log('PASS The terminal keeps running after a reset')
} finally {
  await app.close().catch(() => {})
}
