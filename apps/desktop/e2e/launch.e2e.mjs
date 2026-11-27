// End-to-end check of vendor launch options and the pane options chip, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No agent is started: the Claude Code
// command is set to one that only prints its arguments, so the test can read
// the exact command line from the terminal. The settings screen runs the real
// read-only sign-in checks (`codex login status` and so on) for the vendors
// that are installed.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// Prints each argument on its own line, in the shell the sessions use.
const echo = process.platform === 'win32' ? 'Write-Output' : 'printf "%s\\n"'
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: echo } },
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1' },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  await page.waitForSelector('.pane')

  // Settings: one row per agent, with the configured command and a sign-in line.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.waitForSelector('.modal')
  await page.locator('.settings-nav').getByRole('button', { name: 'Agents' }).click()
  check('settings list the four agents', (await page.locator('.agent-row').count()) === 4)
  const claudeRow = page.locator('.agent-row', { hasText: 'Claude Code' })
  check('the configured command is shown', (await claudeRow.locator('input').inputValue()) === echo)
  // Wait for every check to finish (each line stops saying "Checking").
  await page.waitForFunction(() => [...document.querySelectorAll('.agent-row .agent-note')].every((n) => !n.textContent.includes('Checking')), null, { timeout: 60_000 })
  const notes = await page.locator('.agent-row .agent-note').allInnerTexts()
  console.log('     sign-in lines:', notes.map((n) => n.trim()).join(' | '))
  const agyRow = page.locator('.agent-row', { hasText: 'Antigravity' })
  check('Antigravity uses agy by default', (await agyRow.locator('input').getAttribute('placeholder')) === 'agy')
  await agyRow.locator('input').fill('agy-not-installed-here')
  await agyRow.locator('input').press('Enter')
  await page.waitForFunction(() => document.body.textContent.includes('agy-not-installed-here was not found'), null, { timeout: 30_000 })
  check('a command that does not exist is reported as not found', true)
  await page.waitForTimeout(500)
  check('the command is saved', saved().settings.commands.antigravity === 'agy-not-installed-here')
  await shot('launch-1-settings.png')
  await page.keyboard.press('Escape')
  check('Escape closes settings', (await page.locator('.modal').count()) === 0)

  // New session with a model and an effort. The folder dialog is answered by the test.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, repo)
  await page.getByRole('button', { name: '＋ New session' }).click()
  await page.locator('.new-session select').first().selectOption('codex')
  const codexModels = await page.locator('.new-session datalist option').count()
  console.log(`     Codex models offered from its cache: ${codexModels}`)
  await page.locator('.new-session select').first().selectOption('claude')
  check('Claude Code offers its model aliases', (await page.locator('.new-session datalist option').count()) === 4)
  await page.getByLabel('Model').fill('opus')
  await page.getByLabel('Effort').selectOption('high')
  await page.getByLabel('Permissions').selectOption('acceptEdits')
  await page.locator('.new-session .pick').click()
  await page.getByRole('button', { name: 'Start' }).click()
  await page.waitForSelector('.pane-foot .options-chip')
  const chip = page.locator('.pane-foot .options-chip')
  check('the chip shows the options', (await chip.innerText()).startsWith('opus · high · Accept edits'), await chip.innerText())
  const chipBox = await chip.boundingBox()
  const paneBox = await page.locator('.pane').boundingBox()
  check(
    'the chip sits at the bottom right of the pane',
    paneBox.x + paneBox.width - (chipBox.x + chipBox.width) < 16 && paneBox.y + paneBox.height - (chipBox.y + chipBox.height) < 16,
  )
  const termLines = async () => (await page.locator('.pane .xterm-rows').innerText()).split('\n').map((l) => l.trim())
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('acceptEdits'), null, { timeout: 30_000 })
  let lines = await termLines()
  const at = lines.indexOf('--model')
  check('the command line has --model opus --effort high', at >= 0 && lines[at + 1] === 'opus' && lines[at + 2] === '--effort' && lines[at + 3] === 'high', lines.slice(at, at + 4).join(' '))
  const pm = lines.indexOf('--permission-mode')
  check('the command line has --permission-mode acceptEdits', pm >= 0 && lines[pm + 1] === 'acceptEdits')
  await page.waitForTimeout(500)
  check('the session keeps its options', JSON.stringify(saved().sessions[0].launch) === JSON.stringify({ model: 'opus', effort: 'high', permission: 'acceptEdits' }))
  await shot('launch-2-session.png')

  // Change the options from the chip: the agent restarts with the new ones.
  await chip.click()
  const menu = page.locator('.options-menu')
  await menu.waitFor()
  const menuBox = await menu.boundingBox()
  check('the menu opens above the chip', menuBox.y + menuBox.height <= chipBox.y + 1)
  check('Apply is off until something changes', await menu.getByRole('button', { name: 'Apply and restart' }).isDisabled())
  await menu.getByLabel('Effort').selectOption('max')
  await menu.getByLabel('Permissions').selectOption('plan')
  await shot('launch-3-chip-menu.png')
  await menu.getByRole('button', { name: 'Apply and restart' }).click()
  check('the menu closes after applying', (await page.locator('.options-menu').count()) === 0)
  check('the chip shows the new options', (await chip.innerText()).startsWith('opus · max · Plan mode'), await chip.innerText())
  await page.waitForFunction(
    () => [...document.querySelectorAll('.pane .xterm-rows > div')].some((r) => r.textContent.trim() === 'plan'),
    null,
    { timeout: 30_000 },
  )
  lines = await termLines()
  const e2 = lines.indexOf('--effort')
  const pm2 = lines.indexOf('--permission-mode')
  check('the restart passes --effort max --permission-mode plan', lines[e2 + 1] === 'max' && lines[pm2 + 1] === 'plan', `${lines[e2 + 1]} ${lines[pm2 + 1]}`)
  await page.waitForTimeout(500)
  check('the new options are saved', JSON.stringify(saved().sessions[0].launch) === JSON.stringify({ model: 'opus', effort: 'max', permission: 'plan' }))

  // Escape closes the menu without changing anything.
  await chip.click()
  await menu.waitFor()
  await menu.getByLabel('Effort').selectOption('low')
  await page.keyboard.press('Escape')
  check('Escape closes the menu', (await page.locator('.options-menu').count()) === 0)
  check('a cancelled change is not kept', (await chip.innerText()).startsWith('opus · max · Plan mode'))
  await shot('launch-4-after-change.png')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
