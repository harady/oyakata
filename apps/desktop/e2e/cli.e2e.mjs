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
  check('naming another session in the body is refused', inBody.ok === false, JSON.stringify(inBody))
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
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(claudeDir, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
