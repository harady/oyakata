// End-to-end check that a half-written message is not lost when the app ends without quitting. The
// app is killed a moment after the words were typed, as a crash or a power cut ends it; and right
// after Windows says it is shutting down, when the app is ended without being told that it quits.
// Opened again, the box holds the words each time, and a message sent just before is not back in it.
//
//   pnpm build && node e2e/draft-through-crash.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Claude Code is a stand-in that takes messages and answers nothing.

import { strict as assert } from 'node:assert'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const userData = tempFolder('draft-crash-')
const work = join(userData, 'work')
mkdirSync(work)
const script = join(userData, 'stand-in.mjs')
const got = join(userData, 'got')
writeFileSync(got, '')
writeFileSync(script, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') appendFileSync(${JSON.stringify(got)}, JSON.stringify(m.message.content) + '\\n')
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-chat', tabs: ['s-chat'] } }],
  sessions: [{ id: 's-chat', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: `node '${script}'` } },
}))

const launch = async () => {
  const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: {
    ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
    OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: join(userData, 'claude-config'),
  } })
  const page = await app.firstWindow()
  const box = page.locator('.chat[data-session-id="s-chat"] .composer textarea')
  await box.waitFor({ timeout: 30_000 })
  return { app, box }
}
/** Ends the app at once, with nothing said to it. */
const kill = async (app) => {
  const main = app.process()
  const gone = new Promise((done) => main.once('exit', done))
  main.kill('SIGKILL')
  await gone
}

let { app, box } = await launch()
try {
  await box.fill('What I was writing')
  await sleep(2500)
  await kill(app)
  ;({ app, box } = await launch())
  assert.equal(await box.inputValue(), 'What I was writing', 'the words typed a moment before a crash are in the box again')
  console.log('PASS a half-written message is there after a crash')

  await box.press('Enter')
  for (const end = Date.now() + 20_000; Date.now() < end && !readFileSync(got, 'utf8').includes('What I was writing'); ) await sleep(100)
  assert.match(readFileSync(got, 'utf8'), /What I was writing/, 'the message reaches the agent')
  await sleep(2500)
  await kill(app)
  ;({ app, box } = await launch())
  assert.equal(await box.inputValue(), '', 'a message sent before a crash is not in the box again, to be sent twice')
  console.log('PASS a message sent is not back in the box after a crash')

  await box.fill('And one more thing')
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].emit('session-end', {}) })
  await sleep(300)
  await kill(app)
  ;({ app, box } = await launch())
  assert.equal(await box.inputValue(), 'And one more thing', 'the words typed as Windows shuts down are in the box again')
  console.log('PASS a half-written message is there after Windows shut down')
} finally {
  await closeApp(app)
}
console.log('draft-through-crash: ok')
