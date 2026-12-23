// The permission chip of a running Claude Code chat names the mode the agent says it runs in, not
// what was chosen or read from its settings. While Settings do not allow running without asking, a
// chat whose command would start it that way is not started, and one that says it runs that way
// anyway is stopped; its chip says why. A mode chosen in the app, passed after the command's own,
// is the one that counts, and a --settings of the command still holds. Five runs of the app.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in that answers the app's hello with the mode its flags give, as Claude Code does (or the
// one FAKE_CLAUDE_MODE names: a wrapper script of the user's that adds a flag, say).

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
async function run(name, flags, settings, test, env = {}, session = {}) {
  const userData = tempFolder(name)
  const fake = join(userData, 'fake-claude.mjs')
  const starts = () => (existsSync(join(userData, 'fake-starts.log')) ? readFileSync(join(userData, 'fake-starts.log'), 'utf8').trim().replace(/\n/g, ' | ') : '')
  const pidFile = join(userData, 'fake.pid')
  const replied = join(userData, 'fake-replied')
  // Claude Code's own settings start it without asking: what Oyakata reads from them is a guess.
  const config = join(userData, 'claude-config')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))
  writeFileSync(fake, `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.353 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
// Its starts are noted; the pid only as a chat (the app asks other things of the command too).
appendFileSync(${JSON.stringify(join(userData, 'fake-starts.log'))}, args.join(' ') + '\\n')
if (args.includes('--input-format')) writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
// As Claude Code 2.1.353 does: the flag that skips asking wins over any mode, the last mode
// wins, then the default mode of the last --settings (only the last holds), and settings left
// out by --setting-sources do not count.
const settingsAt = args.lastIndexOf('--settings')
let settingsMode
try {
  settingsMode = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).permissions?.defaultMode : undefined
} catch {}
const mode = process.env.FAKE_CLAUDE_MODE ? process.env.FAKE_CLAUDE_MODE
  : args.includes('--dangerously-skip-permissions') ? 'bypassPermissions'
  : args.includes('--permission-mode') ? args[args.lastIndexOf('--permission-mode') + 1]
  : settingsMode ? settingsMode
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
      writeFileSync(${JSON.stringify(replied)}, mode)
    }
  }
})
`)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: userData, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, ...session }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb',
    settings: { ...settings, commands: { claude: `node "${fake}" ${flags}` } },
  }))
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: config, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', ...env },
  })
  try {
    const page = await app.firstWindow()
    const box = page.locator('.pane .composer-box textarea:visible')
    await box.waitFor()
    const chip = page.locator('.pane .permission-chip:visible').first()
    const pid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0)
    // A label can match before the agent starts. Wait for its reply as well as the label.
    const showsMode = (label) => until(async () => existsSync(replied) && (await chip.innerText()) === label)
    await test({ page, app, chip, box, pid, starts, userData, showsMode })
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
await run('says', '--setting-sources project,local', {}, async ({ app, chip, box, showsMode }) => {
  const before = await chip.innerText()
  await box.fill('hello')
  await box.press('Enter')
  check('a running chat shows the mode the agent says it runs in, not the one read from its settings',
    await showsMode('Ask permissions'), `${before} → ${await chip.innerText()}`)
  await captureWindow(app, join(shotsDir, 'permission-chip-says.png'))
})

// Settings do not allow running without asking, and the command's flags would start it that way.
await run('refused', '--dangerously-skip-permissions', { allowSkippingPermissions: false }, async ({ page, app, chip, box, pid, starts }) => {
  // A chat starts as it opens: refused there, its box is closed to typing.
  check('a chat whose command would run without asking, against the settings, is not started and its chip says why',
    await until(async () => (await chip.innerText()) === 'Stopped: bypass permissions not allowed'), await chip.innerText())
  check('its command never ran, and nothing can be sent', pid() === 0 && (await box.isDisabled()), starts())
  check('the chat says which command to check', await until(async () => (await page.getByText('Check the command for Claude Code in Settings → Agents').count()) > 0))
  check('the chip explains it', /Settings do not allow/.test((await chip.getAttribute('title')) ?? ''))
  // The end of the process is taken in after that: the reason stays with a session that reads as exited.
  check('the session reads as exited', await until(async () => await page.locator('.sidebar .st-exited').count() > 0))
  check('once it has exited, the chip still says why it was stopped',
    (await chip.innerText()) === 'Stopped: bypass permissions not allowed' && /Settings do not allow/.test((await chip.getAttribute('title')) ?? ''), await chip.innerText())
  await captureWindow(app, join(shotsDir, 'permission-chip-refused.png'))
})

// The command names settings of its own: the app adds its settings after them, and only the last
// --settings holds, so theirs must be in the app's.
const ownSettings = join(tempFolder('own-settings'), 'own.json')
writeFileSync(ownSettings, JSON.stringify({ permissions: { defaultMode: 'acceptEdits' }, env: { OWN_SETTING: 'kept' } }))
await run('own-settings', `--settings "${ownSettings}"`, {}, async ({ app, chip, box, userData, showsMode }) => {
  await box.fill('hello')
  await box.press('Enter')
  check('a --settings in the command still holds: the chat runs in its default mode',
    await showsMode('Accept edits'), await chip.innerText())
  const passed = JSON.parse(readFileSync(join(userData, 'session-hooks', 's_chat', 'claude-settings.json'), 'utf8'))
  check('the settings passed keep its values and add the app’s hooks',
    passed.env?.OWN_SETTING === 'kept' && passed.permissions?.defaultMode === 'acceptEdits' && Array.isArray(passed.hooks?.Stop), JSON.stringify(Object.keys(passed)))
  await captureWindow(app, join(shotsDir, 'permission-chip-own-settings.png'))
})

// The command's own mode is Bypass, and the chat was set to ask before (a conversation taken up
// again): the mode passed after the command holds, so it starts, and asks.
await run('chosen', '--permission-mode bypassPermissions', { allowSkippingPermissions: false }, async ({ app, chip, box, pid, starts, showsMode }) => {
  await box.fill('hello')
  await box.press('Enter')
  check('a chat set to ask, after a command that would not, starts and says it asks',
    await showsMode('Ask permissions') && pid() > 0, `${await chip.innerText()} ${starts()}`)
  const chat = starts().split(' | ').find((line) => line.includes('--input-format')) ?? ''
  const modes = [...chat.matchAll(/--permission-mode (\S+)/g)].map((m) => m[1])
  check('its start passed the chosen mode last, and took up its conversation', modes.at(-1) === 'manual' && chat.includes('--resume 0b4d6f2e-6c1a-4e5b-9d3f-2a7c8e1f4b60'), chat)
  await captureWindow(app, join(shotsDir, 'permission-chip-chosen.png'))
}, {}, { launch: { permission: 'manual' }, chosenPermission: 'manual', lastActiveAt: 1, vendorSessionId: '0b4d6f2e-6c1a-4e5b-9d3f-2a7c8e1f4b60' })

// Its command shows nothing of it, and it says it runs without asking anyway: stopped once it says so.
await run('stopped', '', { allowSkippingPermissions: false }, async ({ page, app, chip, box, pid }) => {
  await box.fill('hello')
  await box.press('Enter')
  check('a chat that says it runs without asking, against the settings, is stopped and its chip says why',
    await until(async () => (await chip.innerText()) === 'Stopped: bypass permissions not allowed'), await chip.innerText())
  check('its process has ended', await until(async () => pid() > 0 && !alive(pid())), String(pid()))
  check('the chip explains it', /Settings do not allow/.test((await chip.getAttribute('title')) ?? ''))
  await captureWindow(app, join(shotsDir, 'permission-chip-stopped.png'))
}, { FAKE_CLAUDE_MODE: 'bypassPermissions' })

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
