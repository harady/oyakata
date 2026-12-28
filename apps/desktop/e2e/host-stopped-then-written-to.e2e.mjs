// End-to-end check of a session that is written to after its session host went by itself in the middle
// of a turn (see host-stopped.e2e.mjs): the message starts it, and that is what it goes on with. Once it
// has worked on it, nothing is left to go on with, however late it is started again. One started again by
// hand is asked to go on, once. In a chat and in a terminal. The app closed with one stopped still, that one
// is asked once as the app opens again, and those that worked since are not.
//
//   pnpm build && node e2e/host-stopped-then-written-to.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, with a stand-in for Claude Code; the phone is a window of the
// phone's size with no bridge to the app, which opens the page over HTTP.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = tempFolder()
for (const dir of ['work', 'claude-home']) mkdirSync(join(data, dir))
const port = 20000 + Math.floor(Math.random() * 20000)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}
const read = (name) => (existsSync(join(data, name)) ? readFileSync(join(data, name), 'utf8') : '')

/** Claude Code, in its stream mode or a terminal: it notes what it gets. A turn that says "wait for it" does not end; a file ends the agent. */
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const at = (name) => join(process.env.OYAKATA_E2E_DIR, process.env.OYAKATA_SESSION_ID + '.' + name)
appendFileSync(at('starts'), process.pid + '\\n')
const given = value('--settings')
const settings = given ? JSON.parse(given.startsWith('{') ? given : readFileSync(given, 'utf8')) : {}
const id = value('--session-id') ?? value('--resume')
const hook = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
let last = null
const record = (type, text) => {
  const uuid = randomUUID()
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), type, uuid, parentUuid: last, message: { role: type, content: [{ type: 'text', text }] } }) + '\\n')
  last = uuid
}
setInterval(() => {
  if (!existsSync(at('quit'))) return
  rmSync(at('quit'))
  process.exit(0)
}, 100)
const chat = args.includes('-p')
const out = (o) => chat && process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const answer = async (text) => {
  appendFileSync(at('got'), text + '\\n====\\n')
  record('user', text)
  await hook('UserPromptSubmit', { prompt: text })
  await new Promise((r) => (text.includes('wait for it') ? 0 : setTimeout(r, 500)))
  record('assistant', 'Done.')
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await hook('Stop')
  appendFileSync(at('done'), text + '\\n')
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
if (!chat) {
  process.stdout.write('\\x1b[?2004hstand-in agent ready\\r\\n')
  process.stdin.setRawMode?.(true)
  void hook('SessionStart')
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.search(chat ? /\\n/ : /\\r/)) >= 0; ) {
    const line = rest.slice(0, i).replace(/\\x1b\\[20[01]~/g, '').trim()
    rest = rest.slice(i + 1)
    if (!chat) {
      if (line) void answer(line)
      continue
    }
    const m = JSON.parse(line)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') void answer(m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join(''))
  }
})
`)
// The phone writes to one in a terminal once it has a conversation.
const BEFORE = 'd1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
mkdirSync(join(data, 'claude-home', 'projects', 'e2e-project'), { recursive: true })
writeFileSync(join(data, 'claude-home', 'projects', 'e2e-project', `${BEFORE}.jsonl`), [
  { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Earlier' } },
  { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Said earlier' }], stop_reason: 'end_turn' } },
].map((l) => `${JSON.stringify({ sessionId: BEFORE, timestamp: new Date().toISOString(), cwd: join(data, 'work'), ...l })}\n`).join(''))
const SESSIONS = [
  { id: 's_chat', title: 'Chat', view: 'chat', chatOnly: true },
  { id: 's_term', title: 'In a terminal', view: 'chat', vendorSessionId: BEFORE, lastActiveAt: 1 },
  { id: 's_hand', title: 'By hand', view: 'chat', chatOnly: true },
]
const ids = SESSIONS.map((s) => s.id)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: SESSIONS.map((s, i) => ({ vendor: 'claude', cwd: join(data, 'work'), createdAt: i + 1, ...s })),
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.34, 0.33, 0.33], children: ids.map((sessionId) => ({ kind: 'pane', id: `p_${sessionId}`, sessionId })) } }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))

const starts = (id) => read(`${id}.starts`).split('\n').filter(Boolean).length
const got = (id) => read(`${id}.got`)
const toldToGoOn = (id) => got(id).split('while you were working').length - 1
const hostPid = () => JSON.parse(read('session-host.json') || '{}').pid ?? 0
/** The host with all it runs, by its number: as another program would end it. */
const endHost = () => {
  const pid = hostPid()
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else {
    const rows = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout.split('\n').map((row) => row.trim().split(/\s+/).map(Number))
    const all = [pid]
    for (const one of all) all.push(...rows.filter(([, parent]) => parent === one).map(([child]) => child))
    for (const one of all) if (alive(one)) process.kill(one, 'SIGKILL')
  }
  return until(() => !alive(pid))
}

const launch = () => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: {
    ...process.env, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(data, 'claude-home'),
    OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
  },
})
let app = await launch()
try {
  const page = await app.firstWindow()
  const pane = (id) => page.locator(`.pane[data-pane-id="p_${id}"]`)
  const restart = (id) => pane(id).getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('the sessions run', await until(() => ids.every((id) => starts(id) === 1), 60_000), ids.map(starts).join())

  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  const write = async (title, text) => {
    await phone.locator('.phone-session', { hasText: title }).click()
    const box = phone.locator('.phone-chat textarea')
    await until(() => box.isEnabled())
    await box.fill(text)
    await box.press('Enter')
  }

  const titles = Object.fromEntries(SESSIONS.map((s) => [s.id, s.title]))
  for (const id of ids) {
    await write(titles[id], `${id}, wait for it`)
    await until(() => got(id).includes('wait for it'))
    await phone.goBack()
  }
  check('all are in the middle of a turn', await until(() => ids.every((id) => read('working-sessions.json').includes(id))), read('working-sessions.json'))

  check('the host is ended from outside', await endHost())
  check('one line says how many stopped', await until(async () => (await page.locator('.host-stopped span').innerText()) === '3 sessions stopped.'))
  for (const id of ['s_chat', 's_term']) {
    await write(titles[id], 'Do this instead')
    check(`${id}: a message starts it, and it works on that`, await until(() => starts(id) === 2 && read(`${id}.done`).includes('Do this instead'), 60_000), `${starts(id)} ${got(id)}`)
    check(`${id}: it is not asked to go on besides`, toldToGoOn(id) === 0, got(id))
    await phone.goBack()
  }
  // Its agent ends, and is started again much later: the turn cut off is long past.
  for (const id of ['s_chat', 's_term']) {
    await sleep(1500)
    writeFileSync(join(data, `${id}.quit`), '')
    await restart(id)
    check(`${id}: it starts again`, await until(() => starts(id) === 3), String(starts(id)))
  }
  await restart('s_hand')
  check('one started again by hand is asked to go on', await until(() => toldToGoOn('s_hand') === 1, 60_000), got('s_hand'))
  // Those asked to go on are asked 30 s apart.
  await until(() => toldToGoOn('s_chat') || toldToGoOn('s_term'), 65_000)
  for (const id of ['s_chat', 's_term']) check(`${id}: started again after its work is done, it is asked nothing`, toldToGoOn(id) === 0, got(id))
  check('the one asked to go on was asked once', toldToGoOn('s_hand') === 1, got('s_hand'))

  // Stopped again, and the app closed with nothing started since.
  await write(titles.s_hand, 'once more, wait for it')
  check('one is in the middle of a turn again', await until(() => got('s_hand').includes('once more') && read('working-sessions.json') === '["s_hand"]'), read('working-sessions.json'))
  const before = Object.fromEntries(ids.map((id) => [id, starts(id)]))
  await endHost()
  check('its host ended once more', await until(async () => (await page.locator('.host-stopped span').innerText()) === '3 sessions stopped.'))
  await closeApp(app)
  check('the app closed, that one alone is kept as cut off, once', read('working-sessions.json') === '["s_hand"]', read('working-sessions.json'))
  app = await launch()
  check('opened again, all start by themselves', await until(() => ids.every((id) => starts(id) === before[id] + 1), 60_000), ids.map(starts).join())
  check('the one cut off is asked to go on', await until(() => toldToGoOn('s_hand') === 2, 60_000), got('s_hand'))
  // Another would be asked 30 s after it.
  await sleep(35_000)
  check('once, and the others are not', toldToGoOn('s_hand') === 2 && toldToGoOn('s_chat') === 0 && toldToGoOn('s_term') === 0, ids.map(got).join('----'))
} finally {
  await closeApp(app)
}
if (failed) {
  console.error(`${failed} failed`)
  process.exit(1)
}
