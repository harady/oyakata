// End-to-end check that what was chosen for a Codex chat's next turn (its model, effort and
// permission) is what that turn runs with when the app restarts in between and the chat runs on in
// the session host (an update, or OYAKATA_KEEP_SESSIONS=1): the app that takes the chat up says so
// beside the chips and gives it with the next message, once; also when Codex refused to start a turn
// with it before the restart. A permission an administrator does not allow does not come back with it. Hidden like layout.e2e.mjs; no real
// agent is started: the Codex command is a stand-in.
//
//   pnpm build && node e2e/codex-next-turn-restart.e2e.mjs

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'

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


const THREAD = '0a0b0c0d-1111-7222-8333-944455566691'
const data = tempFolder()
for (const dir of ['work', 'extra', 'codex-home']) mkdirSync(join(data, dir))
const model = (slug, name, priority) => ({ slug, display_name: name, visibility: 'list', priority, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }], default_reasoning_level: 'medium', service_tiers: [] })
const models = [model('plain-model', 'Plain Model', 0), model('quick-model', 'Quick Model', 1)]
// A turn "slow" goes on until the file finish is there.
writeFileSync(join(data, 'codex-stand-in.mjs'), `import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.includes('app-server')) appendFileSync(join(process.env.OYAKATA_E2E_DIR, 'agents.pid'), process.pid + '\\n')
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: ${JSON.stringify(models)} })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const data = process.env.OYAKATA_E2E_DIR
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-12-24T09-00-00-${THREAD}.jsonl')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const record = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
const threadId = '${THREAD}'
let turn = null
let n = 0
const finish = () => {
  const id = turn
  turn = null
  out({ method: 'item/completed', params: { threadId, turnId: id, item: { type: 'agentMessage', id: 'm-' + id, text: 'Finished ' + id, phase: 'final_answer' } } })
  record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text: 'Finished ' + id }] })
  record('event_msg', { type: 'task_complete', turn_id: id })
  out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(join(data, 'sent.log'), JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      record('session_meta', { id: threadId, cwd: m.params.cwd })
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: turn ? 'active' : 'idle' } } } })
    else if (m.method === 'turn/start') {
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      if (text === 'refused') {
        out({ id: m.id, error: { code: -32000, message: 'Not now' } })
        continue
      }
      turn = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      record('event_msg', { type: 'task_started', turn_id: turn })
      record('response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] })
      if (text !== 'slow') setTimeout(finish, 50)
      else {
        const waits = setInterval(() => {
          if (!existsSync(join(data, 'finish'))) return
          clearInterval(waits)
          finish()
        }, 50)
      }
    } else if (m.method === 'config/read') out({ id: m.id, result: { config: {}, layers: [{ name: { type: 'user' }, config: { sandbox_workspace_write: { writable_roots: [], network_access: true } } }] } })
    else if (m.method === 'configRequirements/read') out({ id: m.id, result: { requirements: existsSync(join(data, 'requirements.json')) ? { allowedSandboxModes: ['read-only', 'workspace-write'] } : null } })
    else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), addedFolders: [join(data, 'extra')], createdAt: 1, launch: { model: 'plain-model', effort: 'medium' } }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${join(data, 'codex-stand-in.mjs')}"` : `node '${join(data, 'codex-stand-in.mjs')}'` }, trustedFolders: [join(data, 'work'), join(data, 'extra')] },
}))
const sent = () => read(data, 'sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const turnOf = (text) => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === text))?.params
const say = async (page, text) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled())
  await box.fill(text)
  await box.press('Enter')
}
const notes = async (page) => (await page.locator('.pane .chip-note').allInnerTexts()).map((s) => s.trim())
const pick = async (page, chip, name) => {
  await page.locator(`.pane .${chip}`).click()
  await page.locator('.options-menu .menu-item', { hasText: name }).first().click({ timeout: 30_000 })
}

let host = 0
const before = await launch(data, { OYAKATA_KEEP_SESSIONS: '1' })
let after = null
let last = null
try {
  await say(before.page, 'slow')
  check('a turn is under way', await until(() => !!turnOf('slow')))
  host = JSON.parse(read(data, 'session-host.json')).pid
  await pick(before.page, 'model-chip', 'Quick Model')
  await pick(before.page, 'permission-chip', 'Read only')
  check('what is chosen meanwhile waits for the next turn', await until(async () => (await notes(before.page)).length === 2), JSON.stringify(await notes(before.page)))
  const said = await notes(before.page)
  check('and is kept with the session', await until(() => {
    const [session] = JSON.parse(read(data, 'state.json')).sessions
    return session.launch.permission === 'read-only' && session.codexNextTurn?.turn.model === 'quick-model'
  }))
  // One an administrator does not allow is taken back, also from what is kept: the restart below does not bring it back.
  writeFileSync(join(data, 'requirements.json'), '')
  const asked = () => sent().filter((m) => m.method === 'configRequirements/read').length
  const askedBefore = asked()
  await pick(before.page, 'permission-chip', 'Full access')
  await until(() => asked() > askedBefore)
  const keptWith = () => {
    const [session] = JSON.parse(read(data, 'state.json')).sessions
    return [session.launch.permission, session.codexNextTurn?.turn.sandboxPolicy?.type, session.codexNextTurn?.turn.model].join()
  }
  await sleep(1500)
  check('a permission that is refused leaves the one before it kept', await until(() => keptWith() === 'read-only,readOnly,quick-model'), keptWith())
  check('and shown', JSON.stringify(await notes(before.page)) === JSON.stringify(said), JSON.stringify(await notes(before.page)))
  await quit(before)

  after = await launch(data, { OYAKATA_KEEP_SESSIONS: '1' })
  check('after a restart, the chat still says so', await until(async () => JSON.stringify(await notes(after.page)) === JSON.stringify(said)), JSON.stringify({ said, now: await notes(after.page) }))
  check('and was not started again', sent().filter((m) => /^thread\/(?:start|resume)$/.test(m.method)).length === 1)
  writeFileSync(join(data, 'finish'), '')
  await until(async () => (await after.page.locator('.composer .stop').count()) === 0)
  await say(after.page, 'after')
  await until(() => !!turnOf('after'))
  check('the next turn runs with the model chosen', turnOf('after')?.model === 'quick-model', JSON.stringify(turnOf('after')))
  check('and in the permission chosen', turnOf('after')?.sandboxPolicy?.type === 'readOnly', JSON.stringify(turnOf('after')))
  check('without the network, which the settings allow only for a sandbox that writes', !('networkAccess' in (turnOf('after')?.sandboxPolicy ?? {})), JSON.stringify(turnOf('after')))
  check('then nothing waits any more', await until(async () => (await notes(after.page)).length === 0), JSON.stringify(await notes(after.page)))
  check('nor is anything kept', await until(() => !('codexNextTurn' in JSON.parse(read(data, 'state.json')).sessions[0])))
  // Its answer says that the turn is over: a message sent before that goes into it.
  await until(async () => (await after.page.locator('.pane').first().innerText()).includes('Finished turn-2'))
  await say(after.page, 'later')
  check('and the turn after it is given nothing again', await until(() => !!turnOf('later')) && !('model' in turnOf('later')) && !('sandboxPolicy' in turnOf('later')), JSON.stringify(turnOf('later')))

  await until(async () => (await after.page.locator('.pane').first().innerText()).includes('Finished turn-3'))
  await pick(after.page, 'permission-chip', 'Workspace')
  const kept = () => JSON.parse(read(data, 'state.json')).sessions[0].codexNextTurn?.turn.sandboxPolicy
  await until(() => kept()?.type === 'workspaceWrite')
  await say(after.page, 'refused')
  await until(() => !!turnOf('refused'))
  check('a turn is asked for with the permission chosen and the folder added', turnOf('refused')?.sandboxPolicy?.writableRoots?.includes(join(data, 'extra')), JSON.stringify(turnOf('refused')))
  check('and with the network access the user\'s own settings allow', turnOf('refused')?.sandboxPolicy?.networkAccess === true, JSON.stringify(turnOf('refused')))
  await sleep(1500)
  check('refused, it waits as it was chosen', JSON.stringify(kept()) === JSON.stringify({ type: 'workspaceWrite' }), JSON.stringify(kept()))
  await quit(after)
  last = await launch(data, { OYAKATA_KEEP_SESSIONS: '1' })
  check('after another restart, the chat still says so', await until(async () => (await notes(last.page)).length === 1), JSON.stringify(await notes(last.page)))
  await say(last.page, 'again')
  await until(() => !!turnOf('again'))
  check('and the next turn runs in it, with the folder and the network access', turnOf('again')?.sandboxPolicy?.networkAccess === true && turnOf('again')?.sandboxPolicy?.type === 'workspaceWrite' && turnOf('again').sandboxPolicy.writableRoots?.includes(join(data, 'extra')), JSON.stringify(turnOf('again')))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  const open = last ?? after
  if (open) await open.page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(1500)
  for (const pid of [before.proc.pid, after?.proc.pid, last?.proc.pid, host]) if (pid && alive(pid)) process.kill(pid)
  // The host's agents end as their input closes, a moment after it: still running later, they are told of.
  await until(() => read(data, 'agents.pid').split('\n').filter(Boolean).every((pid) => !alive(Number(pid))), 10_000)
}
process.exit(failed ? 1 : 0)
