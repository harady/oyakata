// End-to-end check of a session's status where none of the app's hooks run, as an administrator's
// settings may have it (`disableAllHooks`): a chat shows that its agent works and that it waits for
// the person, as its stream says, and a terminal is estimated from what it prints. Hidden like
// layout.e2e.mjs; no real agent is started: a Claude Code stand-in runs no hook at all.
//
//   pnpm build && node e2e/status-no-hooks.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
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
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.358 (Claude Code)')
  process.exit(0)
}
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const session_id = '44444444-5555-4666-8777-888888888888'
const say = (o) => console.log(JSON.stringify({ session_id, ...o }))
if (args.includes('-p')) {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const m = JSON.parse(rest.slice(0, i))
      if (m.type === 'user') {
        say({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default' })
        say({ type: 'system', subtype: 'status', status: 'requesting' })
        setTimeout(() => say({ type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } } }), 4000)
      }
      if (m.type === 'control_response') setTimeout(() => {
        say({ type: 'result', subtype: 'success', is_error: false, result: 'Done' })
        // Another request to the model after the turn, as for the next message it predicts.
        setTimeout(() => say({ type: 'system', subtype: 'status', status: 'requesting' }), 1000)
      }, 3000)
    }
  })
} else {
  console.log('Stand-in is ready')
  process.stdin.on('data', () => {
    const prints = setInterval(() => process.stdout.write('.'), 200)
    setTimeout(() => clearInterval(prints), 7000)
  })
}
setInterval(() => {}, 1000)
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
  { mode: 0o755 },
)
const session = (id, title, createdAt, more) => ({ id, vendor: 'claude', cwd: work, title, createdAt, launch: { permission: 'manual' }, chosenPermission: 'manual', ...more })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_chat', 'Chat one', 1, { view: 'chat', chatOnly: true }), session('s_term', 'Terminal one', 2, { view: 'terminal' })],
    workbenches: [{ id: 'wb_a', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_chat' }, { kind: 'pane', id: 'p_2', sessionId: 's_term' }] } }],
    activeWorkbenchId: 'wb_a',
    settings: { commands: { claude: 'claude' }, trustedFolders: [work] },
  }),
)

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
  // Its status, as the row of the session in the sidebar shows it.
  const shows = (id, status, ms) => until(async () => (await page.locator(`.sidebar [data-session-id="${id}"] .st-${status}`).count()) > 0, ms)
  const box = page.locator('.composer textarea').first()
  check('the chat is ready', await until(async () => box.isEnabled()))
  await box.fill('Run the tests')
  await box.press('Enter')
  check('a chat shows that its agent works', await shows('s_chat', 'working', 4000))
  check('and that it waits for the person', await shows('s_chat', 'needs-approval', 10000))
  await page.locator('.composer .approval button.primary').first().click()
  check('answered, it works again', await shows('s_chat', 'working', 2500))
  check('and is done', await shows('s_chat', 'waiting', 10000))
  check('what it asks its model after the turn is not taken for one', !(await shows('s_chat', 'working', 4000)))

  const screen = async () => (await page.locator('.xterm-rows').allInnerTexts()).join('\n')
  check('the terminal shows the agent', await until(async () => (await screen()).includes('Stand-in is ready')))
  await page.locator('.pane .xterm:visible').first().click()
  await page.keyboard.type('go')
  await page.keyboard.press('Enter')
  check('a terminal with no hooks is taken to work while it prints', await shows('s_term', 'working', 8000), await screen())
  check('and to be done once it is quiet', await shows('s_term', 'quiet', 15000))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
