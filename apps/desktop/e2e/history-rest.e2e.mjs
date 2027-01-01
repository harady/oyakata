// End-to-end check that what the History tab lists stays readable and searchable: after the reading
// of records has rested, and after another list of other agents was asked for (as another window
// does). A file no list gave is still not read. Every conversation is generated here.
//
//   pnpm build && node e2e/history-rest.e2e.mjs

import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = tempFolder('history-rest-')
const work = join(home, 'work')
const config = join(home, 'claude')
const folder = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(folder, { recursive: true })
const conversation = (id, words) => {
  const file = join(folder, id + '.jsonl')
  writeFileSync(file, ['opening', words, 'closing'].map((text, i) => JSON.stringify(
    { type: 'user', uuid: 'u' + i, sessionId: id, cwd: work, timestamp: new Date().toISOString(), message: { role: 'user', content: text } })).join('\n') + '\n')
  return file
}
const file = conversation('019a0000-1111-7222-8333-444455557777', 'needle for the meeting')
writeFileSync(join(home, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [], settings: {} }))
const REST_MS = 1500
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: {
    ...process.env, OYAKATA_HIDDEN: '1', DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: home, OYAKATA_SESSION_ID: '', OYAKATA_CLI_URL: '',
    CLAUDE_CONFIG_DIR: config, CODEX_HOME: join(home, 'codex'), GROK_HOME: join(home, 'grok'), OYAKATA_ANTIGRAVITY_HOME: join(home, 'agy'), OYAKATA_TEST_HISTORY_REST_MS: String(REST_MS),
  },
})
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  ${detail}`}`)
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const list = (vendor) => page.evaluate(async (v) => (await window.oyakata.pastConversations(100, false, [v])).conversations.map((c) => c.file), vendor)
  const found = () => page.evaluate(async () => (await window.oyakata.searchPastConversations('needle', ['claude'])).matches.length)
  const details = (f) => page.evaluate(async (x) => (await window.oyakata.pastConversationDetails(x, 'claude'))?.firstPrompt ?? null, f)
  const transcript = (f) => page.evaluate(async (x) => (await window.oyakata.pastTranscript(x, 'claude'))?.text.includes('needle') ?? false, f)
  assert.deepEqual(await list('claude'), [file])
  check('listed, it is read and searched', (await details(file)) === 'opening' && (await found()) === 1)

  await list('codex')
  check('after a list of another agent, the text of its own is still searched', (await found()) === 1, String(await found()))

  await new Promise((r) => setTimeout(r, REST_MS * 2))
  check('after a rest, it is still searched', (await found()) === 1)
  await new Promise((r) => setTimeout(r, REST_MS * 2))
  check('after a rest, its details are read', (await details(file)) === 'opening', String(await details(file)))
  await new Promise((r) => setTimeout(r, REST_MS * 2))
  check('after a rest, its conversation is read', await transcript(file))

  // Made after the list was: no list gave it, so a window cannot have it read.
  const unlisted = conversation('019a0000-1111-7222-8333-444455558888', 'needle not listed')
  await new Promise((r) => setTimeout(r, REST_MS * 2))
  check('a file no list gave is not read', (await details(unlisted)) === null && !(await transcript(unlisted).catch(() => false)))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
