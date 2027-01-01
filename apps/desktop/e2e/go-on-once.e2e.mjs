// End-to-end check that a Codex chat cut off by a restart is asked to go on once, though Codex is long
// in opening the conversation and the window is loaded again meanwhile: the request waits for the
// conversation, and no other is made. Hidden like layout.e2e.mjs; no real agent is started: the Codex
// command is a stand-in.
//
//   pnpm build && node e2e/go-on-once.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
// The least time between two asked (GO_ON_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 30_000
const THREAD = '0a0b0c0d-1111-7222-8333-944455566693'
const data = tempFolder('go-on-once-')
for (const dir of ['work', 'codex-home']) mkdirSync(join(data, dir))
const roomFile = join(data, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
const lines = (file) => existsSync(join(data, file)) ? readFileSync(join(data, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []

// The conversation opens once the file "open" is there.
writeFileSync(join(data, 'codex-stand-in.mjs'), `import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const data = process.env.OYAKATA_E2E_DIR
const threadId = '${THREAD}'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
const late = []
setInterval(() => { if (existsSync(join(data, 'open'))) for (const o of late.splice(0)) out(o) }, 50)
process.stdin.on('end', () => process.exit(0))
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(join(data, 'sent.log'), JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') late.push({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    else if (m.method === 'turn/start') {
      const id = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
      setTimeout(() => out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } }), 50)
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1, lastActiveAt: 2, vendorSessionId: THREAD }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${join(data, 'codex-stand-in.mjs')}"` : `node '${join(data, 'codex-stand-in.mjs')}'` }, trustedFolders: [join(data, 'work')] },
}))
// It was in a turn as the app went away.
writeFileSync(join(data, 'working-sessions.json'), JSON.stringify(['s_codex']))

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir, ...rootArgs],
  env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_TEST_SYSTEM_ROOM: roomFile },
})
/** How often the session was given its turn to be asked, and the requests Codex was given. */
const given = () => lines('room.json.turns').length
const asked = () => lines('sent.log').filter((m) => m.method === 'turn/start').map((m) => m.params.input.map((x) => x.text).join(''))
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.composer textarea')
  check('a chat cut off by a restart is given its turn to be asked to go on', await until(() => given() === 1))
  // The window looks every second whether its turn has come, and hands the request over as it does.
  await sleep(3000)
  check('the request waits for the conversation to open', asked().length === 0)
  await page.reload()
  await page.waitForSelector('.composer textarea')
  await sleep(2000)
  await advanceMainTime(app, GAP_MS + 1000)
  await sleep(6000)
  check('the window loaded again is given no other turn', given() === 1, String(given()))
  writeFileSync(join(data, 'open'), '')
  check('once the conversation is open, the chat is asked', await until(() => asked().length > 0))
  await advanceMainTime(app, GAP_MS + 1000)
  await sleep(5000)
  check('once', asked().length === 1 && /restarted/i.test(asked()[0]), JSON.stringify(asked()))
  check('and it waits for no turn any more', given() === 1 && !readFileSync(join(data, 'working-sessions.json'), 'utf8').includes('s_codex'))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)
