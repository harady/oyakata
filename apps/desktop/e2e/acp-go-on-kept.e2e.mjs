// End-to-end check that a chat over the Agent Client Protocol cut off by a restart is still asked to go
// on when its agent ended before it opened the conversation, with the request waiting for that: started
// again, it is asked, once. Hidden like layout.e2e.mjs; no real agent is started: the command is a
// stand-in.
//
//   pnpm build && node e2e/acp-go-on-kept.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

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
const CONVERSATION = '0a0b0c0d-2222-7222-8333-944455566678'
const data = tempFolder('acp-go-on-')
mkdirSync(join(data, 'work'))
const roomFile = join(data, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
const lines = (file) => existsSync(join(data, file)) ? readFileSync(join(data, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []

// The first one ends, its conversation not open yet, once the file "end" is there; the next opens it at once.
const script = join(data, 'stand-in.mjs')
writeFileSync(script, `import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const data = ${JSON.stringify(data)}
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
process.stdin.on('end', () => process.exit(0))
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    appendFileSync(join(data, 'sent.log'), JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/load') {
      if (existsSync(join(data, 'end'))) out({ id: m.id, result: null })
      else setInterval(() => { if (existsSync(join(data, 'end'))) process.exit(1) }, 50)
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: m.method === 'session/prompt' ? { stopReason: 'end_turn' } : {} })
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  sessions: [{ id: 's', vendor: 'antigravity', cwd: join(data, 'work'), title: 'Chat', createdAt: 1, lastActiveAt: 2, view: 'chat', chatOnly: true, vendorSessionId: CONVERSATION }],
  settings: { commands: { antigravity: process.platform === 'win32' ? `node "${script}"` : `node '${script}'` }, trustedFolders: [join(data, 'work')] },
}))
// It was in a turn as the app went away.
writeFileSync(join(data, 'working-sessions.json'), JSON.stringify(['s']))

const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: {
  ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_TEST_SYSTEM_ROOM: roomFile,
} })
const given = () => lines('room.json.turns').length
const loads = () => lines('sent.log').filter((m) => m.method === 'session/load').length
const asked = () => lines('sent.log').filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt.map((p) => p.text ?? '').join('').replace(/<oyakata-note>[^]*<\/oyakata-note>/, '').trim())
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.composer textarea')
  check('a chat cut off by a restart is given its turn to be asked to go on', await until(() => given() === 1 && loads() === 1))
  // The window looks every second whether its turn has come, and hands the request over as it does.
  await sleep(3000)
  check('the request waits for the conversation to open', asked().length === 0)
  writeFileSync(join(data, 'end'), '')
  const restart = page.locator('.pane').getByRole('button', { name: 'Restart', exact: true }).first()
  check('its agent ends before that', await until(() => restart.isVisible()))
  await sleep(3000)
  check('and is not started again by itself', loads() === 1)
  await restart.click()
  check('started again, it opens the conversation', await until(() => loads() === 2))
  await sleep(1000)
  await advanceMainTime(app, GAP_MS + 1000)
  check('and is asked to go on', await until(() => asked().length > 0), JSON.stringify(asked()))
  await advanceMainTime(app, GAP_MS + 1000)
  await sleep(5000)
  check('once', asked().length === 1 && /restarted while you were working/.test(asked()[0]), JSON.stringify(asked()))
  check('and it waits for no turn any more', !readFileSync(join(data, 'working-sessions.json'), 'utf8').includes('"s"'))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
