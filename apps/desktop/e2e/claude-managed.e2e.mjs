// End-to-end check of Claude Code where an administrator's settings refuse the flags the app adds to
// its command (`disableSideloadFlags`): a chat and a terminal each start all the same, without them,
// and the ones started after that do not try them again. Hidden like layout.e2e.mjs; no real agent is
// started: a Claude Code stand-in ends as the real one does, in its words (2.1.358).
//
//   pnpm build && node e2e/claude-managed.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const log = join(userData, 'started.jsonl')
const heard = join(userData, 'heard-')
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.358 (Claude Code)')
  process.exit(0)
}
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const refused = ['--plugin-dir', '--mcp-config'].filter((flag) => args.includes(flag))
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, chat: args.includes('-p'), refused, settings: args.includes('--settings') }) + '\\n')
// The first chat is refused only once it was written to: a message can come before the refusal does.
if (refused.length && args.includes('-p') && process.env.OYAKATA_SESSION_ID === 's_chat') await new Promise((r) => {
  process.stdin.on('data', (d) => String(d).includes('"type":"user"') && r())
  setTimeout(r, 20_000)
})
if (refused.length) {
  console.error(refused.join(', ') + " is disabled by your organization's managed settings (disableSideloadFlags). Plugins, custom agents, and MCP servers can only be loaded from sources your administrator has approved. Ask your administrator to remove disableSideloadFlags from managed settings, or use an approved marketplace / settings file instead.")
  process.exit(1)
}
if (!args.includes('-p')) console.log('Claude Code stand-in is ready')
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(heard)} + process.env.OYAKATA_SESSION_ID, d))
setInterval(() => {}, 1000)
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
  { mode: 0o755 },
)
const session = (id, title, createdAt, more) => ({ id, vendor: 'claude', cwd: work, title, createdAt, launch: { permission: 'manual' }, chosenPermission: 'manual', ...more })
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      session('s_chat', 'First chat', 1, { view: 'chat', chatOnly: true }),
      session('s_term', 'First terminal', 2, { view: 'terminal' }),
      session('s_chat2', 'Later chat', 3, { view: 'chat', chatOnly: true }),
      session('s_term2', 'Later terminal', 4, { view: 'terminal' }),
    ],
    workbenches: [
      { id: 'wb_a', name: 'First', layout: { kind: 'split', id: 'sp_1', direction: 'row', sizes: [0.5, 0.5], children: [pane('p_1', 's_chat'), pane('p_2', 's_term')] } },
      { id: 'wb_b', name: 'Later', layout: { kind: 'split', id: 'sp_2', direction: 'row', sizes: [0.5, 0.5], children: [pane('p_3', 's_chat2'), pane('p_4', 's_term2')] } },
    ],
    activeWorkbenchId: 'wb_a',
    settings: { commands: { claude: 'claude' }, trustedFolders: [work] },
  }),
)
const starts = (id) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []).filter((s) => s.session === id)

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: {
    ...process.env,
    [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''),
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_KEEP_SESSIONS: '0',
  },
})

try {
  const page = await app.firstWindow()
  const ran = (id) => until(() => starts(id).at(-1)?.refused.length === 0)
  const told = (id) => JSON.stringify(starts(id))
  const box = page.locator('.composer textarea').first()
  await until(() => box.isEnabled())
  await until(() => starts('s_chat').length === 1)
  await box.fill('Said before it was refused')
  await box.press('Enter')
  check('a chat starts without the flags that are refused', await ran('s_chat'), told('s_chat'))
  const messages = () => readFileSync(heard + 's_chat', 'utf8').split('\n').filter((l) => l.includes('Said before it was refused')).length
  check('what was sent to it before it was refused reaches it', await until(() => messages() > 0, 10_000))
  check('and can be written to', await until(async () => page.locator('.composer textarea').first().isEnabled()))
  check('a terminal starts without them', await ran('s_term'), told('s_term'))
  check('and shows the agent', await until(async () => (await page.locator('.xterm-rows, .xterm-accessibility').allInnerTexts()).join('\n').includes('stand-in is ready')))
  await new Promise((r) => setTimeout(r, 3000))
  check('and only once', messages() === 1, String(existsSync(heard + 's_chat') && messages()))
  check('each was started again once at most', starts('s_chat').length <= 2 && starts('s_term').length <= 2, told('s_chat') + told('s_term'))
  check('at least one of them had been refused first', [...starts('s_chat'), ...starts('s_term')].some((s) => s.refused.length > 0))
  check('neither is shown as ended', (await page.locator('.st-exited').count()) === 0)

  await page.getByText('Later', { exact: true }).first().click()
  check('a chat and a terminal started later run', (await ran('s_chat2')) && (await ran('s_term2')), told('s_chat2') + told('s_term2'))
  check('and do not try the flags', starts('s_chat2').length === 1 && starts('s_term2').length === 1, told('s_chat2') + told('s_term2'))
  check('each keeps the settings of its hooks', ['s_chat', 's_term', 's_chat2', 's_term2'].every((id) => starts(id).every((s) => s.settings)))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
