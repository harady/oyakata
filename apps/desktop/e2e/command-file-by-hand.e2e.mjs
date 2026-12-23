// End-to-end check of a claude.cmd the user wrote: one that names an old script in a remark, runs
// something first and sets a variable. A chat and a terminal both start what it starts, with that
// variable; and nothing of it is left once the app is closed. Hidden like layout.e2e.mjs. Windows only.
//
//   pnpm build && node e2e/command-file-by-hand.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { alive, closeApp, tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('skipped: command files are of Windows')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder()
const work = join(userData, 'work')
const tools = join(userData, 'my tools')
for (const folder of [work, tools]) mkdirSync(folder)
const started = join(userData, 'started.log')
writeFileSync(join(tools, 'old.js'), 'console.log("THE OLD ONE")\n')
writeFileSync(join(tools, 'before.js'), '')
writeFileSync(join(tools, 'agent.mjs'), `import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
appendFileSync(${JSON.stringify(started)}, JSON.stringify({ pid: process.pid, chat: args.includes('stream-json') }) + '\\n')
const by = 'started ' + process.env.STARTED_BY + ' in ' + process.cwd()
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
// The conversation is kept in a file, as Claude Code keeps it: the chat is read from there.
const projects = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
let n = 0
let last = null
const record = (o) => {
  const uuid = '00000000-0000-4000-8000-' + String(++n).padStart(12, '0')
  mkdirSync(projects, { recursive: true })
  appendFileSync(join(projects, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
if (!args.includes('stream-json')) console.log(by)
else out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  if (!args.includes('stream-json')) return
  rest += d
  for (let i = rest.indexOf('\\n'); i >= 0; i = rest.indexOf('\\n')) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    record({ type: 'user', message: { role: 'user', content: m.message.content } })
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: by } } })
    record({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: by }] } })
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: by }], usage: { input_tokens: 1, output_tokens: 1 } } })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  }
})
setInterval(() => {}, 1000)
`)
writeFileSync(join(tools, 'claude.cmd'), `@echo off\r\nset STARTED_BY=hand\r\n"${process.execPath}" "%~dp0\\before.js"\r\n"${process.execPath}" "%~dp0\\agent.mjs" %*\r\nrem was "%~dp0\\old.js" %*\r\n`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_chat', vendor: 'claude', cwd: work, title: 'A chat', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 's_term', vendor: 'claude', cwd: work, title: 'A terminal', createdAt: 2, view: 'terminal' },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_chat' }, { kind: 'pane', id: 'p_2', sessionId: 's_term' }] } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 40_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const starts = () => (existsSync(started) ? readFileSync(started, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

// Found on PATH, as `claude` is.
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, [pathKey]: `${tools};${process.env[pathKey]}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 30_000 })
  const chat = page.locator('.pane .chat').first()
  const by = `started hand in ${work}`.toLowerCase()
  const box = page.locator('.composer textarea').first()
  check('the chat starts', await until(() => starts().some((s) => s.chat)), (await page.locator('.pane').first().innerText().catch(() => '')).slice(0, 600))
  await until(() => box.isEnabled())
  await box.fill('hello')
  await box.press('Enter')
  check('it is what the file starts, with what it sets, in the folder', await until(async () => (await chat.innerText()).toLowerCase().includes(by)), (await chat.innerText().catch(() => '')).slice(-600))
  // The chat's pane has an empty one of its own, so the terminal's is looked in by its place.
  const terminal = () => page.evaluate(() => [...document.querySelectorAll('.pane')].at(-1)?.querySelector('.xterm-rows')?.textContent.replace(/\u00a0/g, ' ') ?? '')
  // A path may be cut at the end of a line, with nothing in between.
  check('and so it is in a terminal', await until(async () => (await terminal()).toLowerCase().includes('started hand in ')) && starts().some((s) => !s.chat), JSON.stringify([(await terminal()).slice(0, 600), (await page.locator('.pane').last().innerText().catch(() => '')).slice(0, 600), starts()]))
  if (failed) await captureWindow(app, join(shots, 'command-file-by-hand.png'))
  check('neither started the one in the remark', !(await terminal()).includes('THE OLD ONE') && starts().length === 2, JSON.stringify(starts()))
} finally {
  check('the app closes by itself', await closeApp(app))
}
check('nothing of them is left', await until(() => starts().every((s) => !alive(s.pid)), 10_000), JSON.stringify(starts()))

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
