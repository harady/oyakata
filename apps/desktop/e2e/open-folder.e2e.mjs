// End-to-end check of opening a folder from outside the window: as an argument of the app's program
// (while it runs, and as what starts it) and with `oyakata open <folder>` in a session. Each only
// shows the New session page for the folder: nothing starts, nobody's text is lost, and the trust
// question comes when a message is sent, as for a folder chosen on the page.
//
// No real agent is started: Claude Code is a stand-in that notes how it was started.
//
//   pnpm build && node e2e/open-folder.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = realpathSync(tempFolder())
const windows = process.platform === 'win32'
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const home = folder('home')
const spaced = folder('my work')
const japanese = folder('仕事 フォルダー')
const near = folder('near')
const typed = folder('typed in a shell')
const byAgent = folder('by an agent')
const cold = folder('cold start')
const file = join(userData, 'notes.txt')
writeFileSync(file, 'hello\n')

const started = join(userData, 'started.jsonl')
const cue = join(userData, 'cue.json')
const answer = join(userData, 'answer.json')
const agent = join(userData, 'agent.mjs')
writeFileSync(agent, `
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth') process.exit(0)
if (args.length === 1 && args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
appendFileSync(${JSON.stringify(started)}, JSON.stringify({ cwd: process.cwd(), args }) + '\\n')
console.log('stand-in ready')
// Runs an oyakata command when told to, as an agent would.
setInterval(async () => {
  if (args.includes('-p') || !existsSync(${JSON.stringify(cue)})) return
  renameSync(${JSON.stringify(cue)}, ${JSON.stringify(cue + '.taken')})
  const asked = JSON.parse(readFileSync(${JSON.stringify(cue + '.taken')}, 'utf8'))
  const reply = await fetch(process.env.OYAKATA_CLI_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cwd: process.cwd(), args: asked }) }).then((r) => r.text(), String)
  writeFileSync(${JSON.stringify(answer)}, reply)
}, 200)
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [
    { id: 's_shell', vendor: 'shell', cwd: home, title: 'Shell', createdAt: 1 },
    { id: 's_agent', vendor: 'claude', cwd: home, title: 'Agent', createdAt: 2 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_agent', tabs: ['s_shell', 's_agent'] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${agent}"` } },
}))

// The stand-in's own terminal is trusted; the folders opened here are not.
writeFileSync(join(userData, '.claude.json'), JSON.stringify({ projects: { [home.split('\\').join('/')]: { hasTrustDialogAccepted: true } } }))
const { OYAKATA_TRUST_ALL_FOLDERS: _, ...environment } = process.env
const env = { ...environment, CLAUDE_CONFIG_DIR: userData, CODEX_HOME: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData }
const launch = (args = []) => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs, ...args], env })
/** The app's program run once more while the app is open, from `cwd`. */
const openWith = (path, cwd = userData) => promisify(execFile)(electronPath, [appDir, ...rootArgs, path], { env, cwd, windowsHide: true, timeout: 30_000 })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  (${detail})`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
  }
  return false
}
const starts = () => (existsSync(started) ? readFileSync(started, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

let app = await launch()
let page = await app.firstWindow()
const state = () => page.evaluate(() => window.oyakata.loadState())
const pages = async () => (await state()).sessions.filter((s) => s.draft)
/** The folder of the New session page on screen. */
const shown = async () => {
  const id = await page.locator('.new-page:visible').first().getAttribute('data-session-id', { timeout: 1000 })
  return (await pages()).find((s) => s.id === id)?.cwd
}
const box = () => page.locator('.new-page:visible textarea').first()
const problems = () => app.evaluate(() => globalThis.oyakataTestResumeProblems ?? [])
const seen = async () => JSON.stringify({ shown: await shown().catch(() => null), pages: (await pages()).map((s) => s.cwd), problems: await problems() })

try {
  await page.locator('.pane .xterm-rows').first().waitFor({ timeout: 40_000 })
  check('the stand-in runs', await until(() => starts().length === 1, 40_000), JSON.stringify(starts()))

  await openWith(spaced)
  check('a folder given to the running app shows its New session page', await until(async () => (await shown()) === spaced), await seen())
  await box().fill('Half a task')

  // As `"C:\\...\\"` reaches a program on Windows: the last backslash and the quotation mark as one.
  await openWith(windows ? `${japanese}\\` : `${japanese}/`)
  check('one with spaces, Japanese and a slash at its end gets a page of its own', await until(async () => (await shown()) === japanese), await seen())
  check('and the page being written on stays for its folder', (await pages()).some((s) => s.cwd === spaced), await seen())
  await openWith(spaced)
  check('the first folder again shows its page, with the text on it', await until(async () => (await shown()) === spaced && (await box().inputValue()) === 'Half a task'), await seen())
  check('and makes no second one', (await pages()).length === 2, await seen())
  await openWith('.', near)
  check('a relative folder is read from where the program was run', await until(async () => (await shown()) === near), await seen())

  const before = (await pages()).length
  await openWith(join(userData, 'nowhere'))
  check('a folder that is not there is said so', await until(async () => (await problems()).some((m) => m.startsWith('The folder is not there') && m.includes('nowhere'))), await seen())
  await openWith(file)
  check('a file is said to be no folder', await until(async () => (await problems()).some((m) => m.startsWith('This is not a folder') && m.includes('notes.txt'))), await seen())
  // The name is nobody's. That it is not looked for first is in folderLaunch.test.ts.
  const share = windows ? '\\\\oyakata-nobody.invalid\\share\\folder' : '//oyakata-nobody.invalid/share/folder'
  if (windows) {
    await openWith(share)
    check('a folder on the network is refused', await until(async () => (await problems()).some((m) => m.startsWith('Only a folder on this computer'))), await seen())
  }
  check('and none of them opens a page', (await pages()).length === before && (await shown()) === near, await seen())
  check('nothing was started by any of it', starts().length === 1, JSON.stringify(starts()))

  // An agent's command: a tab behind what is on screen.
  await page.locator('.pane .tab-title', { hasText: /^Agent$/ }).click()
  writeFileSync(cue, JSON.stringify(['open', '../by an agent']))
  check('oyakata open <folder> in an agent’s session says the page is opened', await until(() => JSON.parse(readFileSync(answer, 'utf8')).ok === true), existsSync(answer) ? readFileSync(answer, 'utf8') : 'no answer')
  check('its page is there', await until(async () => (await pages()).some((s) => s.cwd === byAgent)), await seen())
  check('and what is on screen stays', (await page.locator('.pane .tab.on').innerText()).includes('Agent') && !(await page.locator('.new-page:visible').count()), await page.locator('.pane .tab.on').innerText())

  if (windows) {
    rmSync(answer)
    writeFileSync(cue, JSON.stringify(['open', share]))
    check('oyakata open refuses one on the network too', await until(() => /cannot be on the network/.test(readFileSync(answer, 'utf8'))), existsSync(answer) ? readFileSync(answer, 'utf8') : 'no answer')
  }

  // Typed by a person in the shell on screen.
  await page.locator('.pane .tab-title', { hasText: /^Shell$/ }).click()
  await until(() => page.evaluate(() => [...document.querySelectorAll('.pane .xterm-rows')].some((r) => /[>$#%]\s*$/.test(r.textContent.trimEnd()))))
  await page.locator('.pane .xterm:visible').click()
  await page.keyboard.insertText('oyakata open "../typed in a shell"')
  await page.keyboard.press('Enter')
  check('typed in the shell on screen, the page comes to the front', await until(async () => (await shown()) === typed), await seen())

  // Sent from the page: asked about first, as a folder chosen there.
  await box().fill('Go')
  await page.locator('.new-page:visible button.start').click()
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('sending there asks whether the folder is trusted', await until(() => card.first().isVisible()), await page.locator('.pane').first().innerText())
  await page.waitForTimeout(1000)
  check('and nothing starts before the answer', starts().length === 1, JSON.stringify(starts()))
} finally {
  check('the app closes', await closeApp(app, 'running'))
}

app = await launch([cold])
page = await app.firstWindow()
try {
  check('a folder the app is started with shows its New session page', await until(async () => (await shown()) === cold, 40_000), await seen().catch(String))
  await openWith(spaced)
  check('the text written before the restart is still on its page', await until(async () => (await shown()) === spaced && (await box().inputValue()) === 'Half a task'), await seen())
} finally {
  check('the app closes after a start with a folder', await closeApp(app, 'cold'))
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exitCode = failed ? 1 : 0
