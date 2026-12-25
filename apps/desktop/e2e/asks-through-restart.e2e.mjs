// End-to-end check of what a chat asks while the app restarts and its sessions run on (an update, or
// OYAKATA_KEEP_SESSIONS=1), for a Claude Code chat and a Codex one: a permission prompt open as the
// app goes, and one asked while no app is there, are both shown again by the app that takes the
// chat up, and each answer reaches the agent once. One answered before the app went is not asked
// again, and the agent is never told that nobody answered. A chat its usage limit stopped is still
// said to be at its limit, and one that asks keeps the time it asked.
//
//   pnpm build && node e2e/asks-through-restart.e2e.mjs
//
// No real agent is started: the commands are stand-ins. Claude Code's says what it still waits for
// when asked again (its answer to `initialize`), as Claude Code 2.1.351 does; Codex's app-server
// says when each request is settled (`serverRequest/resolved`), as Codex does. Runs hidden like
// layout.e2e.mjs.

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, giveCue, rootArgs, tempFolder } from './testData.mjs'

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

/**
 * The stand-in for Claude Code in its stream mode. "ask <name>" asks to write <name>.txt; a cue file
 * asks for another one in the same turn. Each answer it gets is noted; the turn ends once nothing
 * is left to answer. Asked `initialize` again, it names what it still waits for.
 */
const standIn = `import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const at = (name) => join(process.env.OYAKATA_E2E_DIR, process.env.OYAKATA_SESSION_ID + '.' + name)
appendFileSync(at('starts'), process.pid + '\\n')
const id = 'stand-in'
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const open = new Map()
const ask = (name) => {
  const request = { type: 'control_request', request_id: name, request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: name + '.txt', content: name }, tool_use_id: 'toolu_' + name } }
  open.set(name, request)
  out(request)
}
setInterval(() => {
  if (!existsSync(at('cue'))) return
  const name = readFileSync(at('cue'), 'utf8').trim()
  rmSync(at('cue'))
  ask(name)
}, 100)
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request' && m.request.subtype === 'set_model') {
      appendFileSync(at('models'), (m.request.model ?? 'none') + '\\n')
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { model: m.request.model } } })
      continue
    }
    if (m.type === 'control_request') {
      const again = m.request.subtype === 'initialize' ? { pending_permission_requests: [...open.values()], pending_user_dialog_requests: [] } : {}
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : m.request.subtype === 'get_context_usage' ? { model: 'stand-in', totalTokens: 50000, maxTokens: 200000, rawMaxTokens: 200000, categories: [{ name: 'Messages', tokens: 50000 }] } : {}, ...again } })
    }
    if (m.type === 'control_response') {
      const r = m.response
      appendFileSync(at('answers'), r.request_id + ' ' + r.response?.behavior + ' ' + (r.response?.message ?? '') + '\\n')
      if (!open.delete(r.request_id) || open.size) continue
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + r.request_id, model: 'stand-in', role: 'assistant', usage: { input_tokens: 50000, output_tokens: 10 }, content: [{ type: 'text', text: 'Done with ' + r.request_id }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
    if (m.type === 'user') {
      const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      if (text.startsWith('ask ')) ask(text.slice(4).trim())
      if (text === 'reach the limit') {
        const resetsAt = Math.floor(Date.now() / 1000) + 3600
        out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt, unifiedWindows: { five_hour: { status: 'rejected', utilization: 1, resetsAt } } } })
        // Said as its request is refused, a moment before the turn ends.
        setTimeout(() => out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' }), 300)
      }
    }
  }
})
`

/**
 * The stand-in for Codex's app-server. A turn "ask <name>" asks to run a command; a cue file asks
 * another in the same turn. Each answer is noted and said to be settled; the turn ends once nothing
 * is left to answer.
 */
const codexStandIn = `import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') {
  console.log('Logged in using ChatGPT')
  process.exit(0)
}
if (!args.includes('app-server')) process.exit(0)
// The app's usage reader starts one too, with no session.
const at = (name) => join(process.env.OYAKATA_E2E_DIR, (process.env.OYAKATA_SESSION_ID ?? 'usage') + '.' + name)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const thread = 'thread-1'
let turn = null
const open = new Set()
const ask = (id) => {
  open.add(id)
  out({ method: 'item/commandExecution/requestApproval', id, params: { threadId: thread, turnId: turn, itemId: 'cmd-' + id, command: 'echo ' + id, reason: 'Check ' + id } })
}
setInterval(() => {
  if (!existsSync(at('cue'))) return
  const name = readFileSync(at('cue'), 'utf8').trim()
  rmSync(at('cue'))
  ask(name)
}, 100)
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: thread, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: turn ? 'active' : 'idle' } } } })
    else if (m.method === 'turn/start') {
      turn = 'turn-' + Date.now()
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId: thread, turn: { id: turn, status: 'inProgress' } } })
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      if (text.startsWith('ask ')) ask(text.slice(4).trim())
    } else if (m.method !== undefined && m.id !== undefined) out({ id: m.id, result: {} })
    else if (m.id !== undefined && open.delete(m.id)) {
      appendFileSync(at('answers'), m.id + ' ' + m.result?.decision + '\\n')
      out({ method: 'serverRequest/resolved', params: { threadId: thread, requestId: m.id } })
      if (open.size || !turn) continue
      out({ method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status: 'completed', error: null } } })
      turn = null
    }
  }
})
`

const data = tempFolder()
for (const dir of ['work', 'claude-home', 'codex-home']) mkdirSync(join(data, dir))
writeFileSync(join(data, 'stand-in.mjs'), standIn)
// Its default is another model than the one the chat runs, which nobody chose in the app.
writeFileSync(join(data, 'claude-home', 'settings.json'), JSON.stringify({ model: 'default-model' }))
writeFileSync(join(data, 'codex-stand-in.mjs'), codexStandIn)
writeFileSync(
  join(data, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_chat', vendor: 'claude', title: 'Claude chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1 },
      { id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 2 },
      { id: 's_limit', vendor: 'claude', title: 'Limited chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 3 },
    ],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.34, 0.33, 0.33], children: [{ kind: 'pane', id: 'p_0', sessionId: 's_chat' }, { kind: 'pane', id: 'p_1', sessionId: 's_codex' }, { kind: 'pane', id: 'p_2', sessionId: 's_limit' }] },
      },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'`, codex: `node '${join(data, 'codex-stand-in.mjs')}'` } },
  }),
)
const answersOf = (id) => () => read(data, `${id}.answers`).split('\n').filter(Boolean)
const answers = answersOf('s_chat')
const codexAnswers = answersOf('s_codex')
const hostOf = () => {
  try {
    return JSON.parse(read(data, 'session-host.json')).pid
  } catch {
    return 0
  }
}
const say = async (page, text, pane = 0) => {
  const box = page.locator('.pane').nth(pane).locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}
const contextOf = (page) => page.locator('.pane').first().locator('.context-chip').innerText({ timeout: 1000 }).catch(() => 'none')
const modelOf = (page) => page.locator('.pane').first().locator('.model-chip').innerText({ timeout: 1000 }).catch(() => 'none')
const shown = (page) => page.evaluate(async () => (await window.oyakata.pendingApprovals()).map((r) => r.detail + ' ' + r.summary))
const answer = async (page, file, behavior) => {
  const [request] = (await page.evaluate(() => window.oyakata.pendingApprovals())).filter((r) => `${r.detail} ${r.summary}`.includes(file))
  return !!request && (await page.evaluate(([id, behavior]) => window.oyakata.answerApproval(id, { behavior }), [request.id, behavior]))
}

const limitRow = (page) => page.locator('.sidebar .session', { hasText: 'Limited chat' }).innerText()
const savedState = () => JSON.parse(read(data, 'state.json'))
const savedTime = () => savedState().sessions.find((s) => s.id === 's_chat').lastActiveAt

let host = 0
const before = await launch(data, { OYAKATA_KEEP_SESSIONS: '1', OYAKATA_TEST_LINGER_MS: '1500' })
try {
  await until(() => read(data, 's_chat.starts') !== '')
  await say(before.page, 'ask one')
  check('a permission prompt shows', await until(async () => (await shown(before.page)).some((s) => s.includes('one.txt'))))
  check('and its answer reaches the agent', (await answer(before.page, 'one.txt', 'allow')) && (await until(() => answers().length === 1)), answers().join(' | '))
  await say(before.page, 'ask two')
  check('another one shows, and is left open', await until(async () => (await shown(before.page)).some((s) => s.includes('two.txt'))))
  await say(before.page, 'ask cx-one', 1)
  check('Codex: a permission prompt shows', await until(async () => (await shown(before.page)).some((s) => s.includes('echo cx-one'))), JSON.stringify(await shown(before.page)))
  check('and its answer reaches the agent', (await answer(before.page, 'echo cx-one', 'allow')) && (await until(() => codexAnswers().length === 1)), codexAnswers().join(' | '))
  await until(async () => !(await shown(before.page)).some((s) => s.includes('cx-one')))
  await say(before.page, 'ask cx-two', 1)
  check('another one shows, and is left open', await until(async () => (await shown(before.page)).some((s) => s.includes('echo cx-two'))))
  check('the context ring of the Claude chat says how full it is', await until(async () => (await contextOf(before.page)).includes('25%')), await contextOf(before.page))
  check('and its model chip names the model it runs', await until(async () => (await modelOf(before.page)).includes('stand-in')), await modelOf(before.page))
  await say(before.page, 'reach the limit', 2)
  check('a chat its usage limit stopped says so', await until(async () => (await limitRow(before.page)).includes('Limit reached')), JSON.stringify(await limitRow(before.page)))
  host = hostOf()
} finally {
  await quit(before)
}
// The settings the running session was started with stay (its status line runs a script there).
const hooks = join(data, 'session-hooks', 's_chat')
check('the settings of a session left running stay', existsSync(join(hooks, 'claude-settings.json')))
// An earlier version took them away as it left: the app taking the session up writes them again.
rmSync(hooks, { recursive: true, force: true })
// The Claude chat has been asking for three days.
const askedAt = Date.now() - 3 * 86_400_000
const saved = savedState()
saved.sessions.find((s) => s.id === 's_chat').lastActiveAt = askedAt
writeFileSync(join(data, 'state.json'), JSON.stringify(saved))
// With no app there, the agents ask once more.
giveCue(join(data, 's_chat.cue'), 'three')
giveCue(join(data, 's_codex.cue'), 'cx-three')
await sleep(1000)
check('as the app goes, the agents are told nothing of what they still wait for', answers().length === 1 && codexAnswers().length === 1, `${answers()} ${codexAnswers()}`)

const after = await launch(data)
const { page } = after
try {
  check('the new app goes on with the same host', (await until(() => hostOf() === host)) && alive(host), `${hostOf()}, was ${host}`)
  check('settings taken away are written again', await until(() => existsSync(join(hooks, 'claude-settings.json'))))
  check('the context ring still says it, before any new reply', await until(async () => (await contextOf(page)).includes('25%'), 8000), await contextOf(page))
  check('and the model chip still names it', await until(async () => (await modelOf(page)).includes('stand-in'), 8000), await modelOf(page))
  check('the prompt left open shows again', await until(async () => (await shown(page)).some((s) => s.includes('two.txt'))), JSON.stringify(await shown(page)))
  check('and the one answered before does not', !(await shown(page)).some((s) => s.includes('one.txt')))
  check('the chat its usage limit stopped still says so', await until(async () => (await limitRow(page)).includes('Limit reached')), JSON.stringify(await limitRow(page)))
  await sleep(1500)
  check('and goes on saying so', (await limitRow(page)).includes('Limit reached'), JSON.stringify(await limitRow(page)))
  check('the chat that asks keeps the time it asked', savedTime() === askedAt, `${new Date(savedTime()).toISOString()}, was ${new Date(askedAt).toISOString()}`)
  check('it shows in the chat too', await until(() => page.locator('.composer .approval').filter({ hasText: 'two.txt' }).isVisible()))
  check('answered, it reaches the agent once', (await answer(page, 'two.txt', 'allow')) && (await until(() => answers().length === 2)) && answers()[1].startsWith('two allow'), answers().join(' | '))
  check('the one asked while no app was there shows next', await until(async () => (await shown(page)).some((s) => s.includes('three.txt'))), JSON.stringify(await shown(page)))
  check('and its answer reaches the agent', (await answer(page, 'three.txt', 'deny')) && (await until(() => answers().length === 3)) && answers()[2].startsWith('three deny'), answers().join(' | '))
  const row = () => page.locator('.sidebar .session', { hasText: 'Claude chat' }).innerText()
  check('answered and at work again, its time is now', await until(() => savedTime() > askedAt + 86_400_000), String(savedTime()))
  check('the turn ends, nothing left to answer', (await until(async () => (await row()).includes('Done'))) && !(await shown(page)).some((s) => s.includes('.txt')), JSON.stringify(await row()))
  await sleep(500)
  check('each was answered once, none as unanswered', answers().length === 3 && !answers().some((a) => a.includes('Nobody answered')), answers().join(' | '))

  const chip = page.locator('.pane').first().locator('.model-chip')
  const checked = () => page.locator('.options-menu').first().locator('[role="menuitemradio"][aria-checked="true"]').first().innerText()
  await chip.click()
  check('the model menu checks the model it runs, not the default', await until(async () => (await checked()).includes('stand-in'), 8000), await checked().catch(() => 'none'))
  await page.locator('.options-menu').first().getByRole('menuitemradio', { name: /^Default \(/ }).click()
  check('picking the default asks for that model by name', await until(() => read(data, 's_chat.models').trim() === 'default-model', 8000), read(data, 's_chat.models'))
  check('and the chip names it', await until(async () => (await chip.innerText()).includes('default-model'), 8000), await chip.innerText())
  await chip.click()
  check('and the menu checks it', await until(async () => (await checked()).includes('default-model'), 8000), await checked().catch(() => 'none'))
  await page.keyboard.press('Escape')

  check('Codex: the prompt left open shows again', await until(async () => (await shown(page)).some((s) => s.includes('echo cx-two'))), JSON.stringify(await shown(page)))
  check('and the one answered before does not', !(await shown(page)).some((s) => s.includes('echo cx-one')))
  check('answered, it reaches the agent once', (await answer(page, 'echo cx-two', 'allow')) && (await until(() => codexAnswers().length === 2)) && codexAnswers()[1].startsWith('cx-two accept'), codexAnswers().join(' | '))
  check('the one asked while no app was there shows next', await until(async () => (await shown(page)).some((s) => s.includes('echo cx-three'))), JSON.stringify(await shown(page)))
  check('and its answer reaches the agent', (await answer(page, 'echo cx-three', 'deny')) && (await until(() => codexAnswers().length === 3)) && codexAnswers()[2].startsWith('cx-three decline'), codexAnswers().join(' | '))
  const codexRow = () => page.locator('.sidebar .session', { hasText: 'Codex chat' }).innerText()
  check('the turn ends, nothing left to answer', (await until(async () => (await codexRow()).includes('Done'))) && !(await shown(page)).some((s) => s.includes('cx-')), JSON.stringify(await codexRow()))
  await sleep(500)
  check('each was answered once', codexAnswers().length === 3, codexAnswers().join(' | '))
} finally {
  await quit(after)
}
check('quitting completely ends the host', await until(() => !alive(host)))
if (alive(host)) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(host), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else process.kill(host, 'SIGKILL')
}

console.log(failed ? `${failed} failed` : 'asks-through-restart: ok')
process.exit(failed ? 1 : 0)
