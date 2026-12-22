// The conversation /clear left can be gone back to from the "Context cleared" line, in a chat with
// no terminal and in one read from a terminal: its agent is started again, resuming it. The app
// started again while nothing was said since keeps showing it cleared, starts the agent without the
// old conversation, and still offers the way back. The next message begins a new one: no way back then.
//
//   pnpm build && node e2e/chat-undo-clear.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const OLD = '11111111-2222-4333-8444-555555555555'

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failures++
}
// The app's own page: not the hidden one that carries the earlier page storage across on a first start.
const appPage = async (app) => {
  let page = null
  await until(() => (page = app.windows().find((w) => !w.url().endsWith('previous.html')) ?? null), 30_000)
  if (!page) throw new Error('No app window')
  return page
}
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

// Stands in for Claude Code: it takes messages as typed into a terminal or as stream-json, ends the
// conversation on /clear as Claude Code does (its hook says so), and gives the next message a new one.
const standIn = (log, heard) => `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.348 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const stream = args.includes('--input-format')
if (args.includes('-p') && !stream) process.exit(0)
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n')
const hear = (...what) => appendFileSync(${JSON.stringify(heard)}, [process.pid, process.uptime().toFixed(1), ...what].join(' ') + '\\n')
let id = value('--resume') ?? value('--session-id') ?? randomUUID()
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e')
mkdirSync(dir, { recursive: true })
const hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
const post = async (name, extra = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).then((r) => hear(name, r.status), (e) => hear(name, e.cause?.code ?? e.message))
  else hear(name, 'has no address')
}
const out = (o) => stream && process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const record = (type, content, mid) => appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ type, uuid: randomUUID(), message: { role: type, ...(mid ? { id: mid } : {}), content } }) + '\\n')
const box = () => stream || process.stdout.write('\\r\\n' + '\\u2500'.repeat(process.stdout.columns || 80) + '\\u276f \\x1b[2mTry "fix typecheck errors"\\x1b[22m\\r\\n' + '\\u2500'.repeat(process.stdout.columns || 80) + '\\r\\n')
const take = async (text) => {
  if (text === '/clear') {
    await post('SessionEnd', { reason: 'clear' })
    id = randomUUID()
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    return box()
  }
  await post('UserPromptSubmit', { prompt: text })
  record('user', text)
  // Its reply streams as Claude Code's does, then the file has it: the chat keeps what streamed after the turn ends.
  const mid = 'msg_' + randomUUID()
  if (stream) {
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Got it: ' + text } } })
  }
  record('assistant', [{ type: 'text', text: 'Got it: ' + text }], mid)
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await post('Stop')
  box()
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: ['clear'] })
if (!stream) { process.stdin.setRawMode?.(true); process.stdout.write('\\x1b[?2004h'); box() }
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (;;) {
    const i = rest.search(stream ? /\\n/ : /\\r(?!\\n)/)
    if (i < 0) return
    const line = rest.slice(0, i)
    rest = rest.slice(i + 1)
    if (!stream) {
      const text = line.replace(/\\x1b\\[[0-9;?]*[~a-zA-Z]/g, '').trim()
      if (text) void take(text)
      continue
    }
    const m = JSON.parse(line)
    hear(m.type, m.request?.subtype ?? JSON.stringify(m.message?.content))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [] } } })
    else if (m.type === 'user') void take(typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\\n'))
  }
})
setInterval(() => {}, 1000)
`

for (const chatOnly of [true, false]) {
  const name = chatOnly ? 'chat with no terminal' : 'terminal shown as a chat'
  const userData = tempFolder('undo-clear-')
  const config = join(userData, 'claude-config')
  const work = join(userData, 'work')
  mkdirSync(work)
  mkdirSync(join(config, 'projects', 'e2e'), { recursive: true })
  writeFileSync(join(config, 'projects', 'e2e', `${OLD}.jsonl`), [
    { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Plan the release' } },
    { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'Three steps to the release' }] } },
  ].map((l) => JSON.stringify(l) + '\n').join(''))
  const log = join(userData, 'starts.log')
  const heard = join(userData, 'heard.log')
  const script = join(userData, 'stand-in.mjs')
  writeFileSync(script, standIn(log, heard))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
    workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
    sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Release', createdAt: 1, view: 'chat', ...(chatOnly ? { chatOnly: true } : {}), vendorSessionId: OLD }],
    settings: { trustedFolders: [work], commands: { claude: `node '${script}'` } },
  }))
  const starts = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  const resumes = (args) => args?.[args.indexOf('--resume') + 1] === OLD
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0]
  const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: {
    ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
  } })
  let app = await launch()
  try {
    let page = await appPage(app)
    const chat = () => page.locator('.pane .chat')
    const undo = () => chat().getByRole('button', { name: 'Undo', exact: true })
    const line = () => chat().getByText('Context cleared')
    const reply = (text) => chat().getByText(text, { exact: true })
    const send = async (text) => {
      const box = chat().locator('.composer textarea')
      await box.fill(text)
      // A key, as someone typing it presses: the same words a moment after they were sent, with no key
      // pressed since, are taken for the input method putting them back, and are not sent again.
      await box.press('End')
      await box.press('Enter')
    }
    const ready = (count) => until(() => starts().length === count).then(async (ok) => { await page.waitForTimeout(1500); return ok })
    await reply('Three steps to the release').waitFor({ timeout: 30_000 })
    check(`${name}: it starts in its conversation`, await ready(1) && resumes(starts()[0]), JSON.stringify(starts()))

    await send('/clear')
    check(`${name}: /clear offers to undo it`, await until(async () => (await undo().count()) === 1 && (await reply('Three steps to the release').count()) === 0), await chat().innerText())
    await captureWindow(app, join(shots, `chat-undo-clear-${chatOnly ? 'chat' : 'terminal'}.png`))
    await undo().click()
    check(`${name}: undone, the conversation is shown again`, await until(async () => (await reply('Three steps to the release').count()) === 1 && (await line().count()) === 0), await chat().innerText())
    check(`${name}: and its agent is started again in it`, await ready(2) && resumes(starts()[1]), JSON.stringify(starts()))

    await send('/clear')
    check(`${name}: cleared again, it offers to undo that too`, await until(async () => (await undo().count()) === 1),
      JSON.stringify({ box: await chat().locator('.composer textarea').inputValue(), chat: await chat().innerText(), starts: starts().length, statuses: await page.evaluate(() => window.oyakata.agentStatuses()), heard: readFileSync(heard, 'utf8').split('\n') }))
    check(`${name}: that it was cleared is saved`, await until(() => saved().clearedAt > 0 && saved().vendorSessionId === OLD), JSON.stringify(saved()))
    await closeApp(app)
    const before = starts().length
    app = await launch()
    page = await appPage(app)
    check(`${name}: after a restart it is still cleared, with the way back`, await until(async () => (await undo().count()) === 1 && (await reply('Three steps to the release').count()) === 0, 30_000), await page.locator('.pane').innerText())
    // Its agent kept running in the background, or is started again: never in the old conversation.
    await page.waitForTimeout(3000)
    check(`${name}: and its agent is not put back in the old conversation`, starts().slice(before).every((a) => !a.includes('--resume')), JSON.stringify(starts()))
    const beforeUndo = starts().length
    await undo().click()
    check(`${name}: undone after the restart too`, await until(async () => (await reply('Three steps to the release').count()) === 1) && await ready(beforeUndo + 1) && resumes(starts().at(-1)), JSON.stringify(starts()))

    // What the agent had just written is not left under the line saying the context was cleared.
    await send('Streamed words')
    await reply('Got it: Streamed words').waitFor({ timeout: 20_000 })
    await send('/clear')
    await undo().waitFor({ timeout: 20_000 })
    check(`${name}: the reply streamed before /clear is not shown after it`, await until(async () => (await reply('Got it: Streamed words').count()) === 0 && (await chat().locator('.chat-streaming').count()) === 0), await chat().innerText())
    // Longer than the streamed text is kept after a turn: it stays gone.
    await page.waitForTimeout(6000)
    check(`${name}: and stays gone`, (await reply('Got it: Streamed words').count()) === 0 && (await chat().locator('.chat-streaming').count()) === 0, await chat().innerText())
    await send('A fresh start')
    check(`${name}: the next message begins a new conversation`, await until(async () => (await reply('Got it: A fresh start').count()) === 1), await chat().innerText())
    check(`${name}: with nothing left to undo`, (await undo().count()) === 0 && await until(() => !saved().clearedAt && saved().vendorSessionId !== OLD), JSON.stringify(saved()))
  } finally {
    await closeApp(app)
  }
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
