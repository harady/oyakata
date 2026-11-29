// End-to-end check of the `oyakata` command inside a session: it renames the
// session it runs in and the workbench on screen that shows it, and starts
// another session beside it. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The session is a plain shell, and the
// command is typed into its terminal as a person or an agent would.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
// Japanese in the data folder's name, as in a Windows user name: the launchers must still find their script.
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-日本語-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// Claude Code's session files live here, so names given with `/rename` can be written by the test.
const claudeDir = mkdtempSync(join(tmpdir(), 'oyakata-e2e-claude-'))
mkdirSync(join(claudeDir, 'sessions'))
const CONVERSATION = '0f0e0d0c-1111-4222-8333-444455556666'
const claudeFile = (o) =>
  writeFileSync(join(claudeDir, 'sessions', '4242.json'), JSON.stringify({ pid: 4242, sessionId: CONVERSATION, cwd: repo, updatedAt: Date.now(), ...o }))

// The session is shown in both workbenches; "Review" is on screen, so it is the one renamed.
// The Claude Code session is in no workbench, so it is listed but never started.
const pane = (id) => ({ kind: 'pane', id, sessionId: 's_cli' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_cli', vendor: 'shell', cwd: repo, title: 'Shell', createdAt: Date.now() },
      { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Claude Code', createdAt: Date.now() - 1000, vendorSessionId: CONVERSATION },
    ],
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeDir },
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
  check('the sidebar shows the new name', (await page.locator('.s-title', { hasText: 'Login fix' }).count()) === 1)
  check('the new name is saved', saved().sessions[0].title === 'Login fix')

  await run('oyakata workbench rename --name Auth')
  const wbRenamed = await waitForText(/Renamed the workbench "Review" to "Auth"/)
  check('the command renames the workbench on screen', wbRenamed, wbRenamed ? '' : (await terminalText()).slice(-300))
  await page.waitForTimeout(800)
  check('the other workbench keeps its name', saved().workbenches.map((w) => w.name).join(',') === 'Main,Auth', saved().workbenches.map((w) => w.name).join(','))

  // cmd reads oyakata.cmd in the console's code page, which a path written into it would not survive.
  await run('cmd /c oyakata session rename "From cmd"')
  check('cmd runs the command from a folder with Japanese in its name', await waitForText(/Renamed the session to "From cmd"/), (await terminalText()).slice(-300))

  await run('oyakata session rename')
  check('a missing name is explained', await waitForText(/give the new name/))
  await run('oyakata help')
  check('help lists the commands', await waitForText(/workbench rename <name>/))

  // A session's address works only for that session: its token cannot speak for another.
  await run('Write-Output ("URL=" + $env:OYAKATA_CLI_URL + "=END")')
  await waitForText(/URL=http\S+=END/)
  const cliUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  check('the session’s address carries its own token and ID', /\/cli\/[0-9a-f]{64}\?session=s_cli$/.test(cliUrl), cliUrl)
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const asOther = await post(cliUrl.replace('session=s_cli', 'session=s_claude'), { session: 's_claude', args: ['session', 'rename', 'Taken'] })
  check('another session’s ID with this token is refused', asOther.status === 404, String(asOther.status))
  const inBody = await post(cliUrl, { session: 's_claude', args: ['session', 'rename', 'Taken'] }).then((r) => r.json())
  check('naming another session in the body is refused', inBody.ok === false && inBody.message === 'oyakata: a session can only change itself', JSON.stringify(inBody))
  await page.waitForTimeout(500)
  check('the other session keeps its name', saved().sessions.find((s) => s.id === 's_claude').title === 'Claude Code')

  // Claude Code's `/rename`: a name the person gave shows; the name it makes up from the folder does not.
  const claudeTitle = () => saved().sessions.find((s) => s.id === 's_claude').title
  claudeFile({ name: 'oyakata-3c', nameSource: 'derived', nameSince: Date.now() })
  await page.waitForTimeout(1500)
  check('a name Claude Code made up does not replace the tab name', claudeTitle() === 'Claude Code', claudeTitle())
  claudeFile({ name: 'Release notes', nameSource: 'user', nameSince: Date.now() })
  const shown = await page
    .locator('.s-title', { hasText: 'Release notes' })
    .waitFor({ timeout: 5_000 })
    .then(() => true, () => false)
  check('a name given with /rename shows in the sidebar', shown)
  await page.waitForTimeout(800)
  check('the /rename name is saved', claudeTitle() === 'Release notes', claudeTitle())

  // In the app: double-click the tab's name, as a workbench's, or Rename… from its right-click menu.
  const shellSaved = () => saved().sessions.find((s) => s.id === 's_cli')
  const tabTitle = page.locator('.pane .tab-title').first()
  const edit = page.getByRole('textbox', { name: 'Session name' })
  await tabTitle.dblclick()
  check('double-clicking the tab name opens it for editing, all selected', await edit.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length))
  await edit.fill('Typed in the tab')
  await edit.press('Enter')
  await page.waitForTimeout(800)
  check('Enter keeps the new name on the tab', (await tabTitle.textContent()) === 'Typed in the tab', await tabTitle.textContent())
  check('the name is saved with when it was chosen', shellSaved().title === 'Typed in the tab' && shellSaved().titleSince > 0, JSON.stringify(shellSaved()))
  const since = shellSaved().titleSince
  await tabTitle.dblclick()
  await edit.fill('Not this')
  await edit.press('Escape')
  await page.waitForTimeout(800)
  check('Escape keeps the old name', (await tabTitle.textContent()) === 'Typed in the tab' && shellSaved().titleSince === since)
  await tabTitle.dblclick()
  await edit.press('Enter')
  await page.waitForTimeout(800)
  check('an unchanged name is not a new choice', shellSaved().titleSince === since)
  await page.locator('.pane .tab').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitemradio', { name: /^Rename…/ }).click()
  await edit.fill('From the menu')
  await edit.press('Enter')
  await page.waitForTimeout(800)
  check('Rename… in the tab menu edits the name in place', (await tabTitle.textContent()) === 'From the menu' && shellSaved().title === 'From the menu')

  // Japanese input: Enter and Esc while a conversion is open belong to the conversion.
  const imeKey = (locator, key) =>
    locator.evaluate((el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, isComposing: true, keyCode: 229, bubbles: true, cancelable: true })), key)
  // Anywhere on the tab opens the box, here its left edge, off the name.
  await page.locator('.pane .tab').first().dblclick({ position: { x: 4, y: 8 } })
  check('double-clicking anywhere on the tab opens its name', await edit.waitFor({ timeout: 2_000 }).then(() => true, () => false))
  await edit.fill('りりーす')
  await imeKey(edit, 'Enter')
  await imeKey(edit, 'Escape')
  await page.waitForTimeout(300)
  check('Enter and Esc during a Japanese conversion leave the box open', (await edit.isVisible()) && (await edit.inputValue()) === 'りりーす')
  await edit.press('Enter')
  await page.waitForTimeout(800)
  check('the Japanese name is kept', shellSaved().title === 'りりーす', shellSaved().title)
  check('the keyboard goes back to the session', await page.evaluate(() => !!document.activeElement?.closest('.xterm')))
  // An empty name is not a name; a click elsewhere keeps what was typed, as on a workbench.
  await tabTitle.dblclick()
  await edit.fill('   ')
  await edit.press('Enter')
  await page.waitForTimeout(800)
  check('an empty name leaves the old one', shellSaved().title === 'りりーす' && (await tabTitle.textContent()) === 'りりーす')
  await tabTitle.dblclick()
  await edit.fill('Clicked away')
  await page.locator('.sidebar, .side').first().click({ position: { x: 20, y: 400 } })
  await page.waitForTimeout(800)
  check('a click elsewhere keeps the new name', shellSaved().title === 'Clicked away', shellSaved().title)

  // The workbench's name box takes the same care with Japanese input.
  await page.locator('.workbench', { hasText: 'Main' }).dblclick()
  const wbEdit = page.getByRole('textbox', { name: 'Workbench name' })
  await wbEdit.fill('作業台')
  await imeKey(wbEdit, 'Enter')
  await page.waitForTimeout(300)
  check('a workbench name stays open on Enter during a Japanese conversion', await wbEdit.isVisible())
  await wbEdit.press('Enter')
  await page.waitForTimeout(800)
  check('and keeps the name on the next Enter', saved().workbenches.some((w) => w.name === '作業台'), saved().workbenches.map((w) => w.name).join(','))

  // Another session started from this one: a tab beside it, unread, started at once (its first
  // command runs), while this one stays shown.
  const helperDir = join(userData, 'helper')
  mkdirSync(helperDir)
  await run(`oyakata session new --agent shell --cwd "${helperDir}" --name Helper --message "Write-Output ('started' + '-by-cli')"`)
  check('session new says it started the session', await waitForText(/Started "Helper" \(Shell\) in /), (await terminalText()).slice(-300))
  const helperTab = page.locator('.pane .tab', { hasText: 'Helper' })
  check('it opens as a tab beside this one, which stays shown', (await helperTab.count()) === 1 && (await page.locator('.pane .tab.on .tab-title').innerText()) === 'Clicked away', await page.locator('.pane header').first().innerText())
  check('it stands out as unread', (await page.locator('.sidebar .session.unread', { hasText: 'Helper' }).count()) === 1)
  await page.waitForTimeout(800)
  const helper = saved().sessions.find((s) => s.title === 'Helper')
  check('saying who started it', helper?.startedBy === 'Clicked away' && helper.cwd === helperDir, JSON.stringify(helper))
  await helperTab.click()
  check('it was started at once, and ran its first command', await waitForText(/started-by-cli/), (await terminalText()).slice(-300))
  await page.locator('.pane .tab', { hasText: 'Clicked away' }).click()
  // A folder that is not there is refused; one session starts at most 3 in a minute.
  await run('oyakata session new --agent shell --cwd ./no-such-folder')
  check('a folder that is not there is refused', await waitForText(/the folder is not there/), (await terminalText()).slice(-300))
  await run(`oyakata session new --agent shell --cwd "${helperDir}" --name Second`)
  await waitForText(/Started "Second"/)
  await run(`oyakata session new --agent shell --cwd "${helperDir}" --name Third`)
  await waitForText(/Started "Third"/)
  await run(`oyakata session new --agent shell --cwd "${helperDir}" --name Fourth`)
  check('a fourth within a minute is refused', await waitForText(/started 3 sessions in the last minute/), (await terminalText()).slice(-300))
  check('and is not made', !saved().sessions.some((s) => s.title === 'Fourth'))
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(claudeDir, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
