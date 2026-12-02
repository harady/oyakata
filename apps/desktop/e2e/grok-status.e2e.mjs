// End-to-end check that Grok Build's status in a terminal comes from its record of the
// conversation, with nothing placed in Grok's own settings: a stand-in for Grok Build writes its
// record (events.jsonl) the way Grok Build 1.0.92 does, in a GROK_HOME of the test's own, and the
// session's status follows it: working, asking (needs you), done. Nothing is written to Grok's
// hooks folder. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/grok-status.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
const grokHome = join(userData, 'grok-home')
const cues = join(userData, 'cues')
for (const dir of [work, grokHome, cues]) mkdirSync(dir, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}

// The stand-in: given --session-id, it keeps its record where Grok Build keeps it (a folder named
// after the working folder, then the conversation), and writes to it as cue files say.
const standIn = join(userData, 'stand-in-grok.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.includes('--version') || args[0] === 'models') { console.log('grok 1.0.92'); process.exit(0) }
const id = args[args.indexOf('--session-id') + 1] || args[args.indexOf('--resume') + 1]
const dir = join(process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), id)
mkdirSync(dir, { recursive: true })
const record = join(dir, 'events.jsonl')
const put = (o) => appendFileSync(record, JSON.stringify({ ts: Date.now(), ...o }) + '\\n')
put({ type: 'mcp_config_resolved', servers: [] })
console.log('Grok stand-in ' + id)
const lines = {
  start: [{ type: 'turn_started', session_id: id, turn_number: 0 }, { type: 'phase_changed', phase: 'waiting_for_model' }],
  ask: [{ type: 'phase_changed', phase: 'permission_prompt' }],
  go: [{ type: 'phase_changed', phase: 'tool_execution' }, { type: 'phase_changed', phase: 'streaming_text' }],
  end: [{ type: 'turn_ended', outcome: 'completed' }],
}
setInterval(() => {
  for (const name of readdirSync(${JSON.stringify(cues)})) {
    rmSync(join(${JSON.stringify(cues)}, name), { force: true })
    for (const o of lines[name] ?? []) put(o)
  }
}, 100)
process.stdin.resume()
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_grok', vendor: 'grok', cwd: work, title: 'Grok', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_grok' } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { grok: `node "${standIn}"` } },
  }),
)
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', GROK_HOME: grokHome } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const status = () => page.locator('.sidebar .session', { hasText: 'Grok' }).first().locator('.status').getAttribute('title')
  const cue = (name) => writeFileSync(join(cues, name), '')
  check('the stand-in runs', await until(async () => /Grok stand-in/.test(await page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')), 20_000))
  await sleep(1500)
  cue('start')
  check('a turn its record says began shows as working', await until(async () => (await status()) === 'Working', 10_000), String(await status()))
  cue('ask')
  check('asking the user shows as needing you', await until(async () => (await status()) === 'Needs you', 10_000), String(await status()))
  cue('go')
  check('answered, it is working again', await until(async () => (await status()) === 'Working', 10_000), String(await status()))
  cue('end')
  check('the turn ended shows as done', await until(async () => (await status()) === 'Done', 10_000), String(await status()))
  const hooks = join(grokHome, 'hooks')
  check('nothing is placed in Grok’s own settings', !existsSync(hooks) || readdirSync(hooks).length === 0, existsSync(hooks) ? readdirSync(hooks).join(', ') : '')
} finally {
  await app.close()
  await sleep(1000)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
