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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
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
  // ＋ New session opens the New session page in the pane: agents as a list, folders, a message box.
  await page.getByRole('button', { name: '＋ New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  const agents = await draft.locator('[aria-label="Agent"] .pi-label').allInnerTexts()
  check('the page lists every agent and a plain shell', agents.join(',') === 'Claude Code,Codex,Grok Build,Antigravity,Shell', agents.join(','))
  check('the page is not listed in the sidebar', (await page.locator('.sidebar .session').count()) === 0)
  check('without a folder it cannot start', await draft.getByRole('button', { name: /Start chat/ }).isDisabled())
  await draft.getByRole('radio', { name: /Codex/ }).click()
  check('picking an agent frames the pane in its color', (await page.locator('.pane').first().getAttribute('data-vendor')) === 'codex')
  await draft.locator('.model-chip').click()
  const codexModels = await page.locator('.options-menu .menu-list > .menu-item').count()
  console.log(`     Codex models offered from its cache: ${codexModels - 1}`)
  await page.keyboard.press('Escape')
  await draft.getByRole('radio', { name: /Claude Code/ }).click()
  // Model, effort and permissions come from the same chips as a running session's.
  await draft.locator('.model-chip').click()
  const draftMenu = page.locator('.options-menu').first()
  await draftMenu.locator('.menu-item', { hasText: 'Haiku' }).waitFor({ timeout: 30_000 })
  check('Claude Code offers its model aliases', (await draftMenu.locator(':scope > .menu-list > .menu-item').count()) === 5)
  await draftMenu.locator('.menu-item', { hasText: 'Opus' }).click()
  await draft.locator('.model-chip').click()
  await page.locator('.options-menu').first().getByRole('menuitem', { name: /Effort/ }).hover()
  await page.locator('.options-menu.submenu').getByRole('menuitemradio', { name: 'high', exact: true }).click()
  await draft.locator('.permission-chip').click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Accept edits/ }).click()
  check('the page shows the picked options', (await draft.locator('.model-chip').innerText()) === 'opus · high' && (await draft.locator('.permission-chip').innerText()) === 'Accept edits')
  await draft.getByRole('button', { name: 'Choose a folder…' }).click()
  await draft.locator('[aria-label="Folder"] [aria-checked="true"]').waitFor()
  check('the chosen folder is checked', (await draft.locator('[aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'oyakata')
  await shot('launch-2a-new-session.png')
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  await page.waitForSelector('.pane-foot .model-chip')
  check('the page is gone once started', (await page.locator('.new-page').count()) === 0)
  const modelChip = page.locator('.pane-foot .model-chip')
  const permChip = page.locator('.pane-foot .permission-chip')
  check('the model chip shows the model and effort', (await modelChip.innerText()) === 'opus · high', await modelChip.innerText())
  check('the permission chip shows the mode', (await permChip.innerText()) === 'Accept edits', await permChip.innerText())
  const chipBox = await permChip.boundingBox()
  const modelBox = await modelChip.boundingBox()
  const paneBox = await page.locator('.pane').boundingBox()
  check(
    'the chips sit at the bottom right of the pane, model then permissions',
    paneBox.x + paneBox.width - (chipBox.x + chipBox.width) < 16 && paneBox.y + paneBox.height - (chipBox.y + chipBox.height) < 16 && modelBox.x < chipBox.x,
  )
  const termLines = async () => (await page.locator('.pane .xterm-rows').innerText()).split('\n').map((l) => l.trim())
  const waitForLine = (text) =>
    page.waitForFunction((t) => [...document.querySelectorAll('.pane .xterm-rows > div')].some((r) => r.textContent.trim() === t), text, { timeout: 30_000 })
  await waitForLine('acceptEdits')
  let lines = await termLines()
  const at = lines.indexOf('--model')
  check('the command line has --model opus --effort high', at >= 0 && lines[at + 1] === 'opus' && lines[at + 2] === '--effort' && lines[at + 3] === 'high', lines.slice(at, at + 4).join(' '))
  const pm = lines.indexOf('--permission-mode')
  check('the command line has --permission-mode acceptEdits', pm >= 0 && lines[pm + 1] === 'acceptEdits')
  await page.waitForTimeout(500)
  check('the session keeps its options', JSON.stringify(saved().sessions[0].launch) === JSON.stringify({ model: 'opus', effort: 'high', permission: 'acceptEdits' }))
  await shot('launch-2-session.png')

  // The model chip: a list of models, with Effort as a submenu. Picking applies at once.
  await modelChip.click()
  const menu = page.locator('.options-menu').first()
  await menu.waitFor()
  const menuBox = await menu.boundingBox()
  check('the menu opens above the chip', menuBox.y + menuBox.height <= modelBox.y + 1)
  // The model list comes from the sign-in check, which may still be running.
  await menu.locator('.menu-item', { hasText: 'Haiku' }).waitFor({ timeout: 30_000 })
  const items = await menu.locator(':scope > .menu-list > .menu-item .mi-label').allInnerTexts()
  check('the menu lists Default and the four aliases', items.join(',') === 'Default,Fable (latest),Opus (latest),Sonnet (latest),Haiku (latest)', items.join(','))
  check('the current model is checked', (await menu.locator('.menu-item[aria-checked="true"] .mi-label').first().innerText()) === 'Opus (latest)')
  await menu.getByRole('menuitem', { name: /Effort/ }).hover()
  const sub = page.locator('.options-menu.submenu')
  await sub.waitFor()
  const subBox = await sub.boundingBox()
  check('the Effort submenu opens to the left', subBox.x + subBox.width <= menuBox.x + 1)
  await shot('launch-3-model-menu.png')
  await sub.getByRole('menuitemradio', { name: 'max' }).click()
  check('the menu closes after picking', (await page.locator('.options-menu').count()) === 0)
  check('the model chip shows the new effort', (await modelChip.innerText()) === 'opus · max', await modelChip.innerText())
  await waitForLine('max')
  lines = await termLines()
  check('the restart passes --effort max', lines[lines.indexOf('--effort') + 1] === 'max')

  // The permission chip: a list of modes with what each does.
  await permChip.click()
  await page.locator('.options-menu').waitFor()
  await shot('launch-4-permission-menu.png')
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Plan mode/ }).click()
  check('the permission chip shows the new mode', (await permChip.innerText()) === 'Plan mode', await permChip.innerText())
  await waitForLine('plan')
  lines = await termLines()
  check('the restart passes --permission-mode plan', lines[lines.indexOf('--permission-mode') + 1] === 'plan')

  // Number keys pick a model, as in the Claude desktop app.
  await modelChip.click()
  await page.locator('.options-menu .menu-item', { hasText: 'Sonnet' }).waitFor()
  await page.keyboard.press('3')
  check('pressing 3 picks the third model', (await modelChip.innerText()) === 'sonnet · max', await modelChip.innerText())
  await page.waitForTimeout(500)
  check('the new options are saved', JSON.stringify(saved().sessions[0].launch) === JSON.stringify({ model: 'sonnet', effort: 'max', permission: 'plan' }))

  // Escape closes a menu without changing anything.
  await permChip.click()
  await page.locator('.options-menu').waitFor()
  await modelChip.click()
  check('opening one menu closes the other', (await page.locator('.options-menu').count()) === 1)
  await page.keyboard.press('Escape')
  check('Escape closes the menu', (await page.locator('.options-menu').count()) === 0)
  check('nothing changed', (await permChip.innerText()) === 'Plan mode')
  await shot('launch-5-after-change.png')

  // The sidebar groups sessions by project (folder); a project can be folded, and its ＋ starts a session there.
  const project = page.locator('.project').first()
  check('the session is listed under its folder', (await project.locator('.project-name').innerText()) === 'oyakata', await project.locator('.project-name').innerText())
  await project.locator('.project-toggle').click()
  check('folding hides its sessions', (await project.locator('.session').count()) === 0)
  await shot('launch-6-folded.png')
  await project.locator('.project-toggle').click()
  check('unfolding shows them again', (await project.locator('.session').count()) === 1)
  await project.locator('.project-head').hover()
  await project.getByRole('button', { name: 'New session in oyakata' }).click()
  const page2 = page.locator('.new-page')
  await page2.waitFor()
  check('a project’s ＋ opens the page with that folder', (await page2.locator('[aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'oyakata')
  check('it opens as a new tab of the full pane', (await page.locator('.pane').first().locator('.tab').count()) === 2)
  await page.locator('.pane').first().getByRole('button', { name: 'Cancel' }).click()
  check('Cancel closes the page', (await page.locator('.new-page').count()) === 0)
  await page.waitForTimeout(500)
  check('and leaves nothing behind', saved().sessions.length === 1 && (await page.locator('.pane .tab').count()) === 1)

  // A pane's ＋ opens the page as a new tab there, in that pane's folder. A first message starts it.
  await page.locator('.pane').first().getByRole('button', { name: 'New session in this pane' }).click()
  await page.locator('.new-page').waitFor()
  check('the pane’s ＋ uses the pane’s folder', (await page.locator('.new-page [aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'oyakata')
  await page.locator('.new-page').getByRole('radio', { name: /Shell/ }).click()
  const box = page.locator('.new-page textarea')
  await box.fill('echo first-message-ok')
  await shot('launch-7-new-tab.png')
  await box.press('Enter')
  await waitForLine('first-message-ok')
  check('the first message is sent once the session has started', true)
  await page.waitForTimeout(500)
  const started = saved().sessions.find((x) => x.vendor === 'shell')
  check('the title comes from the first message', started?.title === 'echo first-message-ok', started?.title)
  check('a started session is listed in the sidebar', (await page.locator('.sidebar .session').count()) === 2)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
