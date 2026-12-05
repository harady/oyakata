// A Codex chat goes on with a long conversation: its app-server is asked to open it without its
// history (the chat reads that from Codex's own file), as the whole of a long one comes back as a
// single line too long to read, and the conversation would never be known open. Held mail for it
// then goes in as a turn.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder('codex-resume-long-')
const work = join(data, 'work')
const standIn = join(data, 'codex.mjs')
const heldFile = join(data, 'held-messages.json')
const sentLog = join(data, 'codex.sent.log')
const THREAD = '0a0b0c0d-3333-7333-8444-955566677788'
const message = 'A word for a long conversation.'
mkdirSync(work)
writeFileSync(heldFile, JSON.stringify({ savedAt: Date.now(), messages: [{ to: 's_codex', text: message, id: 'held-0', at: Date.now() }] }))

// Codex's app-server, a stand-in. Asked for a conversation's history as it opens one, it gives
// all of it, as Codex does: here a single line of several megabytes.
writeFileSync(standIn, String.raw`
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (!args.includes('app-server')) setInterval(() => {}, 1000)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const thread = (cwd, turns) => ({ id: '${THREAD}', cwd, turns })
let n = 0
let rest = ''
if (args.includes('app-server')) process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0' } })
    else if (m.method === 'thread/resume') {
      const history = m.params.excludeTurns === true ? [] : [{ id: 'turn-old', status: 'completed', items: [{ type: 'agentMessage', id: 'old', text: 'x'.repeat(6_000_000) }] }]
      out({ id: m.id, result: { thread: thread(m.params.cwd, history), model: 'stand-in' } })
    } else if (m.method === 'thread/start') out({ id: m.id, result: { thread: thread(m.params.cwd, []), model: 'stand-in' } })
    else if (m.method === 'turn/start') {
      const turn = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
      setTimeout(() => out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id: turn, status: 'completed', error: null } } }), 200)
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{
    id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex chat', createdAt: 1, view: 'chat', chatOnly: true,
    vendorSessionId: THREAD, launch: { permission: 'full-access' }, chosenPermission: 'full-access',
  }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { codex: `node '${standIn}'` } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  CODEX_HOME: join(data, 'codex-home'), CLAUDE_CONFIG_DIR: join(data, 'claude-home'),
} })
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
const held = () => JSON.parse(readFileSync(heldFile, 'utf8')).messages.map((m) => m.text)
const textOf = (m) => (m.params?.input ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('')
const until = async (condition, timeout = 30_000) => {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (condition()) return true
    await new Promise((done) => setTimeout(done, 100))
  }
  return false
}

try {
  await app.firstWindow()
  assert.ok(await until(() => sent().some((m) => m.method === 'thread/resume')), 'the conversation is opened to go on with')
  assert.ok(
    await until(() => sent().some((m) => m.method === 'turn/start' && textOf(m).includes(message)) && held().length === 0),
    'the held message goes in as a turn: ' + JSON.stringify({ held: held(), sent: sent().map((m) => m.method) }),
  )
  const resume = sent().find((m) => m.method === 'thread/resume')
  assert.equal(resume.params.threadId, THREAD)
  assert.equal(resume.params.excludeTurns, true, 'its history is not asked for')
  console.log('PASS a long Codex conversation goes on, and held mail goes in')
} finally {
  await app.close()
}
