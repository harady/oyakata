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
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })

// A stand-in for Claude Code: it posts the app's hooks when a file named after its session says so
// (its turn starts, it asks for an answer, its turn ends), and ends when told to.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const hook = (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  return url && fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...extra }) }).catch(() => {})
}
const cue = process.env.OYAKATA_E2E_CUE_DIR + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'work') void hook('UserPromptSubmit')
  if (what === 'ask') void hook('Notification', { notification_type: 'permission_prompt' })
  if (what === 'stop') void hook('Stop')
  // It ends, as Claude Code does, saying so first.
  if (what === 'exit') void Promise.resolve(hook('SessionEnd', { reason: 'other' })).then(() => process.exit(0))
  // It goes without saying so (it crashed).
  if (what === 'crash') process.exit(1)
}, 150)
process.stdin.resume()
`,
)
const cueDir = join(userData, 'cues')
mkdirSync(cueDir, { recursive: true })
mkdirSync(join(userData, 'claude-home'), { recursive: true })
const cue = (what) => writeFileSync(join(cueDir, 's_agent'), what)

const writeState = (settings) =>
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      sessions: [{ id: 's_agent', vendor: 'claude', cwd: repo, title: 'Agent', createdAt: Date.now() }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_agent' } }],
      activeWorkbenchId: 'wb_main',
      settings: { ...settings, commands: { claude: `node '${agent}'` } },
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
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_CUE_DIR: cueDir.replace(/\\/g, '/') },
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
// The agent's turn, as its hooks say: working, waiting for an answer, or done.
const working = () => cue('work')
const asking = () => cue('ask')
const done = () => cue('stop')
const until = async (fn, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(150)) if (await fn()) return true
  return false
}

try {
  await page.waitForSelector('.pane .xterm-rows')
  await page.waitForFunction(() => /stand-in agent ready/.test(document.querySelector('.pane .xterm-rows')?.textContent ?? ''), null, { timeout: 20_000 })
  await page.waitForTimeout(800)

  check('Off by default: the bottom bar has no chip', (await chip().count()) === 0)
  await working()
  await page.waitForTimeout(600)
  check('Off by default: not held awake even while an agent works', (await status()).mode === 'off' && (await activeIs(false)))
  await done()
  await page.waitForTimeout(600)

  const group = page.getByRole('radiogroup', { name: 'Keep computer awake' })
  await page.getByRole('button', { name: 'Settings' }).click()
  await group.getByRole('radio', { name: 'Agent' }).click()
  await page.keyboard.press('Escape')
  await chip().waitFor()
  check('with no agent working, Agent does not hold the computer awake', (await status()).mode === 'agent' && (await activeIs(false)))
  await working()
  check('Agent: held awake while an agent is working', await activeIs(true))
  check('the chip shows it is holding', await chip().evaluate((el) => el.classList.contains('active')))
  const box = await chip().boundingBox()
  const width = await page.evaluate(() => window.innerWidth)
  check('the chip sits at the right end', box && width - (box.x + box.width) < 24, JSON.stringify({ box, width }))
  await chip().click()
  await shot('keep-awake-menu.png')
  await page.keyboard.press('Escape')
  await done()
  check('Agent: released when the agent stops working', await activeIs(false))

  // Waiting for an answer is still part of the turn, but nobody is there to give it.
  await working()
  await activeIs(true)
  await asking()
  check('Agent: a session waiting for an answer does not hold the computer awake', await activeIs(false))

  // The statuses are kept apart from the page: a page loaded again (or gone) leaves the hold as it is.
  await working()
  await activeIs(true)
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('a reload keeps the hold while the agent works', await activeIs(true))
  await done()
  await activeIs(false)

  await pick('On')
  check('On: held awake with no agent working', await activeIs(true))
  await page.waitForTimeout(600)
  check('the choice is saved', await until(async () => saved().settings?.keepAwake === 'on'), JSON.stringify(saved().settings))

  await pick('Off')
  check('turning Off hides the chip again', (await chip().count()) === 0)
  await working()
  await page.waitForTimeout(600)
  check('Off: not held awake even while an agent works', await activeIs(false))
  await page.waitForTimeout(600)
  check('Off, the default, is not stored', await until(async () => saved().settings?.keepAwake === undefined), JSON.stringify(saved().settings))

  // Settings shows the same choice and changes it.
  await page.getByRole('button', { name: 'Settings' }).click()
  check('Settings shows Off chosen', (await group.getByRole('radio', { name: 'Off' }).getAttribute('aria-checked')) === 'true')
  await group.getByRole('radio', { name: 'Agent' }).click()
  check('choosing Agent in Settings holds again, as an agent is still working', await activeIs(true))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  check('Agent is stored, as it is not the default', await until(async () => saved().settings?.keepAwake === 'agent'), JSON.stringify(saved().settings))

  // A session whose agent goes while it works no longer counts, also when it goes without saying
  // so (it crashed): the shell it ran in says it has ended.
  cue('crash')
  check('a working session whose agent goes, even without saying so, releases the hold', await activeIs(false))
  check('and reads as exited', await until(async () => (await page.locator('.sidebar .session', { hasText: 'Agent' }).innerText()).includes('Exited')), await page.locator('.sidebar .session', { hasText: 'Agent' }).innerText())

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
