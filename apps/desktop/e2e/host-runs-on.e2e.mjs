// End-to-end check of an update that leaves the sessions running: the app goes on with the session
// host an earlier version started (hosts/<version>.cjs, the oldest it may meet), with a terminal, an
// agent in a terminal and a chat with no terminal as they were. Nothing a session said is lost,
// nothing is said twice, permission prompts are still answered, and sessions started after the
// update run there too. And a host whose number is too low (src/shared/hostRenewal.ts) is replaced,
// with the sessions started again.
//
//   pnpm build && node e2e/host-runs-on.e2e.mjs
//
// No real agent is started: the Claude Code command is a stand-in. Runs hidden like layout.e2e.mjs.
// The same older host under every other check: see hosts/README.md.

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, giveCue, rootArgs, tempFolder } from './testData.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const oldHosts = readdirSync(join(here, 'hosts')).filter((name) => name.endsWith('.cjs'))
const oldScript = join(here, 'hosts', oldHosts[0])
// The mark of an earlier host's code: any but this version's own.
const [, mark] = /FIRST_KEPT_HOSTS[^=]*= \[\s*'([0-9a-f]{16})'/.exec(readFileSync(join(appDir, 'src', 'shared', 'hostRenewal.ts'), 'utf8')) ?? []
if (!mark) throw new Error('No mark in FIRST_KEPT_HOSTS')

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
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && k !== 'OYAKATA_HOST_SCRIPT'))
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (data, extra = {}) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1', ...extra },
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
const endPid = (pid) => {
  if (!pid || !alive(pid)) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else process.kill(pid, 'SIGKILL')
}
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}
const hostOf = (data) => {
  try {
    return JSON.parse(read(data, 'session-host.json')).pid
  } catch {
    return 0
  }
}
const selfLine = process.platform === 'win32' ? (tag, word) => `${word}; Write-Output ("${tag}=" + $PID + "=" + $mine + "=END")` : (tag, word) => `${word ? `${word}; ` : ''}echo "${tag}=$$=$mine=END"`
const setMine = process.platform === 'win32' ? '$mine = "kept"' : 'mine=kept'
const shellText = (page) => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
const shellRun = async (page, line) => {
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.insertText(line)
  await page.keyboard.press('Enter')
}
const rowText = (page, title) => page.locator('.sidebar .session', { hasText: title }).innerText()
const count = (text, part) => text.split(part).length - 1

/**
 * The stand-in for Claude Code. In a terminal it posts its hooks as a cue file says. In its stream
 * mode it notes each message it gets, keeps the conversation as Claude Code does, and answers; one
 * that says "wait for it" is answered only once a file says so.
 */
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
appendFileSync(at('starts'), process.pid + '\\n')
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
/**
 * The stand-in for Codex's app-server, one conversation each. A turn asked to "wait for it" lasts until
 * a file says so; what is given into it is noted beside the turns. The one of "s_behind" has printed so
 * much that the word of its start is gone from what the host keeps. One that says "refuse" is not taken.
 */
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
const newData = (sessions, layout) => {
  const data = tempFolder()
  for (const dir of ['work', 'claude-home', 'codex-home']) mkdirSync(join(data, dir))
  writeFileSync(join(data, 'stand-in.mjs'), standIn)
  writeFileSync(join(data, 'codex-stand-in.mjs'), codexStandIn)
  writeFileSync(
    join(data, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: sessions.map((s, i) => ({ cwd: join(data, 'work'), createdAt: i + 1, ...s })),
      workbenches: [{ id: 'wb_main', name: 'Main', layout }],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'`, codex: `node '${join(data, 'codex-stand-in.mjs')}'` } },
    }),
  )
  return data
}
const panes = (...ids) => ({ kind: 'split', id: 'sp', direction: 'row', sizes: ids.map(() => 1 / ids.length), children: ids.map((id, i) => ({ kind: 'pane', id: `p_${i}`, sessionId: id })) })

// --- The app updated while the host of an earlier version runs ----------------------------------
{
  const data = newData(
    [
      { id: 's_shell', vendor: 'shell', title: 'Shell' },
      { id: 's_agent', vendor: 'claude', title: 'Agent' },
      { id: 's_chat', vendor: 'claude', title: 'Chat', view: 'chat', chatOnly: true },
    ],
    panes('s_shell', 's_agent', 's_chat'),
  )
  const cue = (id, what) => giveCue(join(data, `${id}.cue`), what)
  const chatText = (page) => page.locator('.chat').last().innerText()
  const say = async (page, text) => {
    const box = page.locator('.composer textarea').last()
    await box.fill(text)
    await box.press('Enter')
  }
  /** \`oyakata session send\`, as the agent in the terminal runs it, at the address it was given when it started. */
  const send = (to, message) =>
    fetch(read(data, 's_agent.url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_agent', cwd: join(data, 'work'), args: ['session', 'send', '--to', to, '--message', message] }) }).then(
      (r) => r.json(),
      (e) => ({ ok: false, message: String(e) }),
    )
  const pidIn = (text, tag) => new RegExp(`${tag}=(\\d+)=(\\w*)=END`).exec(text)
  let oldHost = 0
  let oldShell = 0
  // What the host runs from: it must stay whole as long as the host runs, though this version's own host runs from other files.
  const hostFiles = () => readdirSync(join(data, 'host', mark), { recursive: true }).sort().join('\n')
  let itsFiles = ''
  const before = await launch(data, { OYAKATA_HOST_SCRIPT: oldScript, OYAKATA_HOST_FINGERPRINT: mark })
  try {
    await until(async () => /\S/.test(await shellText(before.page)))
    await before.page.waitForTimeout(1000)
    await shellRun(before.page, selfLine('BEFORE', setMine))
    await until(async () => (oldShell = Number(pidIn(await shellText(before.page), 'BEFORE')?.[1] ?? 0)) > 0)
    await until(() => read(data, 's_agent.url') !== '' && read(data, 's_chat.starts') !== '')
    cue('s_agent', 'work')
    await say(before.page, 'First question')
    await until(async () => (await chatText(before.page)).includes('Answer to: First question'))
    await say(before.page, 'Second question, wait for it')
    await until(() => read(data, 's_chat.got').includes('Second question'))
    await until(async () => (await rowText(before.page, 'Agent')).includes('Working') && (await rowText(before.page, 'Chat')).includes('Working'))
    oldHost = hostOf(data)
    itsFiles = hostFiles()
    check(`a host of ${oldHosts[0].replace('.cjs', '')} runs a terminal, an agent and a chat`, oldHost > 0 && oldShell > 0 && read(data, 's_chat.got').includes('Second question'), `host ${oldHost} shell ${oldShell}`)
  } finally {
    await quit(before)
  }
  // With no app there, the chat's turn ends: what it says waits in the host.
  writeFileSync(join(data, 's_chat.go'), '')
  await sleep(1000)

  let newShell = 0
  const after = await launch(data, { OYAKATA_HOST_AS_INSTALLED: '1', OYAKATA_KEEP_SESSIONS: '' })
  const { page } = after
  try {
    await until(async () => /BEFORE=/.test(await shellText(page)))
    check('the app of the new version goes on with that host', hostOf(data) === oldHost && alive(oldHost), `${hostOf(data)}, was ${oldHost}`)
    check('and says so in its log', / info A session host of an earlier version runs on, with 3 terminals/.test(read(data, 'logs', 'main.log')))
    await shellRun(page, selfLine('AFTER', ''))
    let self = null
    await until(async () => !!(self = pidIn(await shellText(page), 'AFTER')))
    check('the terminal is the same one, with what was set in it', Number(self?.[1]) === oldShell && self?.[2] === 'kept', `${self?.[1]} ${self?.[2]}, was ${oldShell}`)
    check('no agent was started again', count(read(data, 's_agent.starts'), '\n') === 1 && count(read(data, 's_chat.starts'), '\n') === 1)

    check('an agent at work still shows as working', await until(async () => (await rowText(page, 'Agent')).includes('Working')), await rowText(page, 'Agent'))
    check('a turn that ended while no app was there shows as done', await until(async () => (await rowText(page, 'Chat')).includes('Done')), await rowText(page, 'Chat'))
    const whole = ['First question', 'Answer to: First question', 'Second question, wait for it', 'Answer to: Second question, wait for it']
    await until(async () => (await chatText(page)).includes(whole[3]))
    let shown = await chatText(page)
    check('the conversation is whole, what was said meanwhile too', whole.every((part) => shown.includes(part)), shown.slice(0, 300))
    check('and nothing in it is there twice', count(shown, 'Answer to: First question') === 1 && count(shown, 'Answer to: Second question') === 1, shown.slice(0, 300))

    cue('s_agent', 'ask')
    let pending = []
    check('a permission prompt reaches the app', await until(async () => (pending = await page.evaluate(() => window.oyakata.pendingApprovals())).length === 1), JSON.stringify(pending).slice(0, 200))
    await page.evaluate((id) => window.oyakata.answerApproval(id, { behavior: 'allow' }), pending[0]?.id)
    check('and its answer comes back to the agent', await until(() => read(data, 's_agent.allowed').includes('allow')), read(data, 's_agent.allowed').slice(0, 200))
    cue('s_agent', 'stop')
    check('the agent’s turn ends on the screen too', await until(async () => (await rowText(page, 'Agent')).includes('Done')), await rowText(page, 'Agent'))

    const sent = await send('Chat', 'Third question, from the agent')
    check('a message between the sessions goes in', sent.ok === true, JSON.stringify(sent))
    await until(async () => (await chatText(page)).includes('Answer to: Third question'))
    await say(page, 'Fourth question')
    await until(async () => (await chatText(page)).includes('Answer to: Fourth question'))
    const got = read(data, 's_chat.got')
    check('each message reached the chat once, in order', ['First', 'Second', 'Third', 'Fourth'].every((n) => count(got, `${n} question`) === 1) && got.indexOf('Third') < got.indexOf('Fourth'), got.slice(0, 400))
    shown = await chatText(page)
    check('and each answer shows once', ['First', 'Second', 'Third', 'Fourth'].every((n) => count(shown, `Answer to: ${n} question`) === 1), shown.slice(0, 600))

    const started = await page.evaluate(() => document.querySelectorAll('.sidebar .session').length)
    const said = await fetch(read(data, 's_agent.url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_agent', cwd: join(data, 'work'), args: ['session', 'new', '--agent', 'claude', '--name', 'Started after'] }) }).then((r) => r.json(), (e) => ({ message: String(e) }))
    const newOnes = () => readdirSync(data).filter((name) => name.endsWith('.starts') && !/^s_(agent|chat)\./.test(name))
    check('a session started after the update runs on that host too', (await until(() => newOnes().length === 1)) && hostOf(data) === oldHost, `${JSON.stringify(said)} ${started} ${newOnes()}`)
    newShell = Number(read(data, newOnes()[0] ?? '-').trim())
    check('the files the host runs from are all kept', itsFiles.includes('node-pty') && hostFiles() === itsFiles, `${hostFiles().split('\n').length} of ${itsFiles.split('\n').length}`)
  } finally {
    await quit(after)
  }
  check('quitting completely ends that host, with all it ran', await until(() => !alive(oldHost) && !alive(oldShell) && !(newShell && alive(newShell))), `host ${alive(oldHost)} shell ${alive(oldShell)} new ${newShell}`)
  for (const pid of [oldHost, oldShell, newShell]) endPid(pid)
}

// --- That host ended from outside: the log tells what the app saw, though such a host says nothing of itself
{
  const data = newData([{ id: 's_shell', vendor: 'shell', title: 'Shell' }], { kind: 'pane', id: 'p_0', sessionId: 's_shell' })
  const lost = () => read(data, 'logs', 'main.log').split('\n').filter((line) => line.includes('The session host stopped on its own'))
  let host = 0
  const before = await launch(data, { OYAKATA_HOST_SCRIPT: oldScript, OYAKATA_HOST_FINGERPRINT: mark })
  try {
    await until(async () => /\S/.test(await shellText(before.page)))
    host = hostOf(data)
  } finally {
    await quit(before)
  }
  const after = await launch(data, { OYAKATA_HOST_AS_INSTALLED: '1', OYAKATA_KEEP_SESSIONS: '' })
  try {
    check('the app goes on with the earlier host again', (await until(() => / info A session host of an earlier version runs on, with 1 terminals/.test(read(data, 'logs', 'main.log')))) && host > 0 && hostOf(data) === host, `${hostOf(data)}, was ${host}`)
    await until(async () => /\S/.test(await shellText(after.page)))
    if (host) process.kill(host, 'SIGKILL')
    check('the log says that it went', await until(() => lost().length === 1), lost().join('\n'))
    const line = lost()[0] ?? ''
    check('that such a host does not say why, and what it ran', line.includes('why is not known (a host of an earlier version does not say); it ran 1 programs'), line)
    check('and nothing the app cannot know of it', !!line && !/exit code|it used|runs on|undefined|NaN/.test(line), line)
  } finally {
    await quit(after)
  }
  endPid(host)
}

// --- A message to a chat still at its turn that no window has taken up ----------------------------
{
  const data = newData([{ id: 's_agent', vendor: 'claude', title: 'Agent' }, { id: 's_chat', vendor: 'claude', title: 'Chat', view: 'chat', chatOnly: true }], panes('s_agent', 's_chat'))
  const got = () => read(data, 's_chat.got')
  const send = (message) =>
    fetch(read(data, 's_agent.url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_agent', cwd: join(data, 'work'), args: ['session', 'send', '--to', 'Chat', '--message', message] }) }).then(
      (r) => r.json(),
      (e) => ({ ok: false, message: String(e) }),
    )
  let host = 0
  const before = await launch(data)
  try {
    await until(() => read(data, 's_agent.url') !== '' && read(data, 's_chat.starts') !== '')
    const box = before.page.locator('.composer textarea').last()
    await box.fill('A long question, wait for it')
    await box.press('Enter')
    await until(() => got().includes('A long question'))
    await until(async () => (await rowText(before.page, 'Chat')).includes('Working'))
    host = hostOf(data)
  } finally {
    await quit(before)
  }
  // Behind the others as the app opens again: nothing shows it, so no window takes it up.
  const state = JSON.parse(read(data, 'state.json'))
  for (const w of state.workbenches) w.layout = { kind: 'pane', id: 'p_0', sessionId: 's_agent' }
  writeFileSync(join(data, 'state.json'), JSON.stringify(state))
  const after = await launch(data, { OYAKATA_KEEP_SESSIONS: '' })
  try {
    check('a chat not shown goes on with its turn after a restart', (await until(async () => (await rowText(after.page, 'Chat')).includes('Working'))) && hostOf(data) === host, `host ${hostOf(data)}, was ${host}`)
    const one = await send('One, sent meanwhile')
    const two = await send('Two, sent meanwhile')
    check('messages sent to it go into that turn', await until(() => got().includes('Two, sent meanwhile'), 40_000), JSON.stringify([one, two]))
    check('the turn was still going on then', !existsSync(join(data, 's_chat.go')) && (await rowText(after.page, 'Chat')).includes('Working'))
    writeFileSync(join(data, 's_chat.go'), '')
    check('its turns end', await until(async () => (await rowText(after.page, 'Chat')).includes('Done')), await rowText(after.page, 'Chat'))
    await sleep(1000)
    check('each went in once, in order', count(got(), 'One, sent') === 1 && count(got(), 'Two, sent') === 1 && got().indexOf('One, sent') < got().indexOf('Two, sent'), got().slice(0, 600))
    check('and the chat was not started again', count(read(data, 's_chat.starts'), '\n') === 1)
  } finally {
    await quit(after)
  }
  await until(() => !alive(host))
  endPid(host)
}

// --- The same of Codex chats: one no window has taken up, and one shown ---------------------------
{
  const chats = [['s_behind', 'Behind'], ['s_shown', 'Shown']]
  const data = newData(
    [{ id: 's_agent', vendor: 'claude', title: 'Agent' }, ...chats.map(([id, title]) => ({ id, vendor: 'codex', title, view: 'chat', chatOnly: true }))],
    panes('s_agent', 's_behind', 's_shown'),
  )
  const trusted = { OYAKATA_TRUST_ALL_FOLDERS: '1' }
  const got = (id) => read(data, `${id}.got`)
  const send = (to, message) =>
    fetch(read(data, 's_agent.url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_agent', cwd: join(data, 'work'), args: ['session', 'send', '--to', to, '--message', message] }) }).then(
      (r) => r.json(),
      (e) => ({ ok: false, message: String(e) }),
    )
  let host = 0
  const before = await launch(data, trusted)
  try {
    await until(() => read(data, 's_agent.url') !== '' && chats.every(([id]) => read(data, `${id}.starts`) !== ''), 40_000)
    for (const [i, [id, title]] of chats.entries()) {
      const box = before.page.locator('.composer textarea').nth(i)
      await box.fill('A long question, wait for it')
      await box.press('Enter')
      await until(() => got(id).includes('A long question'))
      await until(async () => (await rowText(before.page, title)).includes('Working'))
    }
    host = hostOf(data)
    // Their conversations are saved, to be taken up by.
    await until(() => chats.every(([id]) => JSON.parse(read(data, 'state.json')).sessions.find((s) => s.id === id)?.vendorSessionId))
  } finally {
    await quit(before)
  }
  const state = JSON.parse(read(data, 'state.json'))
  for (const w of state.workbenches) w.layout = panes('s_agent', 's_shown')
  writeFileSync(join(data, 'state.json'), JSON.stringify(state))
  const after = await launch(data, { ...trusted, OYAKATA_KEEP_SESSIONS: '' })
  try {
    for (const [id, title] of chats) {
      const name = id === 's_shown' ? 'a Codex chat that is shown' : 'a Codex chat no window shows'
      check(`${name} goes on with its turn after a restart`, (await until(async () => (await rowText(after.page, title)).includes('Working'))) && hostOf(data) === host, `host ${hostOf(data)}, was ${host}`)
      // Three at most in a minute from one session.
      const words = id === 's_shown' ? ['Two, sent meanwhile'] : ['One, sent meanwhile', 'Two, sent meanwhile']
      const said = []
      for (const text of words) said.push(await send(title, text))
      check(`messages sent to ${name} go into that turn`, await until(() => got(id).includes('Two, sent meanwhile'), 40_000), JSON.stringify(said))
      check('its turn was still going on then', !existsSync(join(data, `${id}.go`)) && (await rowText(after.page, title)).includes('Working'))
      if (id === 's_shown') {
        const box = after.page.locator('.composer textarea').last()
        await box.fill('Join in by hand')
        await box.press('Enter')
        check('what is typed in the chat goes into that turn too', await until(() => got(id).includes('into the turn: Join in by hand')), got(id))
        await box.fill('Please refuse this')
        await box.press('Enter')
        await sleep(1500)
      }
      writeFileSync(join(data, `${id}.go`), '')
      check('its turns end', await until(async () => (await rowText(after.page, title)).includes('Done')), await rowText(after.page, title))
      await sleep(1000)
      const places = words.map((text) => got(id).indexOf(text))
      check('each went in once, in order, and into that turn', words.every((text) => count(got(id), text) === 1) && places.every((at, i) => at > (places[i - 1] ?? 0)) && got(id).split('\n').findLastIndex((line) => line.startsWith('turn: ')) === (id === 's_shown' ? got(id).split('\n').findIndex((line) => line.includes('refuse')) : 0), got(id).slice(0, 1200))
      if (id === 's_shown') check('one the turn refuses starts the next, once', count(got(id), 'Please refuse this') === 1 && got(id).includes('\nturn: Please refuse this'), got(id).slice(0, 1200))
      check('and the chat was not started again', count(read(data, `${id}.starts`), '\n') === 1)
    }
  } finally {
    await quit(after)
  }
  await until(() => !alive(host))
  endPid(host)
}

// --- A host whose number is too low ---------------------------------------------------------------
{
  const data = newData([{ id: 's_shell', vendor: 'shell', title: 'Shell' }, { id: 's_agent', vendor: 'claude', title: 'Agent' }], panes('s_shell', 's_agent'))
  const agents = () => read(data, 's_agent.starts').split('\n').filter(Boolean).map(Number)
  let oldHost = 0
  let newHost = 0
  const before = await launch(data, { OYAKATA_HOST_FINGERPRINT: 'eeeeeeeeeeeeeeee', OYAKATA_HOST_RENEWAL: '0' })
  try {
    await until(() => (oldHost = hostOf(data)) > 0 && agents().length === 1)
  } finally {
    await quit(before)
  }
  const [oldAgent] = agents()
  const after = await launch(data, { OYAKATA_HOST_AS_INSTALLED: '1', OYAKATA_KEEP_SESSIONS: '' })
  try {
    check('a host whose number is too low is replaced, with what it ran', await until(() => oldHost > 0 && !alive(oldHost) && !alive(oldAgent)), `host ${oldHost} agent ${oldAgent}`)
    check('its sessions start again on the new one', await until(() => (newHost = hostOf(data)) > 0 && newHost !== oldHost && agents().length === 2), `host ${newHost} agents ${agents()}`)
    check('and the log says why', /Replaced a session host of other code, as its sessions cannot go on with this version/.test(read(data, 'logs', 'main.log')))
  } finally {
    await quit(after)
  }
  for (const pid of [oldHost, newHost, ...agents()]) endPid(pid)
}

console.log(failed ? `${failed} failed` : 'host-runs-on: ok')
process.exit(failed ? 1 : 0)
