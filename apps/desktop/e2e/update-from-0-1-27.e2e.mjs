// The update from 0.1.27, with that version's own app and session host, built from its tag: sessions
// of every agent, as chats and in terminals, and a plain terminal; some in the middle of a turn. The
// app leaves them running and quits, as an update does; this version opens the same data. Its host
// takes over once, every session goes on with its conversation, only those cut off are asked to go on,
// and opening the app again replaces nothing.
//
// A check for one release, not for main: it installs and builds 0.1.27 first.
import { chromium } from 'playwright-core'
import { execSync, spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, giveCue, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const oldRepo = process.env.OYAKATA_E2E_OLD || join(repo, '.scratch', 'from-0.1.27')
const oldApp = join(oldRepo, 'apps', 'desktop')
const t0 = Date.now()
const say = (text) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${text}`)
if (!existsSync(join(oldApp, 'out', 'main', 'index.js'))) {
  const run = (command, cwd) => {
    say(command)
    execSync(command, { cwd, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true, env: { ...process.env, CI: 'true' } })
  }
  run('git fetch --depth 1 origin tag v0.1.27', repo)
  run(`git worktree add --detach "${oldRepo}" v0.1.27`, repo)
  run('pnpm install --frozen-lockfile', oldRepo)
  run(`node -e "require('electron')"`, oldApp)
  run('pnpm --filter @oyakata/desktop build', oldRepo)
}
say('0.1.27 is built')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? `\n     ${String(detail).slice(0, 1500)}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await test()) return true
  return false
}
const data = tempFolder('update-')
const read = (...path) => {
  try {
    return readFileSync(join(data, ...path), 'utf8')
  } catch {
    return ''
  }
}
const lines = (name) => read(name).split('\n').filter(Boolean).map((l) => JSON.parse(l))
const count = (text, part) => text.split(part).length - 1

// --- One stand-in for every agent --------------------------------------------------------------
const standIn = join(data, 'stand-in.mjs')
writeFileSync(
  standIn,
  String.raw`import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const as = process.argv[2].slice('--as='.length)
const args = process.argv.slice(3)
const sid = process.env.OYAKATA_SESSION_ID
if (args.includes('--version')) {
  console.log(as === 'claude' ? '2.1.333 (Claude Code)' : as === 'codex' ? 'codex-cli 0.172.0' : '2.6.1')
  process.exit(0)
}
if (args[0] === 'auth' || args[0] === 'login') {
  console.log(as === 'claude' ? '{"loggedIn":true}' : 'Logged in using ChatGPT')
  process.exit(0)
}
if (!sid) process.exit(0)
const dir = process.env.OYAKATA_E2E_DIR
const at = (name) => join(dir, sid + '.' + name)
const note = (o) => appendFileSync(at('log'), JSON.stringify(o) + '\n')
note({ start: process.pid, args })
writeFileSync(at('url'), process.env.OYAKATA_CLI_URL ?? '')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const lastLine = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? ''
const got = (text) => note({ got: lastLine(text) })
const waits = (text) => text.includes('wait for it')
const eachLine = (take) => {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\n')) >= 0; ) {
      const line = rest.slice(0, i)
      rest = rest.slice(i + 1)
      if (line.trim()) take(JSON.parse(line))
    }
  })
}
const hooks = (() => {
  try {
    const given = value('--settings')
    return JSON.parse(given.startsWith('{') ? given : readFileSync(given, 'utf8')).hooks ?? {}
  } catch {
    return {}
  }
})()
const claudeId = value('--resume') ?? value('--session-id') ?? 'none'
const hook = (name, extra = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: claudeId, ...extra }) }).then((r) => r.text(), () => '') : Promise.resolve('')
}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')

if (as === 'claude' && args.includes('-p')) {
  const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
  mkdirSync(folder, { recursive: true })
  let last = null
  const record = (type, text) => {
    const uuid = randomUUID()
    appendFileSync(join(folder, claudeId + '.jsonl'), JSON.stringify({ sessionId: claudeId, timestamp: new Date().toISOString(), type, uuid, parentUuid: last, message: { role: type, ...(type === 'assistant' ? { id: 'msg_' + uuid } : {}), content: [{ type: 'text', text }] } }) + '\n')
    last = uuid
  }
  const say = (o) => out({ session_id: claudeId, ...o })
  note({ conversation: claudeId, again: args.includes('--resume') })
  say({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  eachLine(async (m) => {
    if (m.type === 'control_request') say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') return
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    got(text)
    record('user', text)
    await hook('UserPromptSubmit', { prompt: text })
    if (waits(text)) return
    const reply = 'Answer to: ' + lastLine(text)
    record('assistant', reply)
    say({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: reply }] } })
    say({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
  })
} else if (as === 'codex' && args.includes('app-server')) {
  const folder = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '23')
  mkdirSync(folder, { recursive: true })
  let threadId = randomUUID()
  let turn = null
  const file = () => join(folder, 'rollout-2026-12-23T09-00-00-' + threadId + '.jsonl')
  const record = (type, payload) => appendFileSync(file(), JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n')
  eachLine((m) => {
    const answer = (result) => out({ id: m.id, result })
    if (m.method === 'initialize') answer({ userAgent: 'stand-in/0.172.0 (fixtures)' })
    else if (m.method === 'account/read') answer({ account: { type: 'chatgpt' } })
    else if (m.method === 'account/rateLimits/read') answer({ rateLimits: { limitId: 'codex', primary: null, secondary: null } })
    else if (m.method === 'config/read') answer({ config: {} })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      if (m.method === 'thread/resume') threadId = m.params.threadId
      note({ conversation: threadId, again: m.method === 'thread/resume' })
      answer({ thread: { id: threadId, cwd: m.params.cwd ?? process.cwd() }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: m.params.approvalPolicy ?? 'on-request' })
    } else if (m.method === 'thread/read') answer({ thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: turn ? 'active' : 'idle' } } })
    else if (m.method === 'turn/start') {
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      got(text)
      turn = randomUUID()
      const mine = turn
      answer({ turn: { id: mine, status: 'inProgress' } })
      out({ method: 'turn/started', params: { threadId, turn: { id: mine, status: 'inProgress' } } })
      record('event_msg', { type: 'task_started', turn_id: mine })
      record('response_item', { type: 'message', role: 'user', id: 'u-' + mine, content: [{ type: 'input_text', text }] })
      if (waits(text)) return
      const reply = 'Answer to: ' + lastLine(text)
      const item = 'msg_' + mine
      out({ method: 'item/agentMessage/delta', params: { threadId, turnId: mine, itemId: item, delta: reply } })
      record('response_item', { type: 'message', role: 'assistant', id: item, content: [{ type: 'output_text', text: reply }] })
      record('event_msg', { type: 'task_complete', turn_id: mine })
      turn = null
      out({ method: 'turn/completed', params: { threadId, turn: { id: mine, status: 'completed', error: null } } })
    } else if (m.id !== undefined && m.method) answer({})
  })
} else if (args.includes('acp') || args.includes('stdio')) {
  let id = as === 'opencode' ? 'ses_' + randomUUID().replace(/-/g, '') : randomUUID()
  const file = () => join(dir, id + '.history.json')
  const history = () => (existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : [])
  const remember = (role, text) => writeFileSync(file(), JSON.stringify([...history(), { role, text }]))
  const rpc = (o) => out({ jsonrpc: '2.0', ...o })
  const update = (u) => rpc({ method: 'session/update', params: { sessionId: id, update: u } })
  eachLine((m) => {
    if (m.method === 'initialize') rpc({ id: m.id, result: { protocolVersion: 1, ...(as === 'opencode' ? { agentInfo: { name: 'OpenCode', version: '2.6.1' } } : {}), agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/new') {
      note({ conversation: id, again: false })
      rpc({ id: m.id, result: { sessionId: id } })
    } else if (m.method === 'session/load') {
      id = m.params.sessionId
      note({ conversation: id, again: true })
      for (const h of history()) update({ sessionUpdate: h.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text: h.text } })
      rpc({ id: m.id, result: null })
    } else if (m.method === 'session/prompt') {
      const text = m.params.prompt.filter((p) => p.type === 'text').map((p) => p.text).join('')
      got(text)
      remember('user', text)
      if (waits(text)) return
      const reply = 'Answer to: ' + lastLine(text)
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } })
      remember('agent', reply)
      rpc({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined && m.method) rpc({ id: m.id, result: {} })
  })
} else {
  // In a terminal: a box to type in, as Claude Code draws it; what is entered is noted.
  const box = () => {
    const rule = '─'.repeat(process.stdout.columns || 80)
    process.stdout.write('\x1b[2J\x1b[H\x1b[?2004h' + sid + ' ready\r\n' + rule + '\r\n❯ \r\n' + rule + '\r\n  [model]\r\n')
  }
  box()
  let working = false
  let input = ''
  process.stdin.setRawMode?.(true)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    input += chunk.replace(/\x1b\[20[01]~/g, '')
    for (let end; (end = input.indexOf('\r')) >= 0; ) {
      const text = input.slice(0, end)
      input = input.slice(end + 1)
      if (!text.trim()) continue
      got(text)
      void hook('UserPromptSubmit').then(() => setTimeout(() => {
        if (!working) void hook('Stop').then(box)
      }, 300))
    }
  })
  setInterval(() => {
    if (!existsSync(at('cue'))) return
    rmSync(at('cue'))
    working = true
    process.stdout.write('\x1b[3J\x1b[2J\x1b[Hworking...\r\n')
    void hook('UserPromptSubmit')
  }, 100)
}
`,
)

// --- The sessions -------------------------------------------------------------------------------
const uuid = (n) => `1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c${String(n).padStart(2, '0')}`
const agents = ['claude', 'codex', 'antigravity', 'grok', 'opencode']
const chats = agents.map((vendor) => ({ id: `s_${vendor}`, vendor, title: `Chat ${vendor}`, view: 'chat', chatOnly: true, cut: ['claude', 'codex', 'grok'].includes(vendor) }))
// Those in a terminal have worked before: each has the ID of its conversation.
const terminals = agents.map((vendor, i) => ({ id: `t_${vendor}`, vendor, title: `Terminal ${vendor}`, view: 'terminal', cut: vendor === 'claude', vendorSessionId: vendor === 'opencode' ? 'ses_sampleTerminal1' : uuid(i + 10) }))
const shell = { id: 't_shell', vendor: 'shell', title: 'Plain shell', view: 'terminal' }
const all = [...chats, ...terminals, shell]
const folder = (name) => {
  mkdirSync(join(data, name), { recursive: true })
  return join(data, name)
}
const roomFile = join(data, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
writeFileSync(
  join(data, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: all.map(({ cut: _cut, ...s }, i) => ({ ...s, cwd: folder(`work-${s.id}`), createdAt: i + 1 })),
    // One each, so each chat is read by itself.
    workbenches: all.map((s) => ({ id: `wb_${s.id}`, name: `Bench ${s.id}`, layout: { kind: 'pane', id: `p_${s.id}`, sessionId: s.id } })),
    activeWorkbenchId: 'wb_s_claude',
    settings: { commands: Object.fromEntries(agents.map((a) => [a, `node '${standIn}' --as=${a}`])) },
  }),
)

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && k !== 'OYAKATA_HOST_SCRIPT'))
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (from, extra = {}) => {
  const port = nextPort++
  const proc = spawn(createRequire(join(from, 'package.json'))('electron'), [from, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: {
      ...env,
      OYAKATA_CLI_URL: '',
      OYAKATA_SESSION_ID: '',
      CLAUDE_CONFIG_DIR: folder('claude-home'),
      CODEX_HOME: folder('codex-home'),
      GROK_HOME: folder('grok-home'),
      OYAKATA_E2E_DIR: data,
      OYAKATA_USER_DATA: data,
      OYAKATA_HIDDEN: '1',
      OYAKATA_LANGUAGE: 'en',
      OYAKATA_TEST_SYSTEM_ROOM: roomFile,
      OYAKATA_KEEP_SESSIONS: '1',
      ...extra,
    },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)))
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages()[0] ?? null))
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const hostOf = () => {
  try {
    return JSON.parse(read('session-host.json')).pid
  } catch {
    return 0
  }
}
const starts = (s) => lines(`${s.id}.log`).filter((l) => l.start)
const conversations = (s) => lines(`${s.id}.log`).filter((l) => l.conversation)
const heard = (s) => lines(`${s.id}.log`).filter((l) => l.got).map((l) => l.got)
const GO_ON = 'while you were working, so your work stopped partway'
const goOns = (s) => heard(s).filter((t) => t.includes(GO_ON)).length
const rowText = (page, s) => page.locator('.sidebar .session', { hasText: s.title }).first().innerText().catch(() => '')
const send = (to, message) =>
  fetch(read('t_claude.url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 't_claude', cwd: data, args: ['session', 'send', '--to', to.title, '--message', message] }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const shown = async (page, s) => {
  await page.locator('.sidebar .session', { hasText: s.title }).first().click()
  await sleep(1200)
  return page.locator('.chat:visible').last().innerText().catch((e) => `(no chat: ${String(e).slice(0, 100)})`)
}
/** Written in the chat's own message box, as a person does (a session may send only three messages a minute). */
const write = async (page, s, text) => {
  await shown(page, s)
  const box = page.locator('.composer textarea:visible').last()
  await box.fill(text)
  await box.press('Enter')
  return until(() => heard(s).includes(text), 20_000)
}
const pids = (page) => page.evaluate(async () => Object.fromEntries((await window.oyakata.sessionResources()).processes.map(({ id, pid }) => [id, pid]))).catch(() => ({}))
const everyAgent = [...chats, ...terminals]
const HELD = 'Three, held for you'
const open = []
const hosts = []

try {
  // --- 0.1.27 ------------------------------------------------------------------------------------
  const before = await launch(oldApp)
  open.push(before)
  const version = await before.page.evaluate(() => navigator.userAgent).catch(() => '')
  say(`0.1.27 runs (${JSON.parse(readFileSync(join(oldApp, 'package.json'), 'utf8')).version}; ${/Electron\/\S+/.exec(version)?.[0] ?? ''})`)
  check('0.1.27: every session starts', await until(() => everyAgent.every((s) => starts(s).length === 1), 90_000), everyAgent.map((s) => `${s.id} ${starts(s).length}`).join(', '))
  check('0.1.27: a plain terminal too', await until(async () => !!(await pids(before.page))[shell.id]))
  for (const s of chats) {
    if (!(await write(before.page, s, `One for ${s.vendor}`))) check(`0.1.27: ${s.title} takes a message`, false, heard(s).join(' | '))
    await until(async () => (await shown(before.page, s)).includes(`Answer to: One for ${s.vendor}`), 10_000)
  }
  check('0.1.27: every chat has a conversation', await until(() => chats.every((s) => heard(s).length === 1 && conversations(s).length === 1), 60_000), chats.map((s) => `${s.id} ${heard(s)}`).join(', '))
  for (const s of chats) check(`0.1.27: ${s.title} shows its answer`, await until(async () => (await shown(before.page, s)).includes(`Answer to: One for ${s.vendor}`), 20_000), await shown(before.page, s))
  for (const s of chats.filter((c) => c.cut)) await write(before.page, s, `Two for ${s.vendor}, wait for it`)
  giveCue(join(data, 't_claude.cue'), 'work')
  const cut = everyAgent.filter((s) => s.cut)
  const atWork = async (page) => (await Promise.all(cut.map(async (s) => (await rowText(page, s)).includes('Working')))).every(Boolean)
  check(`0.1.27: ${cut.length} are in the middle of a turn`, (await until(() => atWork(before.page))) && chats.filter((s) => s.cut).every((s) => heard(s).length === 2), (await Promise.all(cut.map((s) => rowText(before.page, s)))).join(' | '))
  const grok = chats.find((s) => s.vendor === 'grok')
  console.log('     held for Chat grok:', JSON.stringify(await send(grok, HELD)))
  await sleep(1500)
  const oldPids = await pids(before.page)
  hosts.push(hostOf())
  const oldStarts = everyAgent.flatMap((s) => starts(s).map((l) => l.start))
  await quit(open.pop())
  check('0.1.27 quit and left its host running, as an update does', alive(hosts[0]) && oldStarts.every(alive), `host ${hosts[0]} ${alive(hosts[0])}`)

  // --- This version ------------------------------------------------------------------------------
  const after = await launch(appDir, { OYAKATA_HOST_AS_INSTALLED: '1' })
  open.push(after)
  say('the new version runs')
  check('the host of 0.1.27 is replaced', await until(() => hostOf() > 0 && hostOf() !== hosts[0] && !alive(hosts[0]), 60_000), `${hosts[0]} → ${hostOf()}`)
  hosts.push(hostOf())
  const log = () => read('logs', 'main.log')
  check('the log says why, once', count(log(), 'Replaced a session host') === 1 && log().includes('1 < 2'), log().split('\n').filter((l) => /session host/i.test(l)).join('\n'))
  check('every session starts again', await until(() => everyAgent.every((s) => starts(s).length === 2), 180_000), everyAgent.map((s) => `${s.id} ${starts(s).length}`).join(', '))
  check('the old processes are all gone', await until(() => oldStarts.every((pid) => !alive(pid)) && !alive(oldPids[shell.id])), oldStarts.filter(alive).join(' '))
  check('the plain terminal starts anew', await until(async () => {
    const now = (await pids(after.page))[shell.id]
    return !!now && now !== oldPids[shell.id]
  }))
  for (const s of chats) {
    await until(() => conversations(s).length === 2)
    const [first, second] = conversations(s)
    check(`${s.title} goes on with the same conversation`, !!first && second?.again === true && second.conversation === first.conversation, JSON.stringify([first, second]))
  }
  for (const s of terminals) check(`${s.title} goes on with the same conversation`, starts(s)[1]?.args.includes(s.vendorSessionId), JSON.stringify(starts(s).map((l) => l.args)))
  check('those cut off are asked to go on', await until(() => cut.every((s) => goOns(s) === 1), 240_000), everyAgent.map((s) => `${s.id} ${goOns(s)}`).join(', '))
  check('what was held is delivered', await until(() => heard(grok).filter((t) => t.includes(HELD)).length === 1, 60_000), heard(grok).join(' | '))
  say('looking at each chat')
  for (const s of chats) {
    const parts = [`Answer to: One for ${s.vendor}`, ...(s.cut ? [`Two for ${s.vendor}, wait for it`, `Answer to: Oyakata restarted`] : [])]
    let text = ''
    const whole = await until(async () => {
      text = await shown(after.page, s)
      return parts.every((p) => text.includes(p))
    }, 20_000)
    check(`${s.title}: its conversation is whole`, whole, text)
    check(`${s.title}: nothing in it twice`, parts.every((p) => count(text, p) === 1), text)
  }
  for (const s of chats) await write(after.page, s, `Four for ${s.vendor}`)
  check('every chat answers after the update', await until(async () => {
    for (const s of chats) if (heard(s).filter((t) => t.includes('Four for')).length !== 1) return false
    return true
  }, 60_000), chats.map((s) => `${s.id}: ${heard(s).join(' | ')}`).join('\n'))
  await sleep(2000)
  check('only those cut off were asked, each once', everyAgent.every((s) => goOns(s) === (s.cut ? 1 : 0)), everyAgent.map((s) => `${s.id} ${goOns(s)}`).join(', '))
  check('nobody was started more than once', everyAgent.every((s) => starts(s).length === 2), everyAgent.map((s) => `${s.id} ${starts(s).length}`).join(', '))
  await quit(open.pop())

  // --- Opened once more --------------------------------------------------------------------------
  const again = await launch(appDir, { OYAKATA_HOST_AS_INSTALLED: '1', OYAKATA_KEEP_SESSIONS: '' })
  open.push(again)
  await sleep(15_000)
  check('opened again, the app goes on with the same host', hostOf() === hosts[1] && alive(hosts[1]), `${hosts[1]} → ${hostOf()}`)
  // A chat run over ACP that is on the screen is started again whenever the app opens, by design (sessionRuntime.ts), with its conversation.
  const overAcp = (s) => s.id.startsWith('s_') && ['antigravity', 'grok', 'opencode'].includes(s.vendor)
  check('and starts nothing again but the ACP chat shown, with its conversation, and asks nobody', everyAgent.every((s) => (starts(s).length === 2 || (overAcp(s) && s.vendor === 'opencode' && starts(s).length === 3 && new Set(conversations(s).map((c) => c.conversation)).size === 1)) && goOns(s) === (s.cut ? 1 : 0)), everyAgent.map((s) => `${s.id} ${starts(s).length} ${goOns(s)}`).join(', '))
  await quit(open.pop())
  check('quitting ends the host', await until(() => !alive(hosts[1])))
} catch (err) {
  failed++
  console.log(`FAIL ${err?.stack ?? err}`)
} finally {
  for (const app of open) await quit(app).catch(() => {})
  for (const pid of [...hosts, ...everyAgent.flatMap((s) => starts(s).map((l) => l.start))]) {
    if (!pid || !alive(pid)) continue
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(pid, 'SIGKILL')
  }
  if (failed) for (const s of everyAgent) console.log(`     ${s.id}: ${read(`${s.id}.log`).trim().replace(/\n/g, '\n       ').slice(0, 2500)}`)
  if (failed) console.log(read('logs', 'main.log').slice(-5000))
}
say('end')
console.log(failed ? `${failed} failed` : 'update-from-0-1-27: ok')
process.exit(failed ? 1 : 0)
