// End-to-end check of vendor launch options and the pane options chip, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No agent is started: the Claude Code
// command is set to one that only prints its arguments, so the test can read
// the exact command line from the terminal. The settings screen runs the real
// read-only sign-in checks (`codex login status` and so on) for the vendors
// that are installed.

import { homedir, userInfo } from 'node:os'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// Prints each argument on its own line, and runs on as an agent does (an agent that has ended
// reads as exited, and is not started again when its options change).
const printArgs = join(userData, 'print-args.mjs')
writeFileSync(printArgs, `
if (process.argv.length === 3 && process.argv[2] === '--version') {
  console.log('stand-in 1.2.3')
} else {
  const args = process.argv.slice(2)
  console.log(args.join('\\r\\n'))
  // Under its input box, as Claude Code draws it, the mode it was told to start in.
  const mode = args.includes('--dangerously-skip-permissions') ? 'bypassPermissions' : args[args.indexOf('--permission-mode') + 1]
  const line = { acceptEdits: '⏵⏵ accept edits on', plan: '⏸ plan mode on', manual: '⏸ manual mode on', default: '⏸ manual mode on', auto: '⏵⏵ auto mode on', bypassPermissions: '⏵⏵ bypass permissions on' }[args.includes('--permission-mode') || mode === 'bypassPermissions' ? mode : '']
  if (line) console.log('─'.repeat(20) + '\\r\\n> \\r\\n' + '─'.repeat(20) + '\\r\\n  ' + line)
  process.stdin.resume()
}
`)
const echo = `node "${printArgs}"`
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

// The vendors' own files come from test folders, not this computer's: a
// Claude Code model catalog (the shape of its cache/model-catalog/*-cc.json)
// and settings that start Opus 5.5 at xhigh in Bypass permissions.
const claudeHome = join(userData, 'claude-home')
const levels = ['low', 'medium', 'high', 'xhigh', 'max']
const mainModel = (id, name, short) => ({ id, name, short_name: short, section: 'main', runtime: { effort_levels: levels, default_effort: 'medium' } })
mkdirSync(join(claudeHome, 'cache', 'model-catalog'), { recursive: true })
writeFileSync(
  join(claudeHome, 'cache', 'model-catalog', 'test-org-0000-cc.json'),
  JSON.stringify({
    version: 2,
    catalog: {
      surface: 'cc',
      config: {
        id: 'cc',
        models: [
          mainModel('claude-opus-5-5', 'Opus 5.5', 'Opus'),
          mainModel('claude-fable-5-2', 'Fable 5.2', 'Fable'),
          mainModel('claude-sonnet-5-5', 'Sonnet 5.5', 'Sonnet'),
          mainModel('claude-haiku-5-5', 'Haiku 5.5', 'Haiku'),
          { id: 'claude-opus-4-6', name: 'Opus 4.6', short_name: 'Opus', section: 'overflow', runtime: { effort_levels: ['low', 'medium', 'high', 'max'], default_effort: 'high' } },
          // Of the main section, but not the newest Sonnet: Other model holds it, not the main list.
          mainModel('claude-sonnet-5-4', 'Sonnet 5.4', 'Sonnet'),
        ],
        provider_alias_targets: {
          fable: { default: 'claude-fable-5-2' },
          haiku: { default: 'claude-haiku-5-5' },
          opus: { default: 'claude-opus-5-5' },
          sonnet: { default: 'claude-sonnet-5-5' },
        },
      },
      state: { id: 'cc', model: 'claude-opus-5-5' },
    },
  }),
)
writeFileSync(
  join(claudeHome, 'settings.json'),
  JSON.stringify({ modelSettings: { 'claude-opus-5-5': { effortLevel: 'xhigh' } }, permissions: { defaultMode: 'bypassPermissions' } }),
)
for (const dir of ['codex-home', 'grok-home']) mkdirSync(join(userData, dir))
const env = { ...process.env }
for (const key of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_MODEL', 'CLAUDE_CODE_EFFORT_LEVEL']) delete env[key]

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
/** What `read` gives once it gives something, for up to ten seconds; '' when it has not. */
const onceThere = async (read) => {
  for (const end = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 100))) {
    const found = await read()
    if (found || Date.now() >= end) return found || ''
  }
}
/** The last line of the app's log with `text` in it, once written whole. */
const logLine = (text) => onceThere(() => readFileSync(join(userData, 'logs', 'main.log'), 'utf8').split('\n').slice(0, -1).filter((l) => l.includes(text)).pop())
/** Whether what is saved comes to be as asked: a change is written a moment after it is made, later on a busy computer. False when it has not within ten seconds. */
const savedWhen = async (is) => {
  for (const end = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 100))) {
    if (is(saved())) return true
    if (Date.now() >= end) return false
  }
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    CLAUDE_CONFIG_DIR: claudeHome,
    CODEX_HOME: join(userData, 'codex-home'),
    GROK_HOME: join(userData, 'grok-home'),
    // A key in the environment: never to be written to the log.
    OYAKATA_TEST_API_KEY: 'k3y-in-the-env',
  },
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
  check('settings list the four agents known well', (await page.locator('ul.agent-rows').first().locator('> .agent-row:not(.shell-row)').count()) === 4)
  check('and the shell Shell sessions start', (await page.locator('.shell-row input').getAttribute('placeholder')) === (process.platform === 'win32' ? 'powershell.exe -NoLogo' : '$SHELL -l'))
  const claudeRow = page.locator('.agent-row', { hasText: 'Claude Code' })
  check('the configured command is shown', (await claudeRow.locator('.agent-command').inputValue()) === echo)
  // Wait for every check to finish (each line stops saying "Checking").
  await page.waitForFunction(() => [...document.querySelectorAll('.agent-row .agent-note')].every((n) => !n.textContent.includes('Checking')), null, { timeout: 60_000 })
  const notes = await page.locator('.agent-row .agent-note').allInnerTexts()
  console.log('     sign-in lines:', notes.map((n) => n.trim()).join(' | '))
  const agyRow = page.locator('.agent-row', { hasText: 'Antigravity' })
  check('Antigravity uses agy by default', (await agyRow.locator('.agent-command').getAttribute('placeholder')) === 'agy')
  await agyRow.locator('.agent-command').fill('agy-not-installed-here')
  await agyRow.locator('.agent-command').press('Enter')
  await page.waitForFunction(() => document.body.textContent.includes('agy-not-installed-here was not found'), null, { timeout: 30_000 })
  check('a command that does not exist is reported as not found', true)
  check('the command is saved', await savedWhen((s) => s.settings.commands.antigravity === 'agy-not-installed-here'), JSON.stringify(saved().settings.commands))
  await shot('launch-1-settings.png')
  await page.keyboard.press('Escape')
  check('Escape closes settings', (await page.locator('.modal').count()) === 0)

  // New session with a model and an effort. The folder dialog is answered by the test.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, repo)
  // ＋ New session opens the New session page in the pane: agents as a list, folders, a message box.
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  const agents = await draft.locator('[role=radiogroup][aria-label="Agent"] .pi-label').allInnerTexts()
  // Other agents found on this computer come between the ones known well and the shell (see agents.e2e.mjs).
  check('the page lists every agent and a plain shell', agents.slice(0, 4).join(',') === 'Claude,Codex,Grok Build,Antigravity' && agents.at(-1) === 'Shell', agents.join(','))
  check('the page is not listed in the sidebar', (await page.locator('.sidebar .session').count()) === 0)
  check('without a folder it cannot start', await draft.getByRole('button', { name: /Start chat/ }).isDisabled())
  await draft.getByRole('radio', { name: /Codex/ }).click()
  check('picking an agent frames the pane in its color', (await page.locator('.pane').first().getAttribute('data-vendor')) === 'codex')
  await draft.locator('.model-chip').click()
  const codexModels = await page.locator('.options-menu .menu-list .menu-item').count()
  console.log(`     Codex models offered from its cache: ${codexModels - 1}`)
  await page.keyboard.press('Escape')
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  // With nothing chosen, the chips name what Claude Code starts with: its account's model, and its own settings.
  await page.waitForFunction(() => document.querySelector('.new-page .model-chip')?.textContent === 'Opus 5.5 · xhigh', null, { timeout: 30_000 }).catch(() => {})
  check('the model chip names the default model and its effort', (await draft.locator('.model-chip').innerText()) === 'Opus 5.5 · xhigh', await draft.locator('.model-chip').innerText())
  check('the permission chip names the default mode', (await draft.locator('.permission-chip').innerText()) === 'Bypass permissions', await draft.locator('.permission-chip').innerText())
  // Model, effort and permissions come from the same chips as a running session's.
  await draft.locator('.model-chip').click()
  const draftMenu = page.locator('.options-menu').first()
  await draftMenu.locator('.menu-item', { hasText: 'Haiku' }).waitFor({ timeout: 30_000 })
  check('Claude Code offers its model aliases', (await draftMenu.locator(':scope > .menu-list .menu-item[role="menuitemradio"]').count()) === 5)
  const byLabel = (menu, label) => menu.locator('.menu-item').filter({ has: page.locator('.mi-label', { hasText: new RegExp(`^${label.replace(/[.()]/g, '\\$&')}$`) }) })
  await byLabel(draftMenu, 'Opus 5.5').click()
  await draft.locator('.model-chip').click()
  await page.locator('.options-menu').first().getByRole('menuitem', { name: /Effort/ }).hover()
  await page.locator('.options-menu.submenu').getByRole('menuitemradio', { name: 'high', exact: true }).click()
  await draft.locator('.permission-chip').click()
  check('the permission menu’s Default names the mode', (await page.locator('.options-menu .menu-item .mi-label').first().innerText()) === 'Default (Bypass permissions)')
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Accept edits/ }).click()
  check(
    'the page shows the picked options',
    (await draft.locator('.model-chip').innerText()) === 'Opus 5.5 · high' && (await draft.locator('.permission-chip').innerText()) === 'Accept edits',
    `${await draft.locator('.model-chip').innerText()} / ${await draft.locator('.permission-chip').innerText()}`,
  )
  // Narrow (half a screen, the narrowest window, a pane beside others): the chips go onto a line of
  // their own rather than being cut. Nor does the page name a next start other than its chips show.
  check('the page names no next start other than what its chips show', (await draft.locator('.chip-note').count()) === 0)
  const windowSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  const cutChips = () => page.evaluate(() => {
    const pane = document.querySelector('.pane').getBoundingClientRect()
    return [...document.querySelectorAll('.new-page .new-foot .options-chip')]
      .filter((c) => c.scrollWidth > c.clientWidth || c.getBoundingClientRect().right > pane.right)
      .map((c) => c.textContent)
  })
  const cutWhenNarrow = []
  for (const width of [960, 800]) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, windowSize[1]])
    await page.waitForTimeout(400)
    cutWhenNarrow.push(...(await cutChips()).map((c) => `${c} (window ${width})`))
  }
  await shot('launch-2-new-session-narrow.png')
  await page.evaluate(() => {
    const p = document.querySelector('.pane')
    p.style.width = '300px'
    p.style.flex = '0 0 300px'
  })
  await page.waitForTimeout(300)
  cutWhenNarrow.push(...(await cutChips()).map((c) => `${c} (pane 300px)`))
  await page.evaluate(() => {
    const p = document.querySelector('.pane')
    p.style.width = ''
    p.style.flex = ''
  })
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setSize(s[0], s[1]), windowSize)
  await page.waitForTimeout(400)
  check('on a narrow page the chips are shown whole, not cut off', cutWhenNarrow.length === 0, cutWhenNarrow.join(' | '))
  await draft.getByRole('button', { name: 'Choose a folder…' }).click()
  await draft.locator('[aria-label="Folder"] [aria-checked="true"]').waitFor()
  check('the chosen folder is checked', (await draft.locator('[aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'oyakata')
  await shot('launch-2a-new-session.png')
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  await page.waitForSelector('.pane-foot .model-chip')
  check('the page is gone once started', (await page.locator('.new-page').count()) === 0)
  check('Windows draws the window buttons itself: the page draws none', process.platform !== 'win32' || (await page.locator('.window-buttons').count()) === 0)
  const modelChip = page.locator('.pane-foot .model-chip')
  const permChip = page.locator('.pane-foot .permission-chip')
  // The terminal reports its mode independently of the model, on first start and after a restart.
  const checkMode = async (name, mode) => {
    await page.waitForFunction((expected) => document.querySelector('.pane-foot .permission-chip')?.innerText === expected, mode, { timeout: 15_000 }).catch(() => {})
    const shown = await permChip.innerText()
    check(name, shown === mode, shown)
  }
  await page.waitForFunction(() => document.querySelector('.pane-foot .model-chip')?.textContent === 'Opus 5.5 · high', null, { timeout: 30_000 }).catch(() => {})
  check('the model chip shows the model and effort', (await modelChip.innerText()) === 'Opus 5.5 · high', await modelChip.innerText())
  await checkMode('the permission chip shows the mode', 'Accept edits')
  const chipBox = await permChip.boundingBox()
  const modelBox = await modelChip.boundingBox()
  const paneBox = await page.locator('.pane').boundingBox()
  check(
    'the chips sit at the bottom right of the pane, model then permissions',
    paneBox.x + paneBox.width - (chipBox.x + chipBox.width) < 16 && paneBox.y + paneBox.height - (chipBox.y + chipBox.height) < 16 && modelBox.x < chipBox.x,
  )
  // A narrow pane (half a small window): the chips wrap onto a second line instead of being cut off.
  await page.evaluate(() => {
    const p = document.querySelector('.pane')
    p.style.width = '200px'
    p.style.flex = '0 0 200px'
  })
  await page.waitForTimeout(300)
  const cutOff = await page.evaluate(() => [...document.querySelectorAll('.pane-foot .options-chip')].filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.textContent))
  check('in a narrow pane the chips are shown whole, not cut off', cutOff.length === 0, cutOff.join(' | '))
  await page.evaluate(() => {
    const p = document.querySelector('.pane')
    p.style.width = ''
    p.style.flex = ''
  })
  // The same with two panes side by side in the narrowest window the app allows.
  await page.locator('.pane').first().locator('button[aria-label="Pane options"]').click()
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  await app.evaluate(({ BrowserWindow }, h) => BrowserWindow.getAllWindows()[0].setSize(800, h), windowSize[1])
  await page.waitForTimeout(500)
  const halved = await page.evaluate(() => {
    const foot = document.querySelector('.pane-foot')
    const pane = foot.closest('.pane').getBoundingClientRect()
    const chips = [...foot.querySelectorAll('button')]
    return {
      paneWidth: Math.round(pane.width),
      count: chips.length,
      cut: chips
        .filter((c) => {
          const r = c.getBoundingClientRect()
          return c.scrollWidth > c.clientWidth || r.left < pane.left || r.right > pane.right || r.bottom > pane.bottom
        })
        .map((c) => c.textContent),
    }
  })
  await shot('launch-2-session-halved.png')
  check('in half of the narrowest window every chip is shown whole', halved.paneWidth < 600 && halved.count >= 2 && halved.cut.length === 0, JSON.stringify(halved))
  await page.locator('.pane').nth(1).getByRole('button', { name: 'Close pane' }).click()
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setSize(s[0], s[1]), windowSize)
  await page.waitForTimeout(500)
  const termLines = async () => (await page.locator('.pane .xterm-rows').innerText()).split('\n').map((l) => l.trim())
  const waitForLine = (text) =>
    page.waitForFunction((t) => [...document.querySelectorAll('.pane .xterm-rows > div')].some((r) => r.textContent.trim() === t), text, { timeout: 30_000 })
  await waitForLine('acceptEdits')
  let lines = await termLines()
  const at = lines.indexOf('--model')
  check('the command line has --model opus --effort high', at >= 0 && lines[at + 1] === 'opus' && lines[at + 2] === '--effort' && lines[at + 3] === 'high', lines.slice(at, at + 4).join(' '))
  const pm = lines.indexOf('--permission-mode')
  check('the command line has --permission-mode acceptEdits', pm >= 0 && lines[pm + 1] === 'acceptEdits')
  check('the session keeps its options', await savedWhen((s) => JSON.stringify(s.sessions[0]?.launch) === JSON.stringify({ model: 'opus', effort: 'high', permission: 'acceptEdits' })), JSON.stringify(saved().sessions[0]?.launch))
  await shot('launch-2-session.png')

  // The model chip: a list of models, with Effort as a submenu. Picking applies at once.
  await modelChip.click()
  const menu = page.locator('.options-menu').first()
  await menu.waitFor()
  const menuBox = await menu.boundingBox()
  check('the menu opens above the chip', menuBox.y + menuBox.height <= modelBox.y + 1)
  // The model list comes from the sign-in check, which may still be running.
  await menu.locator('.menu-item', { hasText: 'Haiku' }).waitFor({ timeout: 30_000 })
  const items = await menu.locator(':scope > .menu-list .menu-item[role="menuitemradio"] .mi-label').allInnerTexts()
  check(
    'the menu names the default and what each alias is now, in Claude Code’s order',
    items.join(',') === 'Default (Opus 5.5),Opus 5.5,Fable 5.2,Sonnet 5.5,Haiku 5.5',
    items.join(','),
  )
  check('the main list holds the newest of each family only, with no “Latest” line', items.every((n) => !n.includes('5.4')) && (await menu.locator('.menu-item .mi-detail', { hasText: 'Latest' }).count()) === 0)
  check('the current model is checked', (await menu.locator('.menu-item[aria-checked="true"] .mi-label').first().innerText()) === 'Opus 5.5')
  await menu.getByRole('menuitem', { name: /Effort/ }).hover()
  const sub = page.locator('.options-menu.submenu')
  await sub.waitFor()
  const subBox = await sub.boundingBox()
  check('the Effort submenu opens to the left', subBox.x + subBox.width <= menuBox.x + 1)
  check(
    'its Default names the level Claude Code’s settings give this model',
    (await sub.locator('.menu-item .mi-label').first().innerText()) === 'Default (xhigh)' &&
      (await sub.locator('.menu-item .mi-detail').first().innerText()) === 'As configured for Claude Code',
  )
  await shot('launch-3-model-menu.png')
  await sub.getByRole('menuitemradio', { name: 'max' }).click()
  check('the menu closes after picking', (await page.locator('.options-menu').count()) === 0)
  check('the model chip shows the new effort', (await modelChip.innerText()) === 'Opus 5.5 · max', await modelChip.innerText())
  await waitForLine('max')
  lines = await termLines()
  check('the restart passes --effort max', lines[lines.indexOf('--effort') + 1] === 'max')

  // The permission chip: a list of modes with what each does.
  await permChip.click()
  await page.locator('.options-menu').waitFor()
  await shot('launch-4-permission-menu.png')
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Plan mode/ }).click()
  // Started again in it: the chip names it once the agent shows it.
  await checkMode('the permission chip shows the new mode', 'Plan mode')
  await waitForLine('plan')
  lines = await termLines()
  check('the restart passes --permission-mode plan', lines[lines.indexOf('--permission-mode') + 1] === 'plan')

  // Number keys pick a model.
  await modelChip.click()
  await page.locator('.options-menu .menu-item', { hasText: 'Sonnet' }).waitFor()
  await page.keyboard.press('3')
  check('pressing 3 picks the third model', (await modelChip.innerText()) === 'Sonnet 5.5 · max', await modelChip.innerText())
  check('the new options are saved', await savedWhen((s) => JSON.stringify(s.sessions[0]?.launch) === JSON.stringify({ model: 'sonnet', effort: 'max', permission: 'plan' })), JSON.stringify(saved().sessions[0]?.launch))

  // A short window: the model list scrolls inside the menu and nothing is cut off at the top; a submenu is not clipped.
  const tall = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(300, 200); w.setSize(w.getSize()[0], 330) })
  await page.waitForFunction(() => window.innerHeight < 420)
  await modelChip.click()
  const shortMenu = page.locator('.options-menu').first()
  await shortMenu.waitFor()
  await shortMenu.locator('.menu-item', { hasText: 'Haiku' }).waitFor({ timeout: 30_000 })
  const shortBox = await shortMenu.boundingBox()
  check('in a short window the menu stays inside it', shortBox.y >= 0 && shortBox.y + shortBox.height <= (await page.evaluate(() => window.innerHeight)), JSON.stringify(shortBox))
  check('and its model list scrolls', await shortMenu.locator('.menu-scroll').evaluate((el) => el.scrollHeight > el.clientHeight))
  await shortMenu.getByRole('menuitem', { name: /Effort/ }).hover()
  check('a submenu still opens beside it', await page.locator('.options-menu.submenu').waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press('Escape')
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), tall)
  await page.waitForFunction((h) => window.innerHeight > h, 400)

  // Older models are under Other model, as in Claude Code's own picker.
  await modelChip.click()
  const otherOpener = page.locator('.options-menu').first().getByRole('menuitem', { name: /Other model/ })
  await otherOpener.focus()
  await page.keyboard.press('ArrowRight')
  const other = page.locator('.options-menu.submenu')
  await other.waitFor()
  check('Other model lists the older models', (await other.locator('.menu-item .mi-label').allInnerTexts()).join(',') === 'Opus 4.6,Sonnet 5.4')
  const olderModel = other.getByRole('menuitemradio', { name: 'Opus 4.6' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-keyshortcuts') === '1')
  await page.keyboard.press('ArrowLeft')
  check('Left returns to the model list', (await other.count()) === 0 && await otherOpener.evaluate((el) => el === document.activeElement))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-keyshortcuts') === '1')
  check('the older model shows its number key', (await olderModel.getAttribute('aria-keyshortcuts')) === '1')
  await page.keyboard.press('1')
  check('picking one names it on the chip', (await modelChip.innerText()) === 'Opus 4.6 · max', await modelChip.innerText())
  await waitForLine('claude-opus-4-6')
  await modelChip.click()
  check('and it shows as chosen in the main list', (await page.locator('.options-menu .menu-item[aria-checked="true"] .mi-label').first().innerText()) === 'Opus 4.6')
  await page.keyboard.press('3')
  await waitForLine('sonnet')

  // Escape closes a menu without changing anything.
  await permChip.click()
  await page.locator('.options-menu').waitFor()
  await modelChip.click()
  check('opening one menu closes the other', (await page.locator('.options-menu').count()) === 1)
  await page.keyboard.press('Escape')
  check('Escape closes the menu', (await page.locator('.options-menu').count()) === 0)
  await checkMode('nothing changed', 'Plan mode')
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
  // Started in Accept edits, then Plan mode picked on the running session's chip.
  check('Plan mode picked in the session is not offered to the next one', (await page2.locator('.permission-chip').innerText()) === 'Accept edits', await page2.locator('.permission-chip').innerText())
  check('a project’s ＋ opens the page with that folder', (await page2.locator('[aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'oyakata')
  check('it opens as a new tab of the full pane', (await page.locator('.pane').first().locator('.tab').count()) === 2)
  await page.locator('.pane').first().getByRole('button', { name: 'Cancel' }).click()
  check('Cancel closes the page', (await page.locator('.new-page').count()) === 0)
  check('and leaves nothing behind', await savedWhen((s) => s.sessions.length === 1) && (await page.locator('.pane .tab').count()) === 1)

  // A mode picked on the running session's chip is what the next new session in its folder offers.
  await permChip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Auto/ }).click()
  await waitForLine('auto')

  // A pane's ＋ opens the page as a new tab there, in that pane's folder. A first message starts it.
  await page.locator('.pane').first().getByRole('button', { name: 'New session in this pane' }).click()
  await page.locator('.new-page').waitFor()
  check('the pane’s ＋ uses the pane’s folder', (await page.locator('.new-page [aria-label="Folder"] [aria-checked="true"] .pi-label').innerText()) === 'oyakata')
  check('a permission mode picked in the session is offered to the next one', (await page.locator('.new-page .permission-chip').innerText()) === 'Auto', await page.locator('.new-page .permission-chip').innerText())
  await page.locator('.new-page').getByRole('radio', { name: /Shell/ }).click()
  const box = page.locator('.new-page textarea')
  await box.fill('echo first-message-ok')
  await shot('launch-7-new-tab.png')
  await box.press('Enter')
  await waitForLine('first-message-ok')
  check('the first message is sent once the session has started', true)
  await savedWhen((s) => s.sessions.some((x) => x.vendor === 'shell' && !x.draft))
  check('the mode picked in the session is remembered for its folder only', await savedWhen((s) => JSON.stringify(Object.values(s.settings.rememberedPermissions ?? {})) === JSON.stringify([{ claude: 'auto' }]) && s.settings.newSessionDefaults?.claude?.permission === 'acceptEdits'), JSON.stringify(saved().settings))
  const started = saved().sessions.find((x) => x.vendor === 'shell')
  check('the title comes from the first message', started?.title === 'echo first-message-ok', started?.title)
  check('a started session is listed in the sidebar', (await page.locator('.sidebar .session').count()) === 2)

  // Plan mode is for the session started in it: the next one is offered the mode it would have been before.
  const another = async () => {
    await page.locator('.pane').first().getByRole('button', { name: 'New session in this pane' }).click()
    await page.locator('.new-page').waitFor()
    await page.locator('.new-page').getByRole('radio', { name: /^Claude/ }).click()
    return page.locator('.new-page .permission-chip')
  }
  const planChip = await another()
  await planChip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Plan mode/ }).click()
  check('Plan mode is picked on the page', (await planChip.innerText()) === 'Plan mode', await planChip.innerText())
  await page.locator('.new-page textarea').fill('plan it')
  await page.locator('.new-page textarea').press('Enter')
  let plannedStart = false
  for (const end = Date.now() + 20_000; !plannedStart && Date.now() < end; await page.waitForTimeout(200)) plannedStart = saved().sessions.some((x) => !x.draft && x.vendor === 'claude' && x.title === 'plan it' && x.launch?.permission === 'plan')
  check('the session starts in Plan mode', plannedStart)
  const afterPlan = await (await another()).innerText()
  check('a session started in Plan mode does not offer it to the next one', afterPlan === 'Auto', afterPlan)
  check('nor makes it the default', saved().settings.newSessionDefaults?.claude?.permission === 'acceptEdits' && JSON.stringify(Object.values(saved().settings.rememberedPermissions ?? {})) === JSON.stringify([{ claude: 'auto' }]), JSON.stringify(saved().settings))
  await page.locator('.pane').first().getByRole('button', { name: 'Cancel' }).click()

  // About: the facts only, one a line, ready to copy into a bug report.
  await page.evaluate(() => window.oyakata.menuAction('about'))
  const about = await onceThere(() => app.evaluate(() => globalThis.oyakataTestAbout ?? ''))
  const names = about.split('\n').slice(1).map((l) => l.split(':')[0])
  check(
    'About lists the version, commit (when built in its own repository), date, runtimes, system and license',
    about.startsWith('Oyakata Dev\n') && /^Version,(Commit,)?Date,Electron,Chromium,Node\.js,V8,OS,License$/.test(names.join(',')),
    about,
  )

  // Help: a local report draft and the logs, then help and build information.
  await page.locator('.app-menu-button').click()
  await page.getByRole('menuitem', { name: 'Help' }).click()
  const helpItems = (await page.locator('.app-menu-sub .app-menu-item > span:first-child').allInnerTexts()).join(',')
  check('Help lists the problem report, the report template, logs, diagnostic bundle, shortcuts, about and updates', helpItems === 'Report a problem…,Copy problem report template,Open logs folder,Save diagnostic bundle…,Keyboard shortcuts,About Oyakata,Check for updates…', helpItems)
  await page.locator('.app-menu-sub').getByRole('menuitem', { name: 'Copy problem report template' }).click()
  const report = await app.evaluate(async () => {
    for (let i = 0; i < 30; i++) {
      if (globalThis.oyakataTestClipboard?.includes('**What happened**')) return globalThis.oyakataTestClipboard
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return ''
  })
  check('the report template copies build facts locally', report.includes('**What happened**') && report.includes('**Steps to make it happen again**') &&
    report.includes(about.split('\n')[1]) && !report.includes(userData))
  await page.locator('.app-menu-button').click()
  await page.getByRole('menuitem', { name: 'Help' }).click()
  await page.locator('.app-menu-sub').getByRole('menuitem', { name: 'Open logs folder' }).click()
  const opened = await onceThere(() => app.evaluate(() => globalThis.oyakataTestOpened ?? ''))
  check('Open logs folder opens the logs in the app’s data folder', opened === join(userData, 'logs'), opened)
  await page.locator('.app-menu-button').click()
  await page.getByRole('menuitem', { name: 'Help' }).click()
  await page.locator('.app-menu-sub').getByRole('menuitem', { name: 'Save diagnostic bundle…' }).click()
  const bundle = await app.evaluate(async () => {
    const deadline = Date.now() + 30_000
    while (!globalThis.oyakataTestDiagnostics && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
    return globalThis.oyakataTestDiagnostics ?? []
  })
  const summary = bundle.find((f) => f.name === 'about.txt')?.data ?? ''
  check('the bundle reports the configured agent version', /^Claude: stand-in 1\.2\.3$/m.test(summary))
  check('the bundle includes the shell session only in the session list', /^session \d+: shell,/m.test(summary) && !/^Shell:/m.test(summary))
  const bundleText = bundle.map((f) => f.data).join(' ')
  check('the diagnostic bundle holds the facts, with the data folder and the user name hidden', bundle.some((f) => f.name === 'about.txt') && bundleText.includes('Version:') && !bundleText.includes(userData) && !bundleText.includes(userInfo().username), bundle.map((f) => f.name).join(','))
  const log = existsSync(join(userData, 'logs', 'main.log')) ? readFileSync(join(userData, 'logs', 'main.log'), 'utf8') : ''
  check('where the log says when the app started and on what', /Oyakata [\d.]+ started \(\w+ \w+, Electron [\d.]+\)/.test(log), log.split('\n')[0])
  await app.evaluate(() => console.error('A test error, %d', 42))
  let logged = false
  for (const end = Date.now() + 3000; !logged && Date.now() < end; await page.waitForTimeout(100)) logged = readFileSync(join(userData, 'logs', 'main.log'), 'utf8').includes('error A test error, 42')
  check('and an error of the app is written there', logged)
  // Nothing secret: a key from the environment, a token, a secret address, a named password.
  await app.evaluate(() =>
    console.error('Failed: env k3y-in-the-env, token %s, at http://127.0.0.1:5000/hook/%s?event=Stop, password=hunter2!', 'f'.repeat(64), 'a1b2c3d4e5f6a7b8c9d0'),
  )
  const tail = await logLine('Failed: env')
  check(
    'nothing secret is written to it (a key from the environment, a token, a secret address, a password)',
    tail.includes('Failed: env') && !/k3y-in-the-env|f{64}|a1b2c3d4e5f6a7b8c9d0|hunter2/.test(tail) && tail.includes('http://127.0.0.1:5000/hook/'),
    tail,
  )
  // The home folder's path holds the user's name: written as ~.
  await app.evaluate((_electron, path) => console.error('Cannot open %s', path), join(homedir(), 'private-folder'))
  const homed = await logLine('Cannot open')
  check('the home folder is written as ~ there', homed.includes('Cannot open ~') && !homed.includes(homedir()), homed)
  // Bounded while the app runs: past 1 MB it is put aside and a new one begun.
  await app.evaluate(() => {
    for (let i = 0; i < 700; i++) console.warn(`filler ${i} `.padEnd(1800, '.'))
  })
  let turned = false
  for (const end = Date.now() + 5000; !turned && Date.now() < end; await page.waitForTimeout(100)) turned = existsSync(join(userData, 'logs', 'main.old.log'))
  const size = existsSync(join(userData, 'logs', 'main.log')) ? readFileSync(join(userData, 'logs', 'main.log')).length : -1
  check('a log past 1 MB is put aside while the app runs, and a new one begun', turned && size >= 0 && size < 1024 * 1024, `old: ${turned}, new: ${size} bytes`)
  // The one put aside before is kept too (a week's log should not be lost to a noisy hour).
  await app.evaluate(() => {
    for (let i = 0; i < 700; i++) console.warn(`filler ${i} `.padEnd(1800, '.'))
  })
  let kept = false
  for (const end = Date.now() + 5000; !kept && Date.now() < end; await page.waitForTimeout(100)) kept = existsSync(join(userData, 'logs', 'main.old.2.log'))
  check('the log put aside before is kept as the next older one', kept)
  // A quit on purpose leaves a line, so a start without one can be told as a crash.
  await app.close()
  const closing = readFileSync(join(userData, 'logs', 'main.log'), 'utf8').trimEnd().split('\n').pop() ?? ''
  check('quitting on purpose writes a quit line', /^\S+ info Oyakata [\d.]+ quit$/.test(closing), closing)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
