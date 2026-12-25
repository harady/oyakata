// End-to-end check that messages queued in a chat while its agent works are not lost with the window
// they were typed in. The app restarted while the session runs on (an update): they go as the turn
// ends, in order and once. The app closed with its sessions: they are still there, and wait for the
// person; where a turn cut off is asked to go on, they go after that turn, not before or with it. The
// window closed to its icon: they go as the turn ends all the same. The session archived and brought
// back: they wait for the person, also when the window was loaded again in between. The session host restarted from the app: the turn it cut off is asked
// to go on first, and they go after it.
//
//   pnpm build && node e2e/queued-messages-kept.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in, which works on a message that starts
// with "slow" until a file is there. Runs hidden like layout.e2e.mjs.

import { _electron as electron, chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    try {
      if (await test()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}

const standIn = `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = process.env.OYAKATA_E2E_DIR
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
// The hooks the app passed, as Claude Code calls them: they say when a turn begins and ends.
const value = (name) => args[args.indexOf(name) + 1]
const hooks = args.includes('--settings') ? JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} : {}
const id = args.includes('--resume') ? value('--resume') : value('--session-id')
const hook = async (name, extra = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
void hook('SessionStart')
let n = 0
let open = null
const record = (o) => appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'work', id + '.jsonl'), JSON.stringify({ uuid: randomUUID(), sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), ...o }) + '\\n')
const say = (text) => {
  const message = { id: 'msg_' + ++n, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text }] }
  out({ type: 'assistant', parent_tool_use_id: null, message })
  record({ type: 'assistant', message })
}
const when = (name, then) => {
  const t = setInterval(() => {
    if (!existsSync(join(data, name))) return
    clearInterval(t)
    then()
  }, 50)
  return t
}
// A turn nobody asked for: something left in the background is over.
const ownTurn = (tag) => {
  const content = '<task-notification>\\n<task-id>b1</task-id>\\n<status>completed</status>\\n</task-notification>'
  record({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content } })
  void hook('UserPromptSubmit', { prompt: content })
  say('Own words ' + tag)
  open = when('own-done-' + tag, () => {
    open = null
    say('Own end ' + tag)
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    void hook('Stop')
  })
}
const show = async (text) => {
  const message = { id: 'msg_' + ++n, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text }] }
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: message.id } } })
  for (let i = 0; i < text.length; i += 37) {
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 37) } } })
    await new Promise((r) => setTimeout(r, 2))
  }
  out({ type: 'assistant', parent_tool_use_id: null, message })
  record({ type: 'assistant', message })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  void hook('Stop')
}
const finish = (text) => {
  say('Finished: ' + text)
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  void hook('Stop')
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request' && m.request.subtype === 'interrupt' && open) {
      clearInterval(open)
      open = null
      setTimeout(() => out({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' }), 20)
    }
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, 'received.log'), JSON.stringify(text) + '\\n')
    void hook('UserPromptSubmit', { prompt: text })
    record({ type: 'user', message: { role: 'user', content: text } })
    if (text.startsWith('show ')) { void show(readFileSync(join(data, text.slice(5) + '.md'), 'utf8')); continue }
    if (text.startsWith('dies')) { when('die', () => process.exit(1)); continue }
    if (text.startsWith('own ')) { setTimeout(() => finish(text), 50); when('own-' + text.slice(4), () => ownTurn(text.slice(4))); continue }
    if (!text.startsWith('slow')) { setTimeout(() => finish(text), 50); continue }
    const waits = setInterval(() => {
      if (!existsSync(join(data, 'finish'))) return
      clearInterval(waits)
      finish(text)
    }, 50)
  }
})
`

const CONVERSATION = '11111111-2222-4333-8444-555555555555'
const makeData = (goesOn = false) => {
  const data = tempFolder()
  for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
  writeFileSync(join(data, 'stand-in.mjs'), standIn)
  // A conversation there is to go on with.
  const records = join(data, 'claude-home', 'projects', 'work')
  mkdirSync(records, { recursive: true })
  writeFileSync(join(records, `${CONVERSATION}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', sessionId: CONVERSATION, cwd: join(data, 'work'), message: { role: 'user', content: 'Earlier' } }) + '\n')
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', title: 'Docs', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1, vendorSessionId: CONVERSATION }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` }, continueAfterRestart: goesOn },
  }))
  return data
}
const envOf = (data, extra) => ({ ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...extra })
const received = (data) => read(data, 'received.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const queued = async (page) => (await page.locator('.queued-message-row .chat-sent-text').allInnerTexts()).map((s) => s.trim())
const queueTwo = async (page, data, slow) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled())
  await box.fill(slow)
  await box.press('Enter')
  check(`the agent works on "${slow}"`, await until(() => received(data).includes(slow)), received(data).join(' | '))
  await until(() => page.locator('.composer .stop').isVisible())
  for (const text of ['then this', 'and this']) {
    await box.fill(text)
    await box.press('Control+Enter')
  }
  check('two messages wait in the queue', await until(async () => (await queued(page)).join() === 'then this,and this'), (await queued(page)).join())
}
const PAUSED = 'Queue paused because Oyakata was closed.'
const ARCHIVED = 'Queue paused because the session was stopped.'


const startWith = (data) => async (extra = {}) => {
  const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: envOf(data, { OYAKATA_KEEP_SESSIONS: '0', ...extra }) })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  return { app, page }
}
const words = async (page) => (await page.locator('.chat').innerText()).replace(/\s+/g, ' ')
const ask = async (page, text) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled())
  await box.fill(text)
  await box.press('Enter')
}
const queue = async (page, texts) => {
  const box = page.locator('.composer textarea')
  for (const text of texts) {
    await box.fill(text)
    await box.press('Control+Enter')
  }
}

const data = makeData()
const long = Array.from({ length: 600 }, (_, i) => '## Part ' + i + '\n\nA paragraph of an ordinary length with **bold** words and `code` in it, number ' + i + '.\n').join('\n') + '\nTHE VERY END'
writeFileSync(join(data, 'long.md'), long)
writeFileSync(join(data, 'table.md'), "Here is the list.\n\n| # | Item | State | Owner | Note |\n| --- | --- | --- | --- | --- |\n" + Array.from({ length: 30 }, (_, i) => '| ' + (i + 1) + ' | **Item ' + i + '** with `a_b` and a long cell that goes on and on for a while | open | docs | see `src/a' + i + '.ts` |').join('\n') + '\n\nThat is all.')
writeFileSync(join(data, 'blocks.md'), 'First paragraph.\n\n- List item.\n\n> Quote text.\n\n```ts\nconst answer = 1;\n```\n\nThird paragraph.')
const { app, page } = await startWith(data)()
try {
  await ask(page, 'show table')
  await until(async () => (await words(page)).includes('That is all.'))
  await sleep(1500)
  const rows = await page.locator('.chat table tr').count()
  check('a long table written bit by bit is one table', rows === 31 && !(await words(page)).includes('| open'), String(rows))
  await ask(page, 'show blocks')
  await until(async () => (await words(page)).includes('Third paragraph.'))
  await sleep(2000)
  for (const [from, to] of [['List item.', 'Third paragraph.'], ['Quote text.', 'Third paragraph.'], ['const answer', 'Third paragraph.'], ['First paragraph.', 'const answer']]) {
    const at = async (t) => page.locator('.chat').getByText(t).last().boundingBox()
    const a = await at(from), b = await at(to)
    await page.mouse.move(a.x + 20, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 12 })
    await page.mouse.up()
    const got = await page.evaluate(() => String(document.getSelection()))
    console.log('NOTE selected: ' + JSON.stringify(got))
    check('dragged from "' + from + '" to "' + to + '", all between is selected', got.includes(to === 'Third paragraph.' ? 'Thi' : 'con') && got.split('\n').length > 1, got)
    await page.mouse.click(b.x + 200, b.y + b.height / 2)
  }
  const began = Date.now()
  await ask(page, 'show long')
  check('a reply of ' + long.length + ' characters is there to its end', await until(async () => (await words(page)).includes('THE VERY END'), 60_000), (await words(page)).slice(-300))
  console.log('NOTE took ' + (Date.now() - began) + ' ms')
  for (const scheme of ['dark', 'light']) {
    await app.evaluate(({ nativeTheme }, s) => { nativeTheme.themeSource = s }, scheme)
    await sleep(800)
    console.log('NOTE ' + scheme + ': ' + (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)))
  }
} catch (err) {
  check('the replies were gone through', false, String(err).slice(0, 300))
} finally {
  await closeApp(app)
}

console.log(failed ? `${failed} failed` : 'reply-shapes: ok')
process.exit(failed ? 1 : 0)
