// End-to-end check of Codex chats that ran on through a restart (an update), started as another version
// of the app starts Codex: each is started again before its next message, once and in the same
// conversation, with its model, its permission and what is being written in its box; one with a command
// left running is not. On another machine likewise. Hidden like layout.e2e.mjs; no real agent is
// started: the Codex command is a stand-in. The other machine is as in unixThere.mjs: on Windows it
// needs WSL, and is left out without it.
//
//   pnpm build && node e2e/codex-started-before.e2e.mjs

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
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

const threads = { s_codex: '0a0b0c0d-1111-7222-8333-944455566701', s_mail: '0a0b0c0d-1111-7222-8333-944455566702', s_run: '0a0b0c0d-1111-7222-8333-944455566703' }
const data = tempFolder()
for (const dir of ['work', 'codex-home']) mkdirSync(join(data, dir))
// It says what it was started with, as Codex does; nothing of it while the file "before" is there as it starts.
const standIn = `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
// On another machine, the folder it runs in.
const data = process.env.OYAKATA_E2E_DIR ?? process.cwd()
const who = process.env.OYAKATA_SESSION_ID ?? 'none'
const flags = {}
args.forEach((arg, i) => {
  if (args[i - 1] !== '-c' || existsSync(join(data, 'before'))) return
  const [name, value] = arg.split('=')
  const [table, key] = name.split('.')
  flags[table] = { ...flags[table], [key]: JSON.parse(value) }
})
const layers = [...(Object.keys(flags).length ? [{ name: { type: 'sessionFlags' }, version: '1', config: flags }] : []), { name: { type: 'user', file: 'config.toml' }, version: '1', config: {} }]
appendFileSync(join(data, 'starts.log'), JSON.stringify({ who, pid: process.pid }) + '\\n')
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(data, who + '.url'), process.env.OYAKATA_CLI_URL)
const dir = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const threadId = (${JSON.stringify(threads)})[who] ?? 'none'
const file = join(dir, 'rollout-2026-12-24T09-00-00-' + threadId + '.jsonl')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const record = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
let n = 0
let model = 'plain-model'
process.stdin.on('end', () => process.exit(0))
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    appendFileSync(join(data, 'sent.log'), JSON.stringify({ who, pid: process.pid, ...m }) + '\\n')
    const thread = { id: threadId, cwd: process.cwd(), status: { type: 'idle' } }
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      if (m.method === 'thread/start') record('session_meta', { id: threadId, cwd: m.params.cwd })
      model = m.params.model ?? model
      out({ id: m.id, result: { thread: { ...thread, cwd: m.params.cwd }, model, sandbox: { type: m.params.sandbox === 'read-only' ? 'readOnly' : 'workspaceWrite' }, approvalPolicy: m.params.approvalPolicy ?? 'on-request' } })
    } else if (m.method === 'config/read') out({ id: m.id, result: { config: {}, origins: {}, layers } })
    else if (m.method === 'thread/read') out({ id: m.id, result: { thread } })
    else if (m.method === 'thread/loaded/list') out({ id: m.id, result: { data: [threadId], nextCursor: null } })
    else if (m.method === 'thread/goal/get') out({ id: m.id, result: { goal: null } })
    else if (m.method === 'thread/backgroundTerminals/list') out({ id: m.id, result: { data: who === 's_run' ? [{ itemId: 'item-1', processId: '7', command: 'npm run dev' }] : [], nextCursor: null } })
    else if (m.method === 'turn/start') {
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      const id = 'turn-' + randomUUID() + '-' + ++n
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
      record('event_msg', { type: 'task_started', turn_id: id })
      record('turn_context', { turn_id: id, cwd: process.cwd(), model, approval_policy: 'on-request', approvals_reviewer: 'user', sandbox_policy: { type: 'read-only' } })
      record('response_item', { type: 'message', role: 'user', id: 'u-' + id, content: [{ type: 'input_text', text }] })
      setTimeout(() => {
        record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text: 'Answer to ' + text }] })
        record('event_msg', { type: 'task_complete', turn_id: id })
        out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
      }, 50)
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`
writeFileSync(join(data, 'codex-stand-in.mjs'), standIn)
const command = process.platform === 'win32' ? `node "${join(data, 'codex-stand-in.mjs')}"` : `node '${join(data, 'codex-stand-in.mjs')}'`
const session = (id, title, launch) => ({ id, vendor: 'codex', title, view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1, ...(launch ? { launch } : {}) })
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_codex', 'Api', { model: 'chosen-model', permission: 'read-only' }), session('s_mail', 'Docs'), session('s_run', 'Frontend')],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.34, 0.33, 0.33], children: [pane('p_codex', 's_codex'), pane('p_mail', 's_mail'), pane('p_run', 's_run')] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: command }, trustedFolders: [join(data, 'work')] },
}))
const lines = (name) => read(data, name).split('\n').filter(Boolean).map((l) => JSON.parse(l))
const starts = (id) => lines('starts.log').filter((s) => s.who === id)
const sent = (id, method) => lines('sent.log').filter((m) => m.who === id && m.method === method)
const turns = (id, text) => sent(id, 'turn/start').filter((m) => m.params.input.some((x) => x.text?.includes(text)))
const paneOf = (page, id) => page.locator(`.pane[data-pane-id="p_${id}"]`)
const boxOf = (page, id) => paneOf(page, id).locator('.composer textarea')
const say = async (page, id, text) => {
  await until(() => boxOf(page, id).isEnabled())
  await boxOf(page, id).fill(text)
  await boxOf(page, id).press('Enter')
}
const chatText = (page, id) => paneOf(page, id).locator('.chat-list').innerText()
const answered = (page, id, text) => until(async () => (await chatText(page, id)).includes('Answer to ' + text), 40_000)
const picture = async (page, name) => {
  mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
  await page.screenshot({ path: join(appDir, '../../.scratch/e2e/' + name), timeout: 10_000 }).catch((err) => console.log('no picture: ' + err))
}
const pids = []
let host = 0
let now = null
const open = async (folder = data, extra = {}) => {
  now = await launch(folder, { OYAKATA_KEEP_SESSIONS: '1', ...extra })
  pids.push(now.proc.pid)
  await now.page.waitForSelector('.composer textarea')
  return now.page
}
/** Every chat is taken up, its Codex asked for what it was started with. */
const takenUp = (before) => until(() => Object.keys(threads).every((id) => sent(id, 'config/read').length > before[id]))
const asked = () => Object.fromEntries(Object.keys(threads).map((id) => [id, sent(id, 'config/read').length]))
try {
  writeFileSync(join(data, 'before'), '')
  let page = await open()
  for (const id of ['codex', 'mail', 'run']) {
    await say(page, id, 'first')
    check(`the chat ${id} answers`, await answered(page, id, 'first'))
  }
  host = JSON.parse(read(data, 'session-host.json')).pid
  let before = asked()
  await quit(now)

  rmSync(join(data, 'before'))
  page = await open()
  check('the app that opens next takes the chats up', await takenUp(before))
  await sleep(1500)
  check('and starts none of them again for that', Object.keys(threads).every((id) => starts(id).length === 1), JSON.stringify(lines('starts.log')))

  // What the pane shows while the chat is started again, seen each time it changes.
  await page.evaluate(() => {
    const pane = document.querySelector('.pane[data-pane-id="p_codex"]')
    globalThis.seen = new Set()
    new MutationObserver(() => {
      for (const el of pane.querySelectorAll('.composer-note, .chat-empty, .pane-notice')) globalThis.seen.add(el.textContent)
    }).observe(pane, { childList: true, subtree: true, characterData: true })
  })
  await say(page, 'codex', 'second')
  check('a message is answered in the same conversation', await answered(page, 'codex', 'second') && (await chatText(page, 'codex')).includes('Answer to first'))
  const [old, fresh] = starts('s_codex')
  check('by a Codex started again for it', starts('s_codex').length === 2 && turns('s_codex', 'second').length === 1 && turns('s_codex', 'second')[0].pid === fresh.pid, JSON.stringify(starts('s_codex')))
  const resumed = sent('s_codex', 'thread/resume')
  check('with its model and its permission', resumed.length === 1 && resumed[0].params.threadId === threads.s_codex && resumed[0].params.model === 'chosen-model' && resumed[0].params.sandbox === 'read-only', JSON.stringify(resumed))
  check('the one before has ended', await until(() => !alive(old.pid)))
  check('and nothing was said of it', (await page.evaluate(() => [...globalThis.seen])).length === 0, JSON.stringify(await page.evaluate(() => [...globalThis.seen])))
  await say(page, 'codex', 'third')
  check('the next message starts nothing again', await answered(page, 'codex', 'third') && starts('s_codex').length === 2)

  await say(page, 'run', 'second')
  check('a chat with a command left running takes its message as it runs', await answered(page, 'run', 'second') && starts('s_run').length === 1)

  await boxOf(page, 'mail').fill('half written')
  const reply = await fetch(read(data, 's_codex.url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_codex', cwd: join(data, 'work'), args: ['session', 'send', '--to', 's_mail', '--message', 'from the other chat'] }) }).then((r) => r.text())
  check('a message from another session goes in once the chat is started again', await until(() => turns('s_mail', 'from the other chat').length === 1, 60_000) && starts('s_mail').length === 2 && turns('s_mail', 'from the other chat')[0].pid === starts('s_mail')[1].pid, reply + JSON.stringify(starts('s_mail')))
  check('in the permission it ran in, though none was chosen for it', sent('s_mail', 'thread/resume')[0]?.params.sandbox === 'read-only' && sent('s_mail', 'thread/start')[0]?.params.sandbox === undefined, JSON.stringify(sent('s_mail', 'thread/resume').map((m) => m.params)))
  await sleep(1500)
  check('once, and what is being written stays in the box', turns('s_mail', 'from the other chat').length === 1 && (await boxOf(page, 'mail').inputValue()) === 'half written')
  await picture(page, 'codex-started-before.png')
  before = asked()
  await quit(now)

  page = await open()
  await takenUp(before)
  await sleep(500)
  await say(page, 'codex', 'fourth')
  check('taken up again, a chat started as this version does is not started again', await answered(page, 'codex', 'fourth') && starts('s_codex').length === 2, JSON.stringify(starts('s_codex')))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  if (now) await now.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(1500)
  for (const pid of [...pids, host]) if (pid && alive(pid)) process.kill(pid)
}

const there = unixThere()
if (there) {
  const far = tempFolder()
  const folder = there.run('mktemp', '-d', `${there.home}/oyakata-before-XXXXXX`)
  there.write(`${there.home}/.local/bin/codex`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/before-codex.mjs" "$@"
done
exit 1
`)
  there.write(`${there.home}/.local/bin/before-codex.mjs`, standIn)
  there.write(`${folder}/before`, '')
  writeFileSync(join(far, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ ...session('s_codex', 'Api', { model: 'chosen-model', permission: 'read-only' }), cwd: there.place(folder) }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: pane('p_codex', 's_codex') }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: 'codex' }, trustedFolders: [there.place(folder)] },
  }))
  const farLines = (name) => {
    try {
      return there.run('cat', `${folder}/${name}`).split('\n').filter(Boolean).map((l) => JSON.parse(l))
    } catch {
      return []
    }
  }
  const farStarts = () => farLines('starts.log')
  const farSent = (method, text) => farLines('sent.log').filter((m) => m.method === method && (!text || m.params.input.some((x) => x.text === text)))
  const running = (pid) => there.run('ps', '-axo', 'pid=').split('\n').some((l) => l.trim() === String(pid))
  const extra = { ...there.env, OYAKATA_E2E_DIR: undefined, CODEX_HOME: undefined }
  try {
    let page = await open(far, extra)
    await say(page, 'codex', 'first')
    check('on another machine: the chat answers', await until(() => farSent('turn/start', 'first').length === 1, 180_000), JSON.stringify(farStarts()))
    await sleep(1500)
    const read1 = farSent('config/read').length
    await quit(now)
    there.run('rm', `${folder}/before`)
    page = await open(far, extra)
    check('on another machine: the app that opens next takes the chat up as it runs', await until(() => farSent('config/read').length > read1, 120_000) && farStarts().length === 1, JSON.stringify(farStarts()))
    await sleep(1500)
    await say(page, 'codex', 'second')
    check('on another machine: a message is taken by a Codex started again for it', await until(() => farSent('turn/start', 'second').length === 1, 60_000) && farStarts().length === 2 && farSent('turn/start', 'second')[0].pid === farStarts()[1].pid, JSON.stringify(farStarts()))
    const again = farSent('thread/resume')
    check('on another machine: in the same conversation, with its model and its permission', again.length === 1 && again[0].params.threadId === threads.s_codex && again[0].params.model === 'chosen-model' && again[0].params.sandbox === 'read-only', JSON.stringify(again.map((m) => m.params)))
    check('on another machine: the one before has ended', await until(() => !running(farStarts()[0].pid)))
    await sleep(1500)
    await say(page, 'codex', 'third')
    check('on another machine: the next message starts nothing again', await until(() => farSent('turn/start', 'third').length === 1, 60_000) && farStarts().length === 2)
  } catch (err) {
    check('on another machine: the check ran to its end', false, String(err))
  } finally {
    if (failed) await picture(now.page, 'codex-started-before-there.png')
    await now.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    await sleep(2000)
    // What runs there goes on without the app, as it should: ended here. In WSL the numbers are not this computer's.
    const ran = there.run('ps', '-axo', 'pid=,command=').split('\n').filter((l) => l.includes(`${there.home}/`) && /before-codex|\.oyakata/.test(l)).map((l) => l.trim().split(/\s+/)[0])
    if (ran.length) try { there.run('kill', ...ran) } catch { /* One ended with another. */ }
    const farHost = read(far, 'session-host.json')
    for (const pid of [...pids, farHost ? JSON.parse(farHost).pid : 0]) if (pid && alive(pid)) process.kill(pid)
  }
}
process.exit(failed ? 1 : 0)
