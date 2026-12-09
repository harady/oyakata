// End-to-end check of a chat whose resume Claude Code gives up because it could not check the
// worktree just then: the app starts it again by itself. Hidden like layout.e2e.mjs.
//
// No real agent is started: the stand-in below ends its first resume the way Claude Code does, and
// runs from the second one on.
//
//   pnpm build && node e2e/chat-resume-again.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const said = 'Error: could not verify worktree ' + work + ' for this resume, so the resume was aborted rather than continuing without isolation.'

writeFileSync(
  join(userData, 'fake-claude.mjs'),
  `import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
if (readFileSync(${JSON.stringify(argsLog)}, 'utf8').trim().split('\\n').length === 1) {
  // Kept a moment, so that the page has the session running before it ends.
  setTimeout(() => {
    process.stderr.write(${JSON.stringify(said + '\n')})
    process.exitCode = 1
  }, 1000)
} else {
  process.stdin.resume()
  setInterval(() => {}, 1000)
}
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${join(userData, 'fake-claude.mjs')}' "$@"\n`,
  { mode: 0o755 },
)
const conversation = '11111111-2222-4333-8444-555555555555'
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: 'claude' } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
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
const launches = () => (existsSync(argsLog) ? readFileSync(argsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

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
    CLAUDE_CONFIG_DIR: join(userData, 'claude-config'),
  },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  const stopped = page.locator('.composer-stopped')

  const why = page.locator('.composer-stopped .composer-error', { hasText: 'could not verify worktree' })
  check('the first resume ends, saying why', await until(async () => (await why.count()) === 1, 30000), await page.locator('.pane').innerText())
  check('it is started again by itself', await until(() => launches().length === 2, 30000), JSON.stringify(launches()))
  check('continuing the same conversation', launches().every((a) => a[a.indexOf('--resume') + 1] === conversation), JSON.stringify(launches()))
  check('and the chat is running again', await until(async () => (await stopped.count()) === 0), await page.locator('.pane').innerText())
  await new Promise((r) => setTimeout(r, 8000))
  check('once it runs, it is not started again', launches().length === 2, JSON.stringify(launches()))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
