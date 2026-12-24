// End-to-end check of a bot in a data folder brought to another place, as on a new computer where the
// person has another name: its record and its conversation name the folder it had there. It starts in
// the folder that came with the data, with the memory in it, and nothing is made at the old place.
//
//   pnpm build && node e2e/bot-moved.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that keeps where it was started.
// Hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await test()) return true
  return false
}

const data = tempFolder()
const old = join(data, 'old-computer')
const before = join(old, 'data', 'bots', 'helper')
const here = join(data, 'bots', 'helper')
const memory = '- The person likes short answers.\n'
mkdirSync(join(here, 'memory'), { recursive: true })
writeFileSync(join(here, 'MEMORY.md'), memory)

const log = join(data, 'starts.log')
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.355 (Claude Code)')
  process.exit(0)
}
if (process.env.OYAKATA_SESSION_ID) appendFileSync(${JSON.stringify(log)}, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, cwd: process.cwd() }) + '\\n')
process.stdin.resume()
`)
const starts = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

writeFileSync(join(data, 'bots.json'), JSON.stringify({ bots: [
  { id: 'bot_helper1', name: 'Helper', color: 'orange', role: 'Keep notes.', folder: before, projects: [], vendor: 'claude', workbenchId: 'wb_bot', homeSessionId: 's_bot', limits: {}, createdAt: 1 },
] }))
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_bot', vendor: 'claude', title: 'Helper', view: 'chat', chatOnly: true, cwd: before, createdAt: 1 }],
  workbenches: [{ id: 'wb_bot', name: 'Helper', layout: { kind: 'pane', id: 'p_0', sessionId: 's_bot' } }],
  activeWorkbenchId: 'wb_bot',
  settings: { commands: { claude: `node "${join(data, 'stand-in.mjs')}"` } },
}))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  const same = (a, b) => a?.toLowerCase() === b.toLowerCase()
  const bot = (await page.evaluate(() => window.oyakata.bots()))[0]
  check('the bot has the folder that came with the data', same(bot?.folder, here), bot?.folder)
  check('its conversation starts there', await until(() => starts().some((s) => s.session === 's_bot')) && starts().every((s) => same(s.cwd, here)), JSON.stringify(starts()))
  check('its role is written there', await until(() => existsSync(join(here, 'AGENTS.md')) && readFileSync(join(here, 'AGENTS.md'), 'utf8').includes('Keep notes.')))
  check('its memory is as it was', readFileSync(join(here, 'MEMORY.md'), 'utf8') === memory)
  check('nothing is made at the old place', !existsSync(old))
  check('no folder is said to be missing', (await page.getByText('Folder missing').count()) === 0)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
