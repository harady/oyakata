// End-to-end check of a computer that shuts down or signs out while sessions run: what they run in may
// end before the app does, and before or after the app is told. Nobody is notified that they stopped
// (src/main/attention.ts, src/main/quit.ts). When the app opens again, they start by themselves with no
// line about it, one cut off mid-turn is asked to go on, and what was queued goes once. Called off, the
// app runs on: then someone away is told, once.
//
//   pnpm build && node e2e/host-gone-with-system.e2e.mjs
//
// The computer is not shut down: the app is given what Electron says of it, the host is ended by its
// number, and then the app is, as the system does. Claude Code is a stand-in. Runs hidden.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
for (const dir of ['work', 'claude-home', 'codex-home']) mkdirSync(join(data, dir))
/** The note about a host that went comes this long after it, in this check. */
const NOTE_MS = 2500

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

/** Claude Code: in its stream mode it notes what it gets; a turn that says "wait for it" lasts until a file says so. */
const standIn = `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const at = (name) => join(process.env.OYAKATA_E2E_DIR, process.env.OYAKATA_SESSION_ID + '.' + name)
appendFileSync(at('starts'), process.pid + (args.includes('--resume') ? ' resume' : ' new') + '\\n')
const settings = (() => {
  try {
    const given = value('--settings')
    return JSON.parse(given.startsWith('{') ? given : readFileSync(given, 'utf8'))
  } catch {
    return {}
  }
})()
const id = value('--session-id') ?? value('--resume') ?? 'stand-in'
const hook = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (!url) return ''
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).then((r) => r.text(), () => '')
}
if (args.includes('-p')) {
  const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
  mkdirSync(dir, { recursive: true })
  let last = null
  const record = (type, text) => {
    const uuid = randomUUID()
    appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), type, uuid, parentUuid: last, message: { role: type, ...(type === 'assistant' ? { id: 'msg_' + uuid } : {}), content: [{ type: 'text', text }] } }) + '\\n')
    last = uuid
  }
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  const answer = async (text) => {
    record('user', text)
    await hook('UserPromptSubmit', { prompt: text })
    while (text.includes('wait for it') && !existsSync(at('go'))) await new Promise((r) => setTimeout(r, 50))
    const reply = 'Answer to: ' + text.split('\\n').filter(Boolean).pop()
    record('assistant', reply)
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: reply }] } })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
  }
  let rest = ''
  let turn = Promise.resolve()
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const m = JSON.parse(rest.slice(0, i))
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
      if (m.type !== 'user') continue
      const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      appendFileSync(at('got'), text + '\\n====\\n')
      turn = turn.then(() => answer(text))
    }
  })
}
`
writeFileSync(join(data, 'stand-in.mjs'), standIn)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_shell', vendor: 'shell', title: 'Shell' },
    { id: 's_chat', vendor: 'claude', title: 'Chat', view: 'chat', chatOnly: true },
  ].map((s, i) => ({ cwd: join(data, 'work'), createdAt: i + 1, ...s })),
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: ['shell', 'chat'].map((id) => ({ kind: 'pane', id: `p_${id}`, sessionId: `s_${id}` })) } }],
  activeWorkbenchId: 'wb_main',
  settings: { followUps: 'queue', commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))

const starts = () => read('s_chat.starts').split('\n').filter(Boolean)
const got = () => read('s_chat.got')
const count = (part) => got().split(part).length - 1
const hostPid = () => JSON.parse(read('session-host.json') || '{}').pid ?? 0
const end = (pid) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // Gone already.
  }
}
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_TEST_HOST_NOTE_MS: String(NOTE_MS), CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home') },
})

/** What the app is told, on each system: asked about first (Windows, which may still call it off), certain, or as macOS and Linux say it. */
const TOLD = {
  asked: ({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((w) => w.emit('query-session-end', { preventDefault() {}, reasons: ['shutdown'] })),
  certain: ({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((w) => w.emit('session-end', { reasons: ['shutdown'] })),
  // Windows has no such word.
  system: ({ powerMonitor, BrowserWindow }) => void (process.platform === 'win32' ? BrowserWindow.getAllWindows().forEach((w) => w.emit('query-session-end', { preventDefault() {}, reasons: ['logoff'] })) : powerMonitor.emit('shutdown', { preventDefault() {} })),
}
const ROUNDS = [
  { name: 'told before the host goes', before: ['asked', 'certain'], after: [] },
  { name: 'told only that it is asked about, the host gone after', before: ['system'], after: [] },
  { name: 'told after the host went, its agent first', before: [], after: ['certain'], agentFirst: true },
]

let app = await launch()
try {
  for (const [i, round] of ROUNDS.entries()) {
    const n = i + 1
    const said = (what) => `${round.name}: ${what}`
    let page = await app.firstWindow()
    const box = () => page.locator('.pane[data-pane-id="p_chat"] .composer textarea')
    const queued = () => page.locator('.pane[data-pane-id="p_chat"] .queued-message-row')
    const runs = (id) => page.evaluate((one) => window.oyakata.adoptable(one), id)
    if (i === 0) check('the sessions run', await until(async () => starts().length === 1 && await runs('s_shell'), 60_000), starts().join())
    await box().fill(`Turn ${n}, wait for it`)
    await box().press('Enter')
    check(said('the chat is in the middle of a turn'), await until(() => count(`Turn ${n}, wait`) === 1 && read('working-sessions.json').includes('s_chat')), got())
    await box().fill(`Queued ${n}`)
    await box().press('Enter')
    check(said('a message is queued'), await until(async () => (await queued().count()) === 1 && read('queued-messages.json').includes(`Queued ${n}`)), read('queued-messages.json'))
    await app.evaluate(() => void (globalThis.oyakataTestAway = true))

    for (const what of round.before) await app.evaluate(TOLD[what])
    const agent = Number.parseInt(starts().at(-1), 10)
    const host = hostPid()
    for (const one of round.agentFirst ? [agent, host] : [host, agent]) end(one)
    check(said('the host goes'), host > 0 && await until(() => !alive(host)))
    await sleep(300)
    for (const what of round.after) await app.evaluate(TOLD[what])
    await sleep(NOTE_MS + 1500)
    const notes = await app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).map((one) => `${one.title} | ${one.body}`))
    check(said('nobody is told that they stopped'), notes.length === 0, JSON.stringify(notes))
    check(said('nothing starts meanwhile'), starts().length === n, starts().join())

    // The system ends the app, which has no say in it.
    const gone = app.process()
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(gone.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else end(gone.pid)
    await until(() => !alive(gone.pid))
    app = await launch()
    page = await app.firstWindow()
    check(said('opened again, they start by themselves'), await until(async () => starts().length === n + 1 && await runs('s_shell'), 60_000), starts().join())
    check(said('the one cut off is asked to go on'), await until(() => count('restarted while you were working') === n, 60_000), got())
    check(said('what was queued goes after that'), await until(() => count(`Queued ${n}`) === 1), got())
    await sleep(1500)
    check(said('each once, and no line about it'), count(`Queued ${n}`) === 1 && count('restarted while you were working') === n && starts().length === n + 1 && (await page.locator('.host-stopped').count()) === 0, `${starts()} ${got()}`)
  }

  const page = await app.firstWindow()
  const notes = () => app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).map((one) => `${one.title} | ${one.body}`))
  await app.evaluate(() => void (globalThis.oyakataTestAway = true))
  await app.evaluate(TOLD.system)
  const before = (await notes()).length
  const agent = Number.parseInt(starts().at(-1), 10)
  for (const one of [hostPid(), agent]) end(one)
  check('called off: the line is there at once', await until(async () => (await page.locator('.host-stopped').count()) === 1, 5000))
  await sleep(NOTE_MS + 1500)
  check('called off: not told while the system may end', (await notes()).length === before, JSON.stringify(await notes()))
  check('called off: told once it did not', await until(async () => (await notes()).length === before + 1, 75_000) && (await notes()).at(-1).startsWith('2 sessions stopped | '), JSON.stringify(await notes()))
  await sleep(NOTE_MS + 1500)
  check('called off: and only once', (await notes()).length === before + 1, JSON.stringify(await notes()))
} finally {
  await closeApp(app)
}
if (failed) {
  console.error(`${failed} failed`)
  process.exit(1)
}
