// The permission chip of a running Claude Code chat names the mode the agent says it runs in, not
// what was chosen or read from its settings. A chat that says it runs without asking while Settings
// do not allow that is stopped, and its chip says why. Two runs of the app, one for each.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in that answers the app's hello with the mode its flags give, as Claude Code does.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** One run: the app with a chat whose Claude Code command has `flags`, and these settings. */
async function run(name, flags, settings, test) {
  const userData = tempFolder(name)
  const fake = join(userData, 'fake-claude.mjs')
  const pidFile = join(userData, 'fake.pid')
  // Claude Code's own settings start it without asking: what Oyakata reads from them is a guess.
  const config = join(userData, 'claude-config')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))
  writeFileSync(fake, `import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.353 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
// As Claude Code 2.1.353 does: the flag that skips asking wins over any mode, and settings
// left out by --setting-sources do not count.
const mode = args.includes('--dangerously-skip-permissions') ? 'bypassPermissions'
  : args.includes('--permission-mode') ? args[args.indexOf('--permission-mode') + 1]
  : args.includes('--setting-sources') ? 'default' : 'bypassPermissions'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      const response = m.request.subtype === 'initialize' ? { commands: [], current_permission_mode: mode } : {}
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } })
    } else if (m.type === 'user') {
      out({ type: 'system', subtype: 'init', session_id: 'fake', model: 'claude-sample', permissionMode: mode, slash_commands: [] })
      out({ type: 'result', subtype: 'success', is_error: false, session_id: 'fake' })
    }
  }
})
`)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: userData, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb',
    settings: { ...settings, commands: { claude: `node "${fake}" ${flags}` } },
  }))
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: config, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
  })
  try {
    const page = await app.firstWindow()
    const box = page.locator('.pane .composer-box textarea:visible')
    await box.waitFor()
    await page.waitForTimeout(1500)
    const chip = page.locator('.pane .permission-chip:visible').first()
    const pid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0)
    await test({ page, app, chip, box, pid })
  } finally {
    await closeApp(app)
  }
}

const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

// Started with its user settings left out: it asks, though those settings say it would not.
await run('says', '--setting-sources project,local', {}, async ({ page, app, chip, box }) => {
  const before = await chip.innerText()
  await box.fill('hello')
  await box.press('Enter')
  check('a running chat shows the mode the agent says it runs in, not the one read from its settings',
    await until(async () => (await chip.innerText()) === 'Ask permissions'), `${before} → ${await chip.innerText()}`)
  await captureWindow(app, join(shotsDir, 'permission-chip-says.png'))
})

// Settings do not allow running without asking, and the command's flags start it that way anyway.
await run('stopped', '--dangerously-skip-permissions', { allowSkippingPermissions: false }, async ({ page, app, chip, box, pid }) => {
  await box.fill('hello')
  await box.press('Enter')
  check('a chat that says it runs without asking, against the settings, is stopped and its chip says why',
    await until(async () => (await chip.innerText()) === 'Stopped: bypass permissions not allowed'), await chip.innerText())
  check('its process has ended', await until(async () => pid() > 0 && !alive(pid())), String(pid()))
  check('the chip explains it', /Settings do not allow/.test((await chip.getAttribute('title')) ?? ''))
  await captureWindow(app, join(shotsDir, 'permission-chip-stopped.png'))
})

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
