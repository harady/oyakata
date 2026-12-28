// End-to-end check of a session host that goes by itself (src/main/hostStopped.ts): one line says how
// many sessions stopped, and nothing starts until it is asked for. "Resume all" starts each once, as
// when the app opens: one cut off in the middle of a turn is asked to go on, one at rest only comes
// back. One started by hand leaves the line. What was typed and not sent, and what was queued, is
// kept. Someone away is told once. A host the app ends brings no line.
//
//   pnpm build && node e2e/host-stopped.e2e.mjs
//
// No real agent is started: Claude Code and Codex are stand-ins. Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, giveCue, rootArgs, tempFolder } from './testData.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
for (const dir of ['work', 'claude-home', 'codex-home', 'claude-second', 'codex-second']) mkdirSync(join(data, dir))
const second = (vendor) => ({ name: 'Second', folder: join(data, `${vendor}-second`) })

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
const standIn = `import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
writeFileSync(at('url'), process.env.OYAKATA_CLI_URL ?? '')
const settings = (() => {
  try {
    const given = value('--settings')
    return JSON.parse(given.startsWith('{') ? given : readFileSync(given, 'utf8'))
  } catch {
    return {}
  }
})()
const id = value('--session-id') ?? value('--resume') ?? 'stand-in'
appendFileSync(at('opened'), JSON.stringify({ home: process.env.CLAUDE_CONFIG_DIR, model: value('--model'), effort: value('--effort'), permission: value('--permission-mode') }) + '\\n')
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
} else {
  process.stdout.write('stand-in agent ready\\r\\n')
  setInterval(async () => {
    if (!existsSync(at('cue'))) return
    const what = readFileSync(at('cue'), 'utf8').trim()
    rmSync(at('cue'))
    if (what === 'work') await hook('UserPromptSubmit', { prompt: 'work' })
    if (what === 'stop') await hook('Stop')
    if (what === 'ask') writeFileSync(at('allowed'), await hook('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: 'a.txt', content: 'hello' } }))
  }, 100)
  process.stdin.resume()
}
`
/** Codex's app-server, one conversation each, likewise. */
const codexStandIn = `import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'login') console.log('Logged in using ChatGPT')
if (args.includes('app-server')) {
  const who = process.env.OYAKATA_SESSION_ID ?? 'none'
  const at = (name) => join(process.env.OYAKATA_E2E_DIR, who + '.' + name)
  const thread = '0a0b0c0d-2222-7222-8333-94445556667' + (who === 's_behind' ? '1' : '2')
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
  let turn = null
  let n = 0
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const m = JSON.parse(rest.slice(0, i))
      const text = (m.params?.input ?? []).map((x) => x.text ?? '').join('')
      if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
      else if (m.method === 'thread/start' || m.method === 'thread/resume') {
        appendFileSync(at('starts'), process.pid + '\\n')
        appendFileSync(at('opened'), JSON.stringify({ home: process.env.CODEX_HOME, model: m.params.model, sandbox: m.params.sandbox, approval: m.params.approvalPolicy }) + '\\n')
        out({ id: m.id, result: { thread: { id: thread, cwd: process.cwd() }, model: 'stand-in' } })
      } else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: thread, cwd: process.cwd(), status: turn ? { type: 'active', activeFlags: [] } : { type: 'idle' } } } })
      else if (m.method === 'turn/start') {
        turn = 'turn-' + ++n
        appendFileSync(at('got'), 'turn: ' + text + '\\n')
        out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
        out({ method: 'turn/started', params: { threadId: thread, turn: { id: turn, status: 'inProgress' } } })
        if (who === 's_behind') {
          for (let k = 0; k < 40; k++) out({ method: 'item/commandExecution/outputDelta', params: { threadId: thread, turnId: turn, itemId: 'c', delta: 'x'.repeat(50_000) } })
          out({ method: 'item/started', params: { threadId: thread, turnId: turn, item: { type: 'commandExecution', id: 'd', command: 'sleep', status: 'inProgress' } } })
        }
        const ends = setInterval(() => {
          if (text.includes('wait for it') && !existsSync(at('go'))) return
          clearInterval(ends)
          out({ method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status: 'completed', error: null } } })
          turn = null
        }, 100)
      } else if (m.method === 'turn/steer') {
        const joins = turn !== null && m.params.expectedTurnId === turn && m.params.threadId === thread && !text.includes('refuse')
        if (joins) appendFileSync(at('got'), 'into the turn: ' + text + '\\n')
        out(joins ? { id: m.id, result: { turnId: turn } } : { id: m.id, error: { code: -32600, message: 'no such turn' } })
      } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
    }
  })
} else process.exit(0)
`

writeFileSync(join(data, 'stand-in.mjs'), standIn)
writeFileSync(join(data, 'codex-stand-in.mjs'), codexStandIn)
const pane = (n, sessionId) => ({ kind: 'pane', id: `p_${n}`, sessionId })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_shell', vendor: 'shell', title: 'Shell' },
    { id: 's_agent', vendor: 'claude', title: 'Agent' },
    { id: 's_chat', vendor: 'claude', title: 'Chat', view: 'chat', chatOnly: true, account: second('claude'), launch: { model: 'sonnet', effort: 'high', permission: 'acceptEdits' }, chosenPermission: 'acceptEdits' },
    { id: 's_codex', vendor: 'codex', title: 'Codex', view: 'chat', chatOnly: true, account: second('codex'), launch: { model: 'plain-model', effort: 'medium', permission: 'read-only' }, chosenPermission: 'read-only' },
    { id: 's_away', vendor: 'claude', title: 'Away', view: 'chat', chatOnly: true },
  ].map((s, i) => ({ cwd: join(data, 'work'), createdAt: i + 1, ...s })),
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.25, 0.25, 0.25, 0.25], children: [pane(0, 's_shell'), pane(1, 's_agent'), pane(2, 's_chat'), pane(3, 's_codex')] } },
    { id: 'wb_away', name: 'Behind', layout: pane('away', 's_away') },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { followUps: 'queue', accounts: { claude: [second('claude')], codex: [second('codex')] }, commands: { claude: `node '${join(data, 'stand-in.mjs')}'`, codex: `node '${join(data, 'codex-stand-in.mjs')}'` } },
}))

const AGENTS = ['s_agent', 's_chat', 's_codex', 's_away']
const starts = () => Object.fromEntries(AGENTS.map((id) => [id, read(`${id}.starts`).split('\n').filter(Boolean).length]))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const got = (id) => read(`${id}.got`)
/** What it was started with each time: its account's folder, model and permission. */
const opened = (id) => read(`${id}.opened`).split('\n').filter(Boolean)
const count = (text, part) => text.split(part).length - 1
const hostPid = () => JSON.parse(read('session-host.json') || '{}').pid ?? 0
/**
 * The host with all it runs, by its number: as another program would end it. `consolesFirst`: on
 * Windows its terminals' consoles go before it, and the host says their ends, which have no code.
 */
const endHost = async (consolesFirst = false) => {
  const pid = hostPid()
  if (consolesFirst && process.platform === 'win32') {
    const consoles = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | Where-Object Name -in conhost.exe, OpenConsole.exe).ProcessId`], { encoding: 'utf8', windowsHide: true }).stdout.split(/\s+/).filter(Boolean).map(Number)
    check('the terminals have consoles to end', consoles.length > 0)
    for (const one of consoles) process.kill(one)
    await sleep(100)
  }
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else {
    const rows = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout.split('\n').map((row) => row.trim().split(/\s+/).map(Number))
    const all = [pid]
    for (const one of all) all.push(...rows.filter(([, parent]) => parent === one).map(([child]) => child))
    for (const one of all) if (alive(one)) process.kill(one, 'SIGKILL')
  }
  return until(() => !alive(pid))
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_TEST_HOST_NOTE_MS: '3000', CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home') },
})
try {
  const page = await app.firstWindow()
  const box = (n) => page.locator(`.pane[data-pane-id="p_${n}"] .composer textarea`)
  const line = page.locator('.host-stopped')
  const says = (words) => until(async () => (await line.count()) === 1 && (await line.locator('span').innerText()) === words)
  const restart = (n) => page.locator(`.pane[data-pane-id="p_${n}"]`).getByRole('button', { name: 'Restart', exact: true }).first().click()
  const away = (on) => app.evaluate((_e, now) => void (globalThis.oyakataTestAway = now), on)
  const notes = () => app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).map((n) => `${n.title} | ${n.body}`))

  check('the sessions run', await until(() => same(starts(), { s_agent: 1, s_chat: 1, s_codex: 1, s_away: 1 }), 60_000), JSON.stringify(starts()))
  await box(2).fill('Chat, wait for it')
  await box(2).press('Enter')
  await box(3).fill('Codex, wait for it')
  await box(3).press('Enter')
  giveCue(join(data, 's_agent.cue'), 'work')
  check('three are in the middle of a turn', await until(() => got('s_chat').includes('Chat, wait') && got('s_codex').includes('Codex, wait')) && await until(() => ['s_agent', 's_chat', 's_codex'].every((id) => read('working-sessions.json').includes(id))), read('working-sessions.json'))
  await box(3).fill('Codex, afterwards')
  await box(3).press('Enter')
  const queued = page.locator('.pane[data-pane-id="p_3"] .queued-message-row')
  check('one more is queued', await until(async () => (await queued.count()) === 1), String(await queued.count()))
  await box(2).fill('typed, not sent')

  await away(true)
  check('the host is ended from outside', await endHost())
  check('one line says how many stopped', await says('5 sessions stopped.'), await line.allInnerTexts().then(String))
  check('and it is the only one', (await page.locator('.sign-in-bar').count()) === 1, String(await page.locator('.sign-in-bar').allInnerTexts()))
  await sleep(5000)
  check('nothing starts by itself', same(starts(), { s_agent: 1, s_chat: 1, s_codex: 1, s_away: 1 }), JSON.stringify(starts()))
  const said = await notes()
  check('someone away is told once', said.length === 1 && said[0].startsWith('5 sessions stopped | '), JSON.stringify(said))
  await away(false)

  await restart(1)
  check('what was typed stays in a stopped session', (await box(2).inputValue()) === 'typed, not sent', await box(2).inputValue())
  check('one started by hand leaves the line', await says('4 sessions stopped.') && await until(() => starts().s_agent === 2), JSON.stringify(starts()))

  await line.getByRole('button', { name: 'Resume all' }).click()
  check('the line goes', await until(async () => (await line.count()) === 0))
  check('the others start again', await until(() => same(starts(), { s_agent: 2, s_chat: 2, s_codex: 2, s_away: 2 }), 60_000), JSON.stringify(starts()))
  check('the one cut off in a turn is asked to go on', await until(() => count(got('s_chat'), 'was restarted while you were working') === 1, 60_000), got('s_chat'))
  check('so is the one in Codex', await until(() => count(got('s_codex'), 'was restarted while you were working') === 1, 60_000), got('s_codex'))
  check('what was typed is still there', (await box(2).inputValue()) === 'typed, not sent', await box(2).inputValue())
  check('what was queued goes once, after that turn', await until(() => count(got('s_codex'), 'Codex, afterwards') === 1) && got('s_codex').indexOf('Codex, afterwards') > got('s_codex').indexOf('was restarted while you were working') && await until(async () => (await queued.count()) === 0), `${await queued.count()} ${got('s_codex')}`)
  await sleep(3000)
  check('and not again', count(got('s_codex'), 'Codex, afterwards') === 1 && count(got('s_codex'), 'was restarted while you were working') === 1, got('s_codex'))
  check('each started once, the one at rest asked nothing', same(starts(), { s_agent: 2, s_chat: 2, s_codex: 2, s_away: 2 }) && got('s_away') === '', `${JSON.stringify(starts())} ${got('s_away')}`)

  const [claude, codex] = [opened('s_chat'), opened('s_codex')]
  check('Claude Code comes back with its account, model and permission', claude.length === 2 && claude[0] === claude[1] && same(JSON.parse(claude[0]), { home: second('claude').folder, model: 'sonnet', effort: 'high', permission: 'acceptEdits' }), claude.join(' '))
  check('and so does Codex', codex.length === 2 && codex[0] === codex[1] && codex[0].includes('plain-model') && codex[0].includes('read-only') && JSON.parse(codex[0]).home === second('codex').folder, codex.join(' '))

  // Gone again as they are being started: the line is there again, and those whose turn had not come wait too.
  await endHost()
  check('gone again, the line is there again', await says('5 sessions stopped.'), await line.allInnerTexts().then(String))
  const before = hostPid()
  await line.getByRole('button', { name: 'Resume all' }).click()
  await until(() => hostPid() > 0 && hostPid() !== before && alive(hostPid()))
  await endHost()
  check('so it is when the host goes as they start', await until(async () => (await line.count()) === 1))
  await sleep(2000)
  const between = starts()
  // One that had not reached the host yet may run on a new one: every other is on the line.
  const where = await page.evaluate(async (ids) => {
    const waits = await window.oyakata.hostStopped()
    return Promise.all(ids.map(async (id) => ({ id, waits: waits.includes(id), runs: await window.oyakata.adoptable(id) })))
  }, ['s_shell', ...AGENTS])
  const waiting = where.filter((s) => s.waits).length
  check('each waits on the line, or runs', where.every((s) => s.waits !== s.runs) && await says(waiting === 1 ? '1 session stopped.' : `${waiting} sessions stopped.`), `${JSON.stringify(where)} ${await line.allInnerTexts()}`)
  await sleep(4000)
  check('and no more of them start', same(starts(), between), `${JSON.stringify(between)} ${JSON.stringify(starts())}`)
  await line.getByRole('button', { name: 'Resume all' }).click()
  check('asked for again, those that waited start', await until(() => where.every((s) => !s.waits || s.id === 's_shell' || starts()[s.id] === between[s.id] + 1), 60_000) && await until(async () => (await line.count()) === 0), `${JSON.stringify(between)} ${JSON.stringify(starts())}`)
  await sleep(3000)
  check('each once', where.every((s) => s.id === 's_shell' || starts()[s.id] === between[s.id] + (s.waits ? 1 : 0)), `${JSON.stringify(between)} ${JSON.stringify(starts())}`)
  await endHost(true)
  check('a third time, all are on the line', await says('5 sessions stopped.'), await line.allInnerTexts().then(String))
  const then = starts()
  check('someone at the computer is not told by a notification', (await notes()).length === 1, JSON.stringify(await notes()))

  await line.getByRole('button', { name: 'Dismiss' }).click()
  check('closed, the line goes', await until(async () => (await line.count()) === 0))
  await restart(2)
  check('and each can still be started by hand', await until(() => starts().s_chat === then.s_chat + 1), JSON.stringify(starts()))
  await away(true)
  await endHost()
  check('one alone is told as one', await says('1 session stopped.') && await until(async () => (await notes()).length === 2) && (await notes())[1] === '1 session stopped | Chat', `${await line.allInnerTexts()} ${JSON.stringify(await notes())}`)
  await away(false)
  await restart(2)
  check('started by hand, the line goes with it', await until(async () => (await line.count()) === 0))
  await sleep(1000)
  await page.evaluate(() => window.oyakata.restartSessionHost())
  await sleep(1500)
  check('a host restarted from the app brings no line', (await line.count()) === 0)
} finally {
  await closeApp(app)
}
if (failed) {
  console.error(`${failed} failed`)
  process.exit(1)
}
