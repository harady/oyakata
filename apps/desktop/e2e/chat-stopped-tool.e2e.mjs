// A call with no result, in a conversation whose agent is not running (the app was closed while it
// ran, and opened again), is shown as stopped, like an interrupted one, not as still running.
// One that is not last, and ones with a result, keep their marks.
//
//   pnpm build && node e2e/chat-stopped-tool.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('stopped-tool-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

const lines = []
const line = (o) => lines.push(JSON.stringify(o))
line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Wait a little' } })
line({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'toolu_done', name: 'Bash', input: { command: 'echo done' } }] } })
line({ type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_done', content: 'done' }] } })
line({ type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'Now a long one.' }] } })
line({ type: 'assistant', uuid: 'a3', message: { content: [{ type: 'tool_use', id: 'toolu_sleep', name: 'Bash', input: { command: 'sleep 20' } }] } })
const id = randomUUID()
writeFileSync(join(projects, `${id}.jsonl`), lines.join('\n') + '\n')

// Claude Code as a stand-in that says nothing: the agent is not working.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.348 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Wait', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })
try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat-list, .pane .chat').first()
  const sleeping = chat.locator('.chat-tool', { hasText: 'sleep 20' }).last()
  await sleeping.waitFor({ timeout: 20_000 })
  const icon = sleeping.locator('> summary .tool-icon')
  const stopped = async () => (await icon.innerText()) === '✕'
  const end = Date.now() + 10_000
  while (Date.now() < end && !(await stopped())) await page.waitForTimeout(200)
  check('a call with no result, with the agent not running, shows as stopped', await stopped(), await icon.innerText())
  check('saying so as an interrupted call does', (await icon.getAttribute('aria-label')) === 'Interrupted', await icon.getAttribute('aria-label'))
  const finished = chat.locator('.chat-tool', { hasText: 'echo done' }).last()
  if (await finished.locator('> summary').count() === 0) await chat.locator('.chat-tool-run > summary').first().click()
  check('a call that finished keeps its mark', (await finished.locator('.tool-icon').first().innerText()) === '✓')
} finally {
  await closeApp(app)
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
