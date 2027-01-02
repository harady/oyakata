// End-to-end check of a message that waits for its files, the person typing on at once: it goes, or is queued, with
// the words it had as Enter or Ctrl+Enter was pressed, and what was typed after them stays in the box.
// - A Claude Code chat: a large picture pasted, Enter, and typing on while it is read.
// - A Codex chat at work: a large file attached, Ctrl+Enter (queued), and typing on while it is copied.
// Hidden like layout.e2e.mjs. No real agent is started: stand-ins for Claude Code and the Codex app-server.
//
//   pnpm build && node e2e/chat-typed-while-files-read.e2e.mjs

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (data, extra = {}) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...extra },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}


const THREAD = '0a0b0c0d-1111-7222-8333-944455566691'
const data = tempFolder()
for (const dir of ['work', 'codex-home']) mkdirSync(join(data, dir))
const model = (slug, name, priority) => ({ slug, display_name: name, visibility: 'list', priority, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }], default_reasoning_level: 'medium', service_tiers: [] })
const models = [model('plain-model', 'Plain Model', 0), model('quick-model', 'Quick Model', 1)]
// A turn "slow" goes on until the file finish is there. The conversation has "sent elsewhere" only once the file write is.
writeFileSync(join(data, 'codex-stand-in.mjs'), `import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: ${JSON.stringify(models)} })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const data = process.env.OYAKATA_E2E_DIR
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-12-24T09-00-00-${THREAD}.jsonl')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const record = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
const threadId = '${THREAD}'
let turn = null
const finish = () => {
  const id = turn
  turn = null
  out({ method: 'item/completed', params: { threadId, turnId: id, item: { type: 'agentMessage', id: 'm-' + id, text: 'Finished ' + id, phase: 'final_answer' } } })
  record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text: 'Finished ' + id }] })
  record('event_msg', { type: 'task_complete', turn_id: id })
  out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
}
const steered = []
// An answer written in two halves; what was sent meanwhile is read after it, and answered in the same turn.
const long = (text) => {
  const id = turn
  const item = (type, id_, more) => out({ method: type, params: { threadId, turnId: id, item: { id: id_, ...more } } })
  const say = (id_, text_) => {
    record('response_item', { type: 'message', role: 'assistant', id: id_, content: [{ type: 'output_text', text: text_ }] })
    item('item/completed', id_, { type: 'agentMessage', text: text_, phase: 'final_answer' })
  }
  const user = (id_, text_) => {
    record('response_item', { type: 'message', role: 'user', id: id_, content: [{ type: 'input_text', text: text_ }] })
    item('item/started', id_, { type: 'userMessage', content: [{ type: 'text', text: text_ }] })
    item('item/completed', id_, { type: 'userMessage', content: [{ type: 'text', text: text_ }] })
  }
  record('event_msg', { type: 'task_started', turn_id: id })
  user('u-' + id, text)
  item('item/started', 'long', { type: 'agentMessage', text: '' })
  out({ method: 'item/agentMessage/delta', params: { threadId, turnId: id, itemId: 'long', delta: 'The first half of the answer' } })
  const waits = setInterval(() => {
    if (!existsSync(join(data, 'finish-long'))) return
    clearInterval(waits)
    out({ method: 'item/agentMessage/delta', params: { threadId, turnId: id, itemId: 'long', delta: ' and the second half.' } })
    say('long', 'The first half of the answer and the second half.')
    steered.forEach((t, i) => user('steered-' + i, t))
    say('after', 'Noted both.')
    turn = null
    record('event_msg', { type: 'task_complete', turn_id: id })
    out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
  }, 50)
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(join(data, 'sent.log'), JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      record('session_meta', { id: threadId, cwd: m.params.cwd })
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: turn ? 'active' : 'idle' } } } })
    else if (m.method === 'turn/start') {
      turn = 'turn-' + randomUUID()
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      const once = (name, then) => {
        const waits = setInterval(() => {
          if (!existsSync(join(data, name))) return
          clearInterval(waits)
          then()
        }, 50)
      }
      const taken = () => {
        record('event_msg', { type: 'task_started', turn_id: turn })
        record('response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] })
        if (text.startsWith('slow')) once('finish', finish)
        else setTimeout(finish, 50)
      }
      if (text === 'long answer') long(text)
      else if (text === 'sent elsewhere') once('write', taken)
      else taken()
    } else if (m.method === 'turn/steer') {
      // Held until the answer being written is whole, as Codex does with instant_interrupt off.
      steered.push(m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join(''))
      out({ id: m.id, result: { turnId: turn } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
// A Claude Code stand-in: it answers each message, and says so through the hooks it is given.
const conversation = '11111111-2222-4333-8444-555555555555'
const work = join(data, 'work')
const claudeFolder = join(data, 'claude-home', 'projects', work.replace(/[^A-Za-z0-9]/g, '-'))
mkdirSync(claudeFolder, { recursive: true })
writeFileSync(join(claudeFolder, conversation + '.jsonl'), [
  { type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'First question' } },
  { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Done one.' }] } },
].map((o) => JSON.stringify({ sessionId: conversation, cwd: work, timestamp: new Date().toISOString(), ...o }) + '\n').join(''))
writeFileSync(join(data, 'claude-stand-in.mjs'), `import { appendFileSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)'); process.exit(0) }
const data = process.env.OYAKATA_E2E_DIR
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
const id = value('--session-id') ?? value('--resume')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = args.includes('--settings') ? JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} : {}
const hook = async (name, extra = {}) => { const url = hooks[name]?.[0]?.hooks?.[0]?.url; if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {}) }
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
void hook('SessionStart')
let rest = '', n = 0
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, 'claude-received.log'), JSON.stringify(text) + '\\n')
    void hook('UserPromptSubmit', { prompt: text })
    setTimeout(() => {
      const mid = 'msg_' + randomUUID() + '_' + ++n
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Finished.' }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
      void hook('Stop')
    }, 50)
  }
})
setInterval(() => {}, 1000)
`)
const command = (file) => (process.platform === 'win32' ? `node "${join(data, file)}"` : `node '${join(data, file)}'`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 1, launch: { model: 'plain-model', effort: 'medium' } },
    { id: 's_claude', vendor: 'claude', title: 'Claude chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 2, vendorSessionId: conversation },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_codex', tabs: ['s_codex', 's_claude'] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: command('codex-stand-in.mjs'), claude: command('claude-stand-in.mjs') }, trustedFolders: [work], continueAfterRestart: false },
}))
const claudeReceived = () => read(data, 'claude-received.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const queued = async (page) => (await page.locator('.codex-follow-ups .codex-follow-up-text').allInnerTexts()).map((t) => t.trim())
const big = join(work, 'big.log')
writeFileSync(big, 'x'.repeat(15 * 1024 * 1024))

let app
try {
  app = await launch(data, { OYAKATA_KEEP_SESSIONS: '0' })
  const page = app.page
  const codexBox = page.locator('.chat[data-session-id="s_codex"] .composer-box textarea')
  const files = () => page.locator('.composer-attachments > li').count()

  // Codex at work; a large file attached, queued with Ctrl+Enter, and typing on at once.
  await until(() => codexBox.isEnabled())
  await codexBox.fill('slow one')
  await codexBox.press('Enter')
  check('Codex is at work', await until(() => page.locator('.composer .stop').isVisible()))
  await page.evaluate((p) => window.dispatchEvent(new CustomEvent('oyakata:attach-to-chat', { detail: { sessionId: 's_codex', paths: [p] } })), big)
  await until(async () => (await files()) === 1)
  await sleep(1500)
  // Loaded again, the file is copied anew as the message is queued, which takes a moment.
  await page.reload()
  await until(async () => (await files()) === 1)
  await until(() => page.locator('.composer .send').isVisible())
  await sleep(2500)
  await codexBox.pressSequentially('read this file')
  await codexBox.press('Control+Enter')
  await codexBox.pressSequentially('next', { delay: 40 })
  check('queued with the words it had at Ctrl+Enter', await until(async () => (await queued(page)).some((t) => t.startsWith('read this file')), 10_000), JSON.stringify(await queued(page)))
  check('and only what was typed after them stays in the box', await until(async () => (await codexBox.inputValue()) === 'next', 5_000), JSON.stringify({ box: await codexBox.inputValue(), queue: await queued(page) }))

  // A Claude Code chat: a large picture pasted, Enter at once, and typing on while it is read.
  await page.locator('.pane .tab', { hasText: 'Claude chat' }).click()
  const claudeBox = page.locator('.chat[data-session-id="s_claude"] .composer-box textarea')
  await page.locator('.chat[data-session-id="s_claude"]').getByText('Done one.').waitFor({ timeout: 30_000 })
  await until(() => claudeBox.isEnabled())
  await page.evaluate(() => {
    const bytes = new Uint8Array(12 * 1024 * 1024)
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536))
    window.__picture = new File([bytes], 'shot.png', { type: 'image/png' })
  })
  await claudeBox.pressSequentially('look at this')
  await page.evaluate(() => {
    const box = document.querySelector('.chat[data-session-id="s_claude"] .composer-box textarea')
    const data = new DataTransfer()
    data.items.add(window.__picture)
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await claudeBox.press('Enter')
  await claudeBox.pressSequentially(' next', { delay: 15 })
  check('sent with the words it had at Enter', await until(() => claudeReceived().some((t) => t.endsWith('look at this')), 20_000), JSON.stringify(claudeReceived()))
  check('and only what was typed after them stays in the box', await until(async () => (await claudeBox.inputValue()) === ' next', 5_000), JSON.stringify({ box: await claudeBox.inputValue(), received: claudeReceived() }))

  const pasteAndType = async (words) => {
    await claudeBox.fill('')
    await claudeBox.pressSequentially(words)
    await page.evaluate(() => {
      const box = document.querySelector('.chat[data-session-id="s_claude"] .composer-box textarea')
      const data = new DataTransfer()
      data.items.add(window.__picture)
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await claudeBox.press('Enter')
  }
  // Enter pressed again while the picture is read: the words of the last Enter go, all of them. A larger picture, read for
  // longer, and the words put in at once, so that the second Enter comes while it is read.
  await page.evaluate(() => {
    const bytes = new Uint8Array(19 * 1024 * 1024)
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536))
    window.__picture = new File([bytes], 'large.png', { type: 'image/png' })
  })
  await pasteAndType('second')
  await page.keyboard.insertText(' and more')
  await claudeBox.press('Enter')
  check('Enter again while it is read sends the words it has then', await until(() => claudeReceived().some((t) => t.endsWith('second and more')), 20_000), JSON.stringify(claudeReceived()))
  check('and leaves nothing of them in the box', await until(async () => (await claudeBox.inputValue()) === '', 5_000) && !claudeReceived().some((t) => t.endsWith('second')), JSON.stringify({ box: await claudeBox.inputValue(), received: claudeReceived() }))
  // Typing on quickly as it goes: nothing typed is lost, not even while the message leaves the box.
  const typedOn = ' too, typed on quickly as the message goes, a letter every few milliseconds'
  await pasteAndType('third')
  await claudeBox.pressSequentially(typedOn, { delay: 5 })
  check('typed on quickly, the message goes with the words it had at Enter', await until(() => claudeReceived().some((t) => t.endsWith('third')), 20_000), JSON.stringify(claudeReceived()))
  check('and every letter typed since is in the box', await until(async () => (await claudeBox.inputValue()) === typedOn, 5_000), JSON.stringify({ box: await claudeBox.inputValue(), received: claudeReceived() }))
} finally {
  if (app) await quit(app).catch(() => {
    if (alive(app.proc.pid)) process.kill(app.proc.pid)
  })
}
process.exit(failed ? 1 : 0)
