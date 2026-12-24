// A chat takes a while to open its conversation, and may fail to. What is sent meanwhile by someone
// with no words left on screen (an answer in Your turn, a message from another session) must not be
// told as sent and then lost with it: an answer says whether it went once it is known, and a message
// is held until the conversation is open. Neither is given twice. With stand-ins for the agents.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
const claudeHome = join(userData, 'claude-home')
const codexHome = join(userData, 'codex-home')
for (const folder of [work, claudeHome, codexHome]) mkdirSync(folder)
const where = join(userData, 'where.json')
const heard = join(userData, 'heard.jsonl')
const starts = join(userData, 'starts.txt')

/** How long the stand-ins take to open a conversation. */
const OPENING_MS = 4000
/** The conversations that fail to open have this in their ID. */
const FAILS = 'dead'

const lead = join(userData, 'lead.mjs')
writeFileSync(lead, `import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)'); process.exit(0) }
writeFileSync(${JSON.stringify(where)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL }))
process.stdout.write('ready\\r\\n> ')
process.stdin.resume()
`)

// Speaks ACP or, started as Codex is, its app-server's protocol.
const chat = join(userData, 'chat.mjs')
writeFileSync(chat, `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const hear = (id, input) => appendFileSync(${JSON.stringify(heard)}, JSON.stringify({ id, input }) + '\\n')
const open = (m, id, result) => {
  appendFileSync(${JSON.stringify(starts)}, id + '\\n')
  setTimeout(() => id.includes('${FAILS}') ? out({ id: m.id, error: { code: -32603, message: 'The conversation could not be read' } }) : out({ id: m.id, result }), ${OPENING_MS})
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  else if (m.method === 'session/load') open(m, m.params.sessionId, {})
  else if (m.method === 'thread/resume') open(m, m.params.threadId, { thread: { id: m.params.threadId, cwd: m.params.cwd } })
  else if (m.method === 'session/prompt') {
    hear(m.params.sessionId, m.params.prompt)
    out({ id: m.id, result: { stopReason: 'end_turn' } })
  } else if (m.method === 'turn/start') {
    const { threadId, input } = m.params
    const turn = { id: 'turn-' + m.id, status: 'inProgress' }
    hear(threadId, input)
    out({ id: m.id, result: { turn } })
    out({ method: 'turn/started', params: { threadId, turn } })
    out({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed' } } })
  } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
})
`)

const conversation = (n, fails) => `0a0b0c0d-${fails ? FAILS : '2222'}-7222-8333-94445556667${n}`
const chats = [
  { id: 's_notes', vendor: 'antigravity', title: 'Notes', fails: true },
  { id: 's_api', vendor: 'codex', title: 'API', fails: true },
  { id: 's_docs', vendor: 'antigravity', title: 'Docs', fails: false },
  { id: 's_web', vendor: 'codex', title: 'Web', fails: false },
  // Answered on a phone.
  { id: 's_ideas', vendor: 'antigravity', title: 'Ideas', fails: true, phone: true },
  { id: 's_plans', vendor: 'codex', title: 'Plans', fails: false, phone: true },
].map((c, i) => ({ ...c, conversation: conversation(i, c.fails) }))
// What Codex keeps of a conversation: without it, there is none to open.
const kept = join(codexHome, 'sessions', '2026', '12', '01')
mkdirSync(kept, { recursive: true })
for (const c of chats.filter((c) => c.vendor === 'codex')) {
  writeFileSync(join(kept, `rollout-2026-12-01T01-00-00-${c.conversation}.jsonl`), JSON.stringify({ timestamp: '2026-12-01T01:00:00.000Z', type: 'session_meta', payload: { id: c.conversation, cwd: work } }) + '\n')
}
// Each chat asks something; those answered on a phone ask twice, the second answered as the first starts the chat.
const questions = [...chats, ...chats.filter((c) => c.phone)]
writeFileSync(join(userData, 'items.json'), JSON.stringify({
  lastN: questions.length,
  items: questions.map((c, i) => ({
    n: i + 1, title: `${c.title} 1.${i}`, state: 'needs-you', owner: { session: c.id },
    ask: { question: `Publish ${c.title} today?`, choices: ['Yes', 'No'], by: c.id, at: 1000 + i },
    links: { sessions: [c.id], urls: [] }, log: [], createdAt: 1000 + i, updatedAt: 1000 + i,
  })),
}))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  sessions: [
    { id: 's_lead', vendor: 'claude', cwd: work, title: 'Release lead', createdAt: 1, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' },
    ...chats.map((c, i) => ({ id: c.id, vendor: c.vendor, cwd: work, title: c.title, createdAt: 2 + i, view: 'chat', chatOnly: true, vendorSessionId: c.conversation })),
  ],
  // The chats are in no workbench, so none is started before it is answered.
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_lead' } }],
  settings: { mobile: true, commands: { claude: `node '${lead}'`, antigravity: `node '${chat}'`, codex: `node '${chat}'` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const linesOf = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [])
const heardBy = (c, words) => linesOf(heard).map((l) => JSON.parse(l)).filter((h) => h.id === c.conversation && JSON.stringify(h.input).includes(words)).length
const opening = (c) => until(() => linesOf(starts).includes(c.conversation), 40_000)
const notes = (n) => JSON.parse(readFileSync(join(userData, 'items.json'), 'utf8')).items.find((i) => i.n === n).log.map((l) => l.what).join(' | ')

const port = 20000 + Math.floor(Math.random() * 20000)
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_TRUST_ALL_FOLDERS: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome },
})
try {
  const page = await app.firstWindow()
  check('the session that sends runs', await until(() => existsSync(where), 60_000))
  const cli = async (...args) => (await fetch(JSON.parse(readFileSync(where, 'utf8')).url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_lead', args, cwd: work }) })).json()

  for (const [i, c] of chats.filter((c) => !c.phone).entries()) {
    const turn = page.getByRole('dialog', { name: 'Your turn' })
    await page.locator('.sidebar .side-turn').click()
    const row = turn.locator('li', { hasText: `Publish ${c.title} today?` })
    if (!(await row.locator('.item-choices button').first().isVisible())) await row.locator('button').first().click()
    await row.locator('.item-choices button').first().click()
    check(`${c.title}: its agent is started to take the answer`, await opening(c))
    // A session may send three messages a minute: the last chat gets none.
    const mail = i < 3 ? cli('session', 'send', '--to', c.title, 'Hello from the lead') : null
    await pause(1000)
    check(`${c.title}: not said to be sent while the conversation opens`, !/was sent/.test(notes(i + 1)), notes(i + 1))
    const outcome = c.fails ? /could not be sent/ : /was sent/
    check(`${c.title}: then said ${c.fails ? 'not to be sent' : 'to be sent'}`, await until(() => outcome.test(notes(i + 1)), OPENING_MS + 10_000), notes(i + 1))
    if (c.fails) check(`${c.title}: and so on the question`, await until(() => turn.getByText('could not be reached').isVisible(), 3000))
    if (mail) {
      const { ok, message } = await mail
      // Told as sent, it is with the agent by then; held is as true.
      const heardThen = heardBy(c, 'Hello from the lead')
      check(`${c.title}: a message from another session is said to be sent only once it is`, ok && (/^Held/.test(message) || heardThen === 1), message)
      if (!c.fails) check(`${c.title}: it is given once the conversation is open`, await until(() => heardBy(c, 'Hello from the lead') === 1))
    }
    await pause(4000)
    if (mail) check(`${c.title}: the agent hears the message ${c.fails ? 'not at all' : 'once'}`, heardBy(c, 'Hello from the lead') === (c.fails ? 0 : 1), String(heardBy(c, 'Hello from the lead')))
    check(`${c.title}: the agent hears the answer ${c.fails ? 'not at all' : 'once'}`, heardBy(c, 'Yes') === (c.fails ? 0 : 1), String(heardBy(c, 'Yes')))
    await page.keyboard.press('Escape')
    await turn.waitFor({ state: 'hidden' })
  }

  const post = async (path, body, token) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return JSON.parse(await res.text())
  }
  let code
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code))
  const { token } = await post('/api/pair', { code, name: 'Phone' })
  for (const c of chats.filter((c) => c.phone)) {
    const first = chats.indexOf(c) + 1
    const second = questions.lastIndexOf(c) + 1
    const starts = post('/api/item-answer', { n: first, answer: { choice: 0 } }, token)
    check(`${c.title}: its agent is started by an answer from the phone`, await opening(c))
    const joins = post('/api/item-answer', { n: second, answer: { choice: 1 } }, token)
    await pause(1000)
    check(`${c.title}: another given meanwhile is not said to be sent yet`, !/was sent/.test(notes(second)), notes(second))
    const told = [(await starts).sent, (await joins).sent]
    check(`${c.title}: the phone is told both ${c.fails ? 'did not go' : 'went'}`, told.every((sent) => sent === !c.fails), JSON.stringify(told))
    check(`${c.title}: as is the item`, (c.fails ? /could not be sent/ : /was sent/).test(notes(second)), notes(second))
    await pause(1000)
    const times = [heardBy(c, 'Yes'), heardBy(c, 'No')]
    check(`${c.title}: the agent hears each ${c.fails ? 'not at all' : 'once'}`, times.every((n) => n === (c.fails ? 0 : 1)), JSON.stringify(times))
  }
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
