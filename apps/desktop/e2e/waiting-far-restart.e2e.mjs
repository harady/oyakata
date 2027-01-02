// End-to-end check of a message that waits for a working Claude Code on another machine as the app is closed
// and opened again (an update): the agent there has it, so it is never said to have been lost, nor offered to
// be put back in the box and sent twice. It waits to be read, and goes once it is. Hidden like
// layout.e2e.mjs; no real agent is started.
//
//   pnpm build && node e2e/waiting-far-restart.e2e.mjs
//
// On Windows it needs WSL, as wsl-chat.e2e.mjs does (OYAKATA_E2E_WSL), and passes without it. On Linux and
// macOS the other machine is this one, reached over SSH (see unixThere.mjs).

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const there = unixThere()
if (!there) process.exit(0)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const folder = there.run('mktemp', '-d', `${there.home}/oyakata-waiting-XXXXXX`)

there.write(`${there.home}/.local/bin/claude`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/waiting-claude.mjs" "$@"
done
exit 1
`)
// As Claude Code does, it takes what it is sent at once, and records it as it comes to read it: after the
// turn under way. "hold" is worked on until the file "go" is there. Its hooks tell its status.
there.write(`${there.home}/.local/bin/waiting-claude.mjs`, `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-waiting')
mkdirSync(dir, { recursive: true })
let n = 0
let last = null
const record = (o) => {
  const uuid = randomUUID().slice(0, 8) + '-0000-4000-8000-' + String(++n).padStart(12, '0')
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
const hook = async (name, extra = {}) => {
  const h = hooks[name]?.[0]?.hooks?.[0]
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(h?.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, name) => ((h.allowedEnvVars ?? []).includes(name) ? process.env[name] ?? '' : all))
  if (h?.url) await fetch(h.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const queue = []
let running = false
const run = async () => {
  if (running) return
  running = true
  while (queue.length) {
    const text = queue.shift()
    await hook('UserPromptSubmit', { prompt: text })
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })
    while (text === 'hold' && !existsSync('go')) await new Promise((r) => setTimeout(r, 100))
    const message = { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Answer to ' + text }], usage: { input_tokens: 2, output_tokens: 3 } }
    record({ type: 'assistant', message })
    out({ type: 'assistant', parent_tool_use_id: null, message })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
  }
  running = false
}
let rest = ''
process.stdin.on('end', () => process.exit(0))
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const c = m.message.content
    const text = (typeof c === 'string' ? c : c.filter((x) => x.type === 'text').map((x) => x.text).join('')).replace(/<oyakata-note>[^]*<\\/oyakata-note>/, '').trim()
    appendFileSync('received.log', text + '\\n')
    queue.push(text)
    void run()
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_far', vendor: 'claude', cwd: there.place(folder), title: 'Claude there', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_far' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [there.place(folder)] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve(fn()).catch(() => false)) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Driven over its debugging port: the driver that starts an app ends what the app started with it.
let port = 9900 + Math.floor(Math.random() * 400)
const pids = []
let now = null
const open = async () => {
  const at = ++port
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${at}`], {
    env: { ...env, ...there.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' }, stdio: 'ignore',
  })
  pids.push(proc.pid)
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${at}`).catch(() => null)), 60_000)
  let page = null
  await until(() => Promise.resolve(!!(page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')))), 30_000)
  now = { proc, browser, page }
  await page.waitForSelector('.composer textarea')
  return page
}
const quit = async () => {
  const { proc, browser, page } = now
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => Promise.resolve(proc.exitCode !== null || proc.signalCode !== null))
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const received = (text) => {
  try {
    return there.run('cat', `${folder}/received.log`).split('\n').filter((l) => l === text).length
  } catch {
    return 0
  }
}
const send = async (page, text) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 240_000)
  await box.fill(text)
  await box.press('Enter')
}
const cards = async (page) => (await page.locator('.chat-sent-card').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim())
const putBack = (page) => page.locator('.chat-sent-card').getByRole('button', { name: 'Put back in the box' }).count()
const chat = (page) => page.locator('.chat-list').innerText()

try {
  let page = await open()
  await send(page, 'first')
  check('the chat there answers', await until(async () => (await chat(page)).includes('Answer to first'), 240_000))
  await send(page, 'hold')
  await until(() => Promise.resolve(received('hold') === 1))
  await send(page, 'waiting')
  check('a message sent meanwhile waits to be read', await until(async () => received('waiting') === 1 && (await cards(page)).join() === 'Waiting to be read waiting'), JSON.stringify(await cards(page)))
  await quit()

  page = await open()
  const seen = new Set()
  // Longer than a message is given to arrive (SENT_SETTLE_MS in chat.tsx), once it is connected.
  let waits = 0
  for (const end = Date.now() + 90_000; Date.now() < end && !(waits && Date.now() - waits > 10_000); await sleep(100)) {
    const now = (await cards(page)).join()
    if (now === 'Waiting to be read waiting') waits ||= Date.now()
    if (now) seen.add(now)
    if (await putBack(page)) seen.add('offered to be put back')
  }
  check('opened again, the app connects, and it waits to be read', !!waits, JSON.stringify([...seen]))
  check('it is never said to be lost, nor offered to be sent again', ![...seen].some((x) => x.includes('Not delivered?') || x.includes('back')), JSON.stringify([...seen]))
  there.write(`${folder}/go`, '')
  check('read, it is in the conversation, with nothing left to put back', await until(async () => (await chat(page)).includes('Answer to waiting') && !(await cards(page)).length && !(await putBack(page))), JSON.stringify(await cards(page)))
  check('it arrived once', received('waiting') === 1)
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
  if (failed) await now?.page?.screenshot({ path: join(appDir, '../../.scratch/e2e/waiting-far-restart.png'), timeout: 10_000 }).catch(() => {})
  if (now) await now.page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(2000)
  const host = existsSync(join(data, 'session-host.json')) ? JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid : 0
  // What runs on the other machine goes on without the app, as it should: ended here. In WSL the numbers are not this computer's.
  const ran = there.run('ps', '-axo', 'pid=,command=').split('\n').filter((l) => l.includes(`${there.home}/`) && /waiting-claude|\.oyakata/.test(l)).map((l) => l.trim().split(/\s+/)[0])
  if (ran.length) try { there.run('kill', ...ran) } catch { /* One ended with another. */ }
  for (const p of [...pids, host]) if (p && alive(p)) process.kill(p)
}
process.exit(failed ? 1 : 0)
