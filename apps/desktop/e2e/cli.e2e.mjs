// End-to-end check of the `oyakata` command inside a session: it renames the
// session it runs in and the workbench on screen that shows it. Drives a build
// of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The session is a plain shell, and the
// command is typed into its terminal as a person or an agent would.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// The session is shown in both workbenches; "Review" is on screen, so it is the one renamed.
const pane = (id) => ({ kind: 'pane', id, sessionId: 's_cli' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_cli', vendor: 'shell', cwd: repo, title: 'Shell', createdAt: Date.now() }],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: pane('p_1') },
      { id: 'wb_review', name: 'Review', layout: pane('p_2') },
    ],
    activeWorkbenchId: 'wb_review',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const page = await app.firstWindow()
const terminalText = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
const waitForText = (pattern, timeout = 20_000) =>
  page
    .waitForFunction((source) => new RegExp(source).test(document.querySelector('.pane .xterm-rows')?.textContent ?? ''), pattern.source, { timeout })
    .then(() => true, () => false)
const run = async (command) => {
  await page.locator('.pane .xterm').click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

try {
  await page.waitForSelector('.pane .xterm-rows')
  // Wait for the shell's prompt before typing.
  await waitForText(/>\s*$|\$\s*$/)

  await run('oyakata session rename "Login fix"')
  const renamed = await waitForText(/Renamed the session to "Login fix"/)
  check('the command says it renamed the session', renamed, renamed ? '' : (await terminalText()).slice(-300))
  await page.waitForTimeout(800)
  check('the tab shows the new name', (await page.locator('.pane .tab-title').first().textContent()) === 'Login fix', await page.locator('.pane header').first().textContent())
  check('the sidebar shows the new name', (await page.locator('.s-title').first().textContent()) === 'Login fix')
  check('the new name is saved', saved().sessions[0].title === 'Login fix')

  await run('oyakata workbench rename --name Auth')
  const wbRenamed = await waitForText(/Renamed the workbench "Review" to "Auth"/)
  check('the command renames the workbench on screen', wbRenamed, wbRenamed ? '' : (await terminalText()).slice(-300))
  await page.waitForTimeout(800)
  check('the other workbench keeps its name', saved().workbenches.map((w) => w.name).join(',') === 'Main,Auth', saved().workbenches.map((w) => w.name).join(','))

  await run('oyakata session rename')
  check('a missing name is explained', await waitForText(/give the new name/))
  await run('oyakata help')
  check('help lists the commands', await waitForText(/workbench rename <name>/))
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
