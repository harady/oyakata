// End-to-end check of a message edited and sent again (Edit message) whose agent ends before it reads it: like a
// message sent from the box, it shows as not delivered, with its way back into the box, there and after a restart,
// instead of vanishing. An edit the agent does read leaves nothing of the kind. Hidden like layout.e2e.mjs.
//
// No real agent is started: a Claude Code stand-in answers each message, and, asked to, takes a few seconds to start
// and then ends with an error, as an agent does that cannot start.
//
//   pnpm build && node e2e/chat-edit-not-delivered.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}

const data = tempFolder()
const work = join(data, 'work')
mkdirSync(work)
const conv = '11111111-2222-4333-8444-555555555555'
const folder = join(data, 'claude-home', 'projects', work.replace(/[^A-Za-z0-9]/g, '-'))
mkdirSync(folder, { recursive: true })
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)'); process.exit(0) }
const data = ${JSON.stringify(data)}
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const id = value('--session-id') ?? value('--resume') ?? randomUUID()
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const dir = ${JSON.stringify(folder)}
const file = join(dir, id + '.jsonl')
let last = null
const src = value('--resume') && join(dir, value('--resume') + '.jsonl')
if (src && existsSync(src)) {
  for (const l of readFileSync(src, 'utf8').trim().split('\\n')) {
    const o = JSON.parse(l)
    if (args.includes('--fork-session')) appendFileSync(file, JSON.stringify({ ...o, sessionId: id }) + '\\n')
    last = o.uuid
    if (o.uuid === value('--resume-session-at')) break
  }
}
const record = (o) => { const uuid = randomUUID(); appendFileSync(file, JSON.stringify({ parentUuid: last, sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid, ...o }) + '\\n'); last = uuid }
// Asked to, it cannot start: a few seconds, then an error.
if (existsSync(join(data, 'dies'))) { await sleep(3000); console.error('API Error: could not start'); process.exit(1) }
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = '', n = 0
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, 'received.log'), JSON.stringify(text) + '\\n')
    record({ type: 'user', message: { role: 'user', content: text } })
    setTimeout(() => {
      const mid = 'msg_' + randomUUID() + '_' + ++n
      record({ type: 'assistant', message: { id: mid, role: 'assistant', content: [{ type: 'text', text: 'Finished: ' + text }] } })
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Finished: ' + text }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }, 50)
  }
})
setInterval(() => {}, 1000)
`)
let prev = null
const line = (o) => {
  const l = JSON.stringify({ parentUuid: prev, sessionId: conv, cwd: work, timestamp: new Date().toISOString(), ...o }) + '\n'
  prev = o.uuid
  return l
}
const uid = (n) => `aaaaaaaa-0000-4000-8000-00000000000${n}`
const u = (n, text) => line({ type: 'user', uuid: uid(n), message: { role: 'user', content: text } })
const a = (n, text) => line({ type: 'assistant', uuid: uid(n), message: { id: 'm' + n, role: 'assistant', content: [{ type: 'text', text }] } })
writeFileSync(join(folder, conv + '.jsonl'), [u(1, 'First question'), a(2, 'Done one.'), u(3, 'Second question'), a(4, 'Done two.')].join(''))
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  activeWorkbenchId: 'wb',
  sessions: [{ id: 's_docs', vendor: 'claude', title: 'Docs', view: 'chat', chatOnly: true, cwd: work, createdAt: 1, vendorSessionId: conv }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_docs' } }],
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` }, trustedFolders: [work] },
}))
const received = () => {
  try {
    return readFileSync(join(data, 'received.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
const start = async (more = {}) => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [...rootArgs, appDir],
    env: { ...process.env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', ...more },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  page.on('dialog', (d) => d.accept().catch(() => {}))
  const chat = page.locator('.chat[data-session-id="s_docs"]')
  return { app, page, chat, box: chat.locator('.composer-box textarea') }
}
const edit = async (t, from, to) => {
  const m = t.chat.locator('.chat-user', { hasText: from }).last()
  await m.hover()
  await m.getByRole('button', { name: 'Edit message' }).click()
  await t.chat.getByRole('textbox', { name: 'Edit message' }).fill(to)
  await t.chat.locator('.chat-edit').getByRole('button', { name: 'Send' }).click()
}
const EDITED = 'Edited while the agent cannot start'

let t = await start()
try {
  await t.chat.getByText('Done two.').waitFor()
  await until(() => t.box.isEnabled())
  // An edit the agent reads: in the conversation, and no card left of it.
  await edit(t, 'Second question', 'Second question, edited once')
  check('an edit reaches the agent', await until(() => received().includes('Second question, edited once')))
  await t.chat.getByText('Finished: Second question, edited once').waitFor()
  check('and leaves no card once it is in the conversation', await until(async () => (await t.chat.locator('.chat-sent-card').count()) === 0))
  await sleep(1500)

  // An edit whose agent cannot start: it ends, not having read it.
  writeFileSync(join(data, 'dies'), '')
  await edit(t, 'Second question, edited once', EDITED)
  const card = t.chat.locator('.chat-sent-card', { hasText: EDITED })
  check('an edit sent to an agent that cannot start shows as not delivered', await until(async () => (await card.count()) === 1 && (await card.innerText()).includes('Not delivered?'), 40_000),
    JSON.stringify({ cards: await t.chat.locator('.chat-sent-card').allInnerTexts(), box: await t.box.inputValue() }))
  check('with its way back into the box', (await card.getByRole('button', { name: 'Put back in the box' }).count()) === 1)
  check('the agent never got it', !received().includes(EDITED))
} finally {
  await closeApp(t.app)
}

// After a restart it is still there, to put back.
rmSync(join(data, 'dies'), { force: true })
t = await start()
try {
  await t.chat.getByText('Done one.').waitFor()
  const card = t.chat.locator('.chat-sent-card', { hasText: EDITED })
  check('after a restart it still shows as not delivered', await until(async () => (await card.count()) === 1 && (await card.innerText()).includes('Not delivered?'), 40_000),
    JSON.stringify(await t.chat.locator('.chat-sent-card').allInnerTexts()))
  await card.getByRole('button', { name: 'Put back in the box' }).click()
  check('put back, it is in the box', await until(async () => (await t.box.inputValue()).includes(EDITED)))
} finally {
  await closeApp(t.app)
}
// Codex: an edit opens a new chat, drawn while the edit waits for the agent. One card there too, while it waits and
// when the agent ends not having read it.
const codexHome = join(data, 'codex-home')
const day = join(codexHome, 'sessions', '2026', '11', '30')
mkdirSync(day, { recursive: true })
const THREAD = '0a0b0c0d-1111-7222-8333-944455566677'
const rollout = (id) => join(day, 'rollout-2026-11-30T09-00-00-' + id + '.jsonl')
const item = (o, type = 'response_item') => JSON.stringify({ timestamp: new Date().toISOString(), type, payload: o }) + '\n'
const turnLines = (id, text, answer) => item({ type: 'task_started', turn_id: id }, 'event_msg') +
  item({ type: 'message', role: 'user', id: 'u-' + id, content: [{ type: 'input_text', text }] }) +
  item({ type: 'message', role: 'assistant', id: 'a-' + id, content: [{ type: 'output_text', text: answer }] }) +
  item({ type: 'task_complete', turn_id: id }, 'event_msg')
writeFileSync(rollout(THREAD), turnLines('0a0b0c0d-2222-7222-8333-000000000001', 'First Codex question', 'Codex done one.') + turnLines('0a0b0c0d-2222-7222-8333-000000000002', 'Second Codex question', 'Codex done two.'))
writeFileSync(join(data, 'fake-codex.mjs'), `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (!args.includes('app-server')) { setInterval(() => {}, 1000) }
const data = ${JSON.stringify(data)}
const day = ${JSON.stringify(day)}
const rollout = (id) => join(day, 'rollout-2026-11-30T09-00-00-' + id + '.jsonl')
let threadId = '${THREAD}'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const add = (type, payload) => appendFileSync(rollout(threadId), JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
let turn = null, rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0;) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'account/rateLimits/read') out({ id: m.id, result: { rateLimits: { limitId: 'codex', primary: null, secondary: null } } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      if (m.params.threadId) threadId = m.params.threadId
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: turn ? 'active' : m.params.threadId === threadId ? 'idle' : 'notLoaded' } } } })
    else if (m.method === 'hooks/list') out({ id: m.id, result: { data: [{ cwd: m.params.cwds[0], hooks: [], warnings: [], errors: [] }] } })
    else if (m.method === 'thread/fork') {
      const lines = readFileSync(rollout(m.params.threadId), 'utf8').trimEnd().split('\\n')
      const at = m.params.beforeTurnId ? lines.findIndex((l) => { const o = JSON.parse(l); return o.type === 'event_msg' && o.payload.type === 'task_started' && o.payload.turn_id === m.params.beforeTurnId }) : lines.length
      threadId = randomUUID()
      writeFileSync(rollout(threadId), lines.slice(0, at).map((l) => l + '\\n').join(''))
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd, forkedFromId: m.params.threadId } } })
    } else if (m.method === 'turn/start') {
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      appendFileSync(join(data, 'codex-received.log'), JSON.stringify(text) + '\\n')
      // Asked to, it ends on the message, not having recorded it.
      if (existsSync(join(data, 'codex-dies'))) { await new Promise((r) => setTimeout(r, 1500)); process.exit(1) }
      turn = randomUUID()
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      // Slow to record it: the card waits meanwhile.
      await new Promise((r) => setTimeout(r, 3000))
      add('event_msg', { type: 'task_started', turn_id: turn })
      add('response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] })
      add('response_item', { type: 'message', role: 'assistant', id: 'a-' + turn, content: [{ type: 'output_text', text: 'Codex finished: ' + text }] })
      add('event_msg', { type: 'task_complete', turn_id: turn })
      out({ method: 'item/completed', params: { threadId, turnId: turn, item: { type: 'agentMessage', id: 'a-' + turn, text: 'Codex finished: ' + text, phase: 'final_answer' } } })
      const done = turn
      turn = null
      out({ method: 'turn/completed', params: { threadId, turn: { id: done, status: 'completed', error: null } } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
setInterval(() => {}, 1000)
`)
const codexState = JSON.parse(readFileSync(join(data, 'state.json'), 'utf8'))
codexState.sessions.push({ id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 2, vendorSessionId: THREAD })
codexState.workbenches = [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_codex' } }]
codexState.settings.commands.codex = `node '${join(data, 'fake-codex.mjs')}'`
writeFileSync(join(data, 'state.json'), JSON.stringify(codexState))
t = await start({ CODEX_HOME: codexHome })
try {
  const codex = t.page.locator('.chat[data-session-id="s_codex"]')
  await codex.getByText('Codex done two.').waitFor()
  const cards = () => t.page.locator('.chat:visible .chat-sent-card')
  const editCodex = async (from, to) => {
    const m = codex.locator('.chat-user', { hasText: from }).last()
    await m.hover()
    await m.getByRole('button', { name: 'Edit message' }).click()
    await codex.getByRole('textbox', { name: 'Edit message' }).fill(to)
    await codex.locator('.chat-edit').getByRole('button', { name: 'Send' }).click()
  }
  const SLOW = 'Codex edit read late'
  await editCodex('Second Codex question', SLOW)
  let most = 0
  const seen = await until(async () => {
    most = Math.max(most, await cards().count())
    return (await t.page.locator('.chat:visible').getByText('Codex finished: ' + SLOW).count()) > 0
  }, 40_000)
  check('a Codex edit, in its new chat, reaches the agent', seen, JSON.stringify(await cards().allInnerTexts()))
  check('and shows one card while it waits to be read', most === 1, String(most))
  check('and none once it is in the conversation', await until(async () => (await cards().count()) === 0))
  await sleep(1500)
  writeFileSync(join(data, 'codex-dies'), '')
  const DIES = 'Codex edit the agent ends on'
  const shown = t.page.locator('.chat:visible')
  const m = shown.locator('.chat-user', { hasText: SLOW }).last()
  await m.hover()
  await m.getByRole('button', { name: 'Edit message' }).click()
  await shown.getByRole('textbox', { name: 'Edit message' }).fill(DIES)
  await shown.locator('.chat-edit').getByRole('button', { name: 'Send' }).click()
  check('a Codex edit whose agent ends shows one card, as not delivered', await until(async () => (await cards().count()) >= 1 && (await cards().first().innerText()).includes('Not delivered?'), 40_000) &&
    await sleep(1500).then(async () => (await cards().count()) === 1), JSON.stringify(await cards().allInnerTexts()))
} finally {
  await closeApp(t.app)
}
process.exit(failed ? 1 : 0)
