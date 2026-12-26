// End-to-end check of the Install and Sign in buttons of the New session page: each opens a
// terminal tab with the command typed and not run, and the page asks about the agent again when
// it is come back to. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/agent-setup.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { advancePageTime } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const root = tempFolder()
const userData = join(root, 'data')
const work = join(root, 'work')
mkdirSync(userData)
mkdirSync(work)
const windows = process.platform === 'win32'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}

const standIn = (name, body) => {
  const file = join(root, `${name}.mjs`)
  writeFileSync(file, body)
  return file
}
// Signing in to it fails until `letIn` is there, and writes `signedIn` then.
const letIn = join(root, 'let-in')
const signedIn = join(root, 'signed-in')
const newerCodex = join(root, 'newer-codex')
const codexSignedOut = `${windows ? `"${process.execPath}"` : 'node'} "${standIn('codex-signed-out', `
import { existsSync, writeFileSync } from 'node:fs'
const line = process.argv.slice(2).join(' ')
if (line === '--version') console.log('codex-cli ' + (existsSync(${JSON.stringify(newerCodex)}) ? '0.126.0' : '0.125.0'))
if (line === 'login status') { const ok = existsSync(${JSON.stringify(signedIn)}); console.log(ok ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(ok ? 0 : 1) }
if (line === 'login') {
  const ok = existsSync(${JSON.stringify(letIn)})
  if (ok) writeFileSync(${JSON.stringify(signedIn)}, '')
  console.log(ok ? 'Successfully signed in' : 'Sign-in failed: no answer')
  process.exit(ok ? 0 : 1)
}
`)}"`
const brokenHelper = `node "${standIn('helper-missing', "console.log('helper: command not found')")}"`
const installedVersion = join(root, 'installed-version')
const ranUpdate = join(root, 'ran-update')
writeFileSync(installedVersion, '1.2.9')
const agy = `node "${standIn('agy', `
import { readFileSync, writeFileSync } from 'node:fs'
const arg = process.argv[2]
if (arg === '--version') console.log(readFileSync(${JSON.stringify(installedVersion)}, 'utf8'))
if (arg === 'models') console.log('gemini-demo-high\\tGemini Demo (High)')
if (arg === 'update') writeFileSync(${JSON.stringify(ranUpdate)}, 'ran')
`)}"`
// A Claude Code that is not there until `install` below writes it.
const claudeLater = join(root, windows ? 'claude-later.cmd' : 'claude-later')
const startedLater = join(root, 'started-later')
const install = () => {
  const script = standIn('claude-later-body', `import { writeFileSync } from 'node:fs'\nif (process.argv.slice(2).join(' ') === 'auth status') { console.log(JSON.stringify({ loggedIn: false })); process.exit(1) }\nif (!process.argv.includes('--version')) writeFileSync(${JSON.stringify(startedLater)}, 'started')\n`)
  writeFileSync(claudeLater, windows ? `@node "${script}" %*\r\n` : `#!/bin/sh\nexec node "${script}" "$@"\n`)
  if (!windows) chmodSync(claudeLater, 0o755)
}

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb',
    settings: { trustedFolders: [work], commands: { claude: claudeLater, codex: codexSignedOut, grok: brokenHelper, antigravity: agy } },
  }),
)

const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_AGY_RELEASE: '1.2.10', OYAKATA_TEST_CODEX_RELEASE: '0.180.0' }
if (windows) {
  // Reproduce a Windows installation with PowerShell last on PATH.
  const key = Object.keys(env).find(name => name.toLowerCase() === 'path')
  const folders = env[key].split(';').filter(dir => !existsSync(join(dir, 'powershell.exe')))
  env[key] = [...folders, join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0')].join(';')
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.waitForSelector('.pane .xterm')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const bots = page.locator('.side-section.bots')
  check('before any agent was started, the Bots group is only its way in', await bots.locator('.bots-new').isVisible() && !(await bots.innerText()).includes('Hide this group'))
  const agents = page.locator('.new-page').getByRole('radiogroup', { name: 'Agent' })
  const next = page.locator('.new-page .agent-next')
  // The terminal in front, its wrapped lines joined.
  const screen = async () => (await page.locator('.pane .xterm-rows:visible').first().innerText().catch(() => '')).replace(/\n/g, '').trimEnd()
  const backToPage = () => page.locator('.pane [role="tab"]', { hasText: 'New session' }).click()

  await agents.getByRole('radio', { name: /Claude/ }).click()
  const installButton = next.getByRole('button', { name: 'Install', exact: true })
  check('an agent not installed here has an Install button', await until(async () => (await installButton.count()) === 1))
  const start = page.locator('.new-page button.start')
  check('a missing command blocks starting', await start.isDisabled())
  await installButton.click()
  const installLine = windows ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'
  check('a terminal tab opens with the installer typed', await until(async () => (await screen()).endsWith(installLine)), (await screen()).slice(-300))
  await sleep(2000)
  check('and it is not run: Enter is left to the person', (await screen()).endsWith(installLine), (await screen()).slice(-300))
  const line = page.locator('.setup-next:visible')
  check('a line above it says to press Enter, and where to go next', (await line.locator('span').innerText()) === 'Press Enter to install Claude Code. When it is done, go back to New session.')
  check('the tab says what it is for', (await page.locator('.pane [role="tab"]', { hasText: 'Install Claude' }).count()) === 1)

  install()
  // Age the setup request past the ten-second limit before returning to the page.
  await advancePageTime(page, 10_000)
  await line.getByRole('button', { name: 'Back to New session' }).click()
  check('its button goes back to the page', await until(() => page.locator('.new-page').isVisible()))
  const signInButton = next.getByRole('button', { name: 'Sign in', exact: true })
  check('back on the page, it is asked again: installed, it now needs signing in', await until(async () => (await signInButton.count()) === 1), await next.innerText().catch(() => ''))

  check('installing makes the same draft startable without relaunching', await until(() => start.isEnabled()))
  await agents.getByRole('radio', { name: /Grok/ }).click()
  await next.getByRole('button', { name: 'Check again' }).waitFor()
  check('a missing helper in the sign-in output cannot block an installed CLI',
    await start.isEnabled() && (await next.innerText()).includes('Could not check'))
  // Grok's own words with no account.
  standIn('helper-missing', "console.log('You are not authenticated.\\n\\nDefault model: default\\n\\nAvailable models:\\n  * default (default)')")
  await next.getByRole('button', { name: 'Check again' }).click()
  check('a Grok Build that says it is signed out has a Sign in button, and can still be started',
    await until(async () => (await signInButton.count()) === 1) && (await next.innerText()).includes('in a terminal to sign in') && await start.isEnabled(), await next.innerText().catch(() => ''))
  await agents.getByRole('radio', { name: /Codex/ }).click()
  check('an agent signed out has a Sign in button', await until(async () => (await signInButton.count()) === 1))
  await signInButton.click()
  // A quoted program is only a text to PowerShell without its `&`.
  const signInLine = `${windows ? '& ' : ''}${codexSignedOut} login`
  check('a terminal tab opens with the sign-in typed', await until(async () => (await screen()).endsWith(signInLine)), (await screen()).slice(-300))
  await sleep(2000)
  check('the line is about signing in there', (await line.locator('span').innerText()).startsWith('Press Enter to sign in to Codex.'))
  check('and it is not run either', (await screen()).endsWith(signInLine), (await screen()).slice(-300))

  // The person presses Enter; a sign-in that failed leaves its terminal in the list, to be read.
  const rows = page.locator('.session', { hasText: 'Sign in to Codex' })
  const run = async (said) => {
    await page.locator('.pane .xterm-helper-textarea:visible').first().press('Enter')
    check(`run by the person, it says: ${said}`, await until(async () => (await screen()).includes(said)), (await screen()).slice(-300))
    await sleep(1500)
    await advancePageTime(page, 10_000)
    await line.getByRole('button', { name: 'Back to New session' }).click()
  }
  await run('Sign-in failed: no answer')
  check('the page asks again, and Sign in is still offered', await until(async () => (await signInButton.count()) === 1))
  await sleep(2000)
  check('the terminal whose sign-in failed stays in the list', (await rows.count()) > 0, String(await rows.count()))
  writeFileSync(letIn, '')
  await signInButton.click()
  check('a second terminal has it typed again', await until(async () => (await screen()).endsWith(signInLine)), (await screen()).slice(-300))
  await run('Successfully signed in')
  check('signed in, the Sign in button is gone', await until(async () => (await signInButton.count()) === 0))
  check('and its terminals have left the list', await until(async () => (await rows.count()) === 0), String(await rows.count()))
  check('a notice says they were archived, with a way back', await until(async () => (await page.locator('.archive-undo').innerText().catch(() => '')).includes('Archived')))
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
  check('they are kept as archived, and marked as set-up terminals',
    await until(() => { const kept = saved().filter((s) => s.title === 'Sign in to Codex'); return kept.length === 2 && kept.every((s) => s.archived && s.setup) }), JSON.stringify(saved().map((s) => [s.title, s.archived, s.setup])))
  await page.locator('.archive-undo').getByRole('button', { name: 'Undo' }).click()
  check('Undo brings them back', await until(async () => (await rows.count()) > 0))
  const back = await rows.count()
  // Shown again from the list: it starts anew, at the same prompt.
  await rows.first().click()
  await until(async () => /[>$%#]$/.test(await screen()))
  await sleep(1500)
  await backToPage()
  await sleep(4000)
  check('and they stay, back on the page', (await rows.count()) === back && saved().filter((s) => s.title === 'Sign in to Codex').every((s) => !s.archived), String(await rows.count()))
  check('the terminal with the installer not run is still there', saved().some((s) => s.title === 'Install Claude' && s.setup && !s.archived))

  // Signed out, and in again in a terminal moved to a window of its own: it is looked at there.
  // An agent found ready is not asked again by the page, so the check asks while another terminal is in front.
  const other = page.locator('.session', { hasText: 'Install Claude' }).first()
  rmSync(signedIn)
  await other.click()
  await page.waitForSelector('.new-page', { state: 'hidden' })
  await page.evaluate((command) => window.oyakata.checkAgent('codex', command, true), codexSignedOut)
  await backToPage()
  check('signed out again, the Sign in button is back', await until(async () => (await signInButton.count()) === 1))
  await signInButton.click()
  await until(async () => (await screen()).endsWith(signInLine))
  const opened = app.waitForEvent('window', { timeout: 15_000 })
  await page.locator('.pane .tab.on', { hasText: 'Sign in to Codex' }).click({ button: 'right' })
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByText('Move to new window', { exact: true }).click()
  const own = await opened
  const ownScreen = async () => (await own.locator('.pane .xterm-rows:visible').first().innerText().catch(() => '')).replace(/\n/g, '').trimEnd()
  check('the terminal is in a window of its own', await until(async () => (await ownScreen()).endsWith(signInLine)), (await ownScreen()).slice(-300))
  await own.locator('.pane .xterm-helper-textarea').first().press('Enter')
  check('signed in from there', await until(async () => (await ownScreen()).includes('Successfully signed in')), (await ownScreen()).slice(-300))
  await sleep(1500)
  await other.click()
  await page.waitForSelector('.new-page', { state: 'hidden' })
  await advancePageTime(page, 10_000)
  await backToPage()
  check('the page finds it signed in', await until(async () => (await signInButton.count()) === 0))
  await sleep(3000)
  check('the terminal stays in the window it is looked at in', app.windows().length === 2 && !own.isClosed() && (await ownScreen()).includes('Successfully signed in') && saved().filter((s) => s.title === 'Sign in to Codex').at(-1)?.archived !== true, String(app.windows().length))
  await (await app.browserWindow(own)).evaluate((w) => w.close()).catch(() => {})
  await until(async () => app.windows().length === 1)

  // A Codex from before its `update` command would send the word to the model.
  await backToPage()
  await next.getByRole('button', { name: 'Update', exact: true }).click()
  const codexInstaller = windows ? 'irm https://chatgpt.com/codex/install.ps1 | iex"' : 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
  check('Update types the installer for a Codex with no update command', await until(async () => (await screen()).endsWith(codexInstaller)), (await screen()).slice(-300))
  writeFileSync(newerCodex, '')
  check('and its own command for one that has it', (await page.evaluate(() => window.oyakata.agentUpdate('codex')))?.step === 'update')

  await backToPage()
  await agents.getByRole('radio', { name: /Antigravity/ }).click()
  const update = next.getByRole('button', { name: 'Update', exact: true })
  await update.waitFor()
  const shots = resolve(appDir, '../../.scratch/e2e')
  mkdirSync(shots, { recursive: true })
  await captureWindow(app, join(shots, 'antigravity-update.png'))
  await update.click()
  check('a newer Antigravity release opens its update command in a terminal',
    await until(async () => (await screen()).endsWith(agy + ' update')))
  check('an update has no such line', (await line.count()) === 0)
  check('the tab names the update and leaves Enter to the person',
    (await page.locator('.pane [role="tab"]', { hasText: 'Update Antigravity' }).count()) === 1 && !existsSync(ranUpdate))

  // The model menu says it too, above the models.
  await backToPage()
  const updateTabs = page.locator('.pane [role="tab"]', { hasText: 'Update Antigravity' })
  const first = page.locator('.options-menu [role^="menuitem"]').first()
  await page.locator('.new-page button.model-chip').click()
  check('the model menu has the update at its top', await until(async () => (await first.innerText().catch(() => '')).startsWith('Update Antigravity')), await first.innerText().catch(() => ''))
  await captureWindow(app, join(shots, 'model-menu-update.png'))
  await first.click()
  check('picking it types the update in another terminal, and runs nothing',
    await until(async () => (await updateTabs.count()) === 2 && (await screen()).endsWith(agy + ' update')) && !existsSync(ranUpdate))
  for (const version of ['1.2.10', '1.3.0', 'unknown']) {
    writeFileSync(installedVersion, version)
    check('no update is offered for installed version ' + version, (await page.evaluate(() => window.oyakata.agentUpdate('antigravity'))) === null)
  }
  await backToPage()
  check('returning after the version changed leaves no stale Update button', await update.count() === 0)
  await agents.getByRole('radio', { name: /Claude/ }).click()
  check('the setup check has not launched the session', !existsSync(startedLater))
  // Asked about again while a start looks for its program (each look is held here): it starts all the same.
  await app.evaluate(({ ipcMain }) => {
    const look = ipcMain._invokeHandlers.get('agent:missing')
    globalThis.looks = 0
    ipcMain._invokeHandlers.set('agent:missing', async (...args) => {
      globalThis.looks++
      while (!globalThis.letLook) await new Promise((r) => setTimeout(r, 50))
      return look(...args)
    })
  })
  const looks = () => app.evaluate(() => globalThis.looks)
  await signInButton.waitFor()
  await page.locator('.new-page textarea').first().press('Enter')
  check('Enter looks for the program first', await until(async () => (await looks()) === 1), String(await looks()))
  // As when the person comes back to the window.
  await advancePageTime(page, 10_000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  // The page may ask twice in a row then, and a quick answer brings the second look at once.
  check('and it is looked for again meanwhile', await until(async () => (await looks()) >= 2), String(await looks()))
  await app.evaluate(() => { globalThis.letLook = true })
  check('the newly installed agent actually starts in this app instance', await until(() => existsSync(startedLater)))

  // It has ended by itself. Restart pressed twice while its program is looked for starts it once.
  const restart = page.locator('.pane').getByRole('button', { name: 'Restart', exact: true })
  await restart.waitFor({ timeout: 20_000 })
  await sleep(1000)
  await app.evaluate(() => { globalThis.letLook = false; globalThis.looks = 0 })
  rmSync(startedLater)
  await restart.click()
  await restart.click()
  await sleep(500)
  check('Restart pressed twice looks for the program once', (await looks()) === 1, String(await looks()))
  await app.evaluate(() => { globalThis.letLook = true })
  check('and starts it again', await until(() => existsSync(startedLater)))
} catch (error) {
  failed++
  console.error(error)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
