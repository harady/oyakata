// End-to-end check of Keep computer awake: the chip at the right end of the
// bottom bar, the same choice in Settings, and when the app holds the computer
// awake. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The hold is a request of the running app
// (Electron's powerSaveBlocker); nothing is written to the system's power
// settings, and it ends when the app quits.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })

const writeState = (settings) =>
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      sessions: [{ id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell', createdAt: Date.now() }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
      activeWorkbenchId: 'wb_main',
      ...(settings ? { settings } : {}),
    }),
  )

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

async function launch() {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
  })
  const page = await app.firstWindow()
  const status = () => page.evaluate(() => window.oyakata.keepAwakeStatus())
  const activeIs = async (want) => {
    for (let i = 0; i < 20; i++) {
      if ((await status()).active === want) return true
      await page.waitForTimeout(100)
    }
    return false
  }
  return { app, page, status, activeIs }
}

writeState()
let { app, page, status, activeIs } = await launch()
const chip = () => page.locator('.usage-bar .options-chip.keep-awake')
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const pick = async (label) => {
  await chip().click()
  await page.getByRole('menu', { name: 'Keep computer awake' }).getByRole('menuitemradio', { name: new RegExp(`^${label}`) }).click()
}
// The lists the page sends: agents working now, and sessions in a turn (which also counts one waiting for an answer).
const working = (ids) => page.evaluate((list) => window.oyakata.setAgentsWorking(list), ids)
const inTurn = (ids) => page.evaluate((list) => window.oyakata.setWorkingSessions(list), ids)

try {
  await page.waitForSelector('.pane .xterm-rows')
  await page.waitForTimeout(800)

  check('the chip is at the right end of the bottom bar and says Off by default', (await chip().textContent())?.includes('Off'), await chip().textContent())
  await working(['s_shell'])
  check('Off by default: not held awake even while an agent works', (await status()).mode === 'off' && (await activeIs(false)))
  await working([])

  await pick('Agent')
  check('with no agent working, Agent does not hold the computer awake', (await status()).mode === 'agent' && (await activeIs(false)))
  await working(['s_shell'])
  check('Agent: held awake while an agent is working', await activeIs(true))
  check('the chip shows it is holding', await chip().evaluate((el) => el.classList.contains('active')))
  const box = await chip().boundingBox()
  const width = await page.evaluate(() => window.innerWidth)
  check('the chip sits at the right end', box && width - (box.x + box.width) < 24, JSON.stringify({ box, width }))
  await chip().click()
  await shot('keep-awake-menu.png')
  await page.keyboard.press('Escape')
  await working([])
  check('Agent: released when the agent stops working', await activeIs(false))

  // Waiting for an answer is still part of the turn, but nobody is there to give it.
  await inTurn(['s_shell'])
  check('Agent: a session waiting for an answer does not hold the computer awake', await activeIs(false))

  // A reload starts the list over, so a page that went away leaves nothing behind.
  await inTurn([])
  await working(['s_shell'])
  await activeIs(true)
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('a reload releases a hold the old page asked for', await activeIs(false))

  await pick('On')
  check('On: held awake with no agent working', await activeIs(true))
  await page.waitForTimeout(600)
  check('the choice is saved', saved().settings?.keepAwake === 'on', JSON.stringify(saved().settings))

  await pick('Off')
  await working(['s_shell'])
  check('Off: not held awake even while an agent works', await activeIs(false))
  await page.waitForTimeout(600)
  check('Off, the default, is not stored', saved().settings?.keepAwake === undefined, JSON.stringify(saved().settings))

  // Settings shows the same choice and changes it.
  await page.getByRole('button', { name: 'Settings' }).click()
  const group = page.getByRole('radiogroup', { name: 'Keep computer awake' })
  check('Settings shows Off chosen', (await group.getByRole('radio', { name: 'Off' }).getAttribute('aria-checked')) === 'true')
  await group.getByRole('radio', { name: 'Agent' }).click()
  check('choosing Agent in Settings holds again, as an agent is still working', await activeIs(true))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  check('Agent is stored, as it is not the default', saved().settings?.keepAwake === 'agent', JSON.stringify(saved().settings))

  // A session whose process ends no longer counts, even if the list still names it.
  await page.locator('.pane .xterm').click()
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  check('a working session that exits releases the hold', await activeIs(false))

  // Started again with On saved: held from the start, before anything is chosen.
  await app.close()
  writeState({ keepAwake: 'on' })
  ;({ app, page, status, activeIs } = await launch())
  await page.waitForSelector('.usage-bar .options-chip.keep-awake')
  check('with On saved, the computer is held awake right after start', (await status()).mode === 'on' && (await activeIs(true)))
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
