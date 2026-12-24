// End-to-end check of what other sessions have to do with a chat that moves to a worktree: stopped
// only to start again there, it still hears of the session it watches, and the session watching it
// hears of its next turn, not that it stopped. So for Claude Code and for Codex, and for a move that
// fails and is undone. Hidden like layout.e2e.mjs. The move itself is checked in
// claude-work-location.e2e.mjs and codex-chat-only.e2e.mjs.
//
// No real agent is started: the stand-ins below answer each message, and write down what they are
// given and where each runs.
//
//   pnpm build && node e2e/move-keeps-watches.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const stateFile = join(userData, 'state.json')
const startsLog = join(userData, 'starts.log')
const givenLog = join(userData, 'given.log')
const codexHome = join(userData, 'codex-home')
// Codex opens the conversation in the wrong folder while the first is there, saying so once the second is.
const wrongFolder = join(userData, 'wrong-folder')
const sayFolder = join(userData, 'say-folder')

const local = join(userData, 'local')
const worktree = join(userData, 'worktree')
mkdirSync(local)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim()
writeFileSync(join(local, 'tracked.txt'), 'example\n')
git(local, 'init', '-b', 'main')
git(local, 'add', 'tracked.txt')
git(local, 'commit', '-m', 'Fixture')
git(local, 'worktree', 'add', '-b', 'feature', worktree)

// What both stand-ins share: the session each runs for, its address for the oyakata command, and
// 'slow …', a turn that lasts until a file of that name appears.
const shared = `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
const session = process.env.OYAKATA_SESSION_ID
const began = () => {
  writeFileSync(join(${JSON.stringify(userData)}, 'url-' + session), process.env.OYAKATA_CLI_URL ?? '')
  appendFileSync(${JSON.stringify(startsLog)}, JSON.stringify({ session, cwd: process.cwd() }) + '\\n')
}
const given = (text) => appendFileSync(${JSON.stringify(givenLog)}, JSON.stringify({ session, text }) + '\\n')
const worked = async (text) => {
  while (text.startsWith('slow ') && !existsSync(join(${JSON.stringify(userData)}, text))) await new Promise((r) => setTimeout(r, 50))
}
const lines = (take) => {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const line = rest.slice(0, i)
      rest = rest.slice(i + 1)
      take(JSON.parse(line))
    }
  }).on('end', () => process.exit(0))
}
`
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(
  fakeClaude,
  shared + `if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume')
began()
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
let last = null
const record = (o) => {
  const uuid = randomUUID()
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks
const hook = (name) => fetch(hooks[name][0].hooks[0].url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id }) }).catch(() => {})
const turn = async (m, text) => {
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  record({ type: 'user', message: { role: 'user', content: m.message.content } })
  await hook('UserPromptSubmit')
  await worked(text)
  const said = { id: 'msg_' + randomUUID(), role: 'assistant', content: [{ type: 'text', text: 'Got it: ' + text }] }
  record({ type: 'assistant', message: said })
  out({ type: 'assistant', parent_tool_use_id: null, message: { ...said, model: 'stand-in' } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await hook('Stop')
}
let turns = Promise.resolve()
lines((m) => {
  if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
  } else if (m.type === 'user') {
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    given(text)
    turns = turns.then(() => turn(m, text))
  }
})
`,
)
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(
  fakeCodex,
  shared + `if (args.join(' ') === 'login status') {
  console.log('Logged in using ChatGPT')
  process.exit(0)
}
if (!args.includes('app-server')) process.exit(0)
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '11', '30')
mkdirSync(dir, { recursive: true })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let threadId = randomUUID()
let turn = null
const record = (type, payload) => appendFileSync(join(dir, 'rollout-2026-11-30T09-00-00-' + threadId + '.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
lines(async (m) => {
  if (m.id === undefined || !m.method) return
  const answer = (result) => out({ id: m.id, result })
  if (m.method === 'initialize') answer({ userAgent: 'stand-in/0.172.0 (fixtures)' })
  else if (m.method === 'account/read') answer({ account: { type: 'chatgpt' } })
  else if (m.method === 'account/rateLimits/read') answer({ rateLimits: { limitId: 'codex', primary: null, secondary: null } })
  else if (m.method === 'thread/start' || m.method === 'thread/resume') {
    if (m.params.threadId) threadId = m.params.threadId
    if (session) began()
    const wrong = m.params.cwd === ${JSON.stringify(worktree)} && existsSync(${JSON.stringify(wrongFolder)})
    while (wrong && !existsSync(${JSON.stringify(sayFolder)})) await new Promise((r) => setTimeout(r, 50))
    answer({ thread: { id: threadId, cwd: wrong ? ${JSON.stringify(local)} : m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' })
  } else if (m.method === 'thread/read') answer({ thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: turn ? 'active' : 'idle' } } })
  else if (m.method === 'turn/start') {
    const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
    given(text)
    const id = (turn = randomUUID())
    answer({ turn: { id, status: 'inProgress' } })
    out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
    record('event_msg', { type: 'task_started', turn_id: id })
    record('response_item', { type: 'message', role: 'user', id: 'u-' + id, content: [{ type: 'input_text', text }] })
    await worked(text)
    record('response_item', { type: 'message', role: 'assistant', id: 'a-' + id, content: [{ type: 'output_text', text: 'Got it: ' + text }] })
    record('event_msg', { type: 'task_complete', turn_id: id })
    turn = null
    out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
  } else out({ id: m.id, error: { code: -32601, message: 'Not in this stand-in' } })
})
`,
)

// The repository is trusted in each agent's own record. Claude Code's is taken away before its chat
// moves: a worktree of a trusted repository is not asked about, and here the chat has to wait there.
const claudeRecord = join(userData, 'claude-config', '.claude.json')
mkdirSync(dirname(claudeRecord), { recursive: true })
const trustLocal = () => writeFileSync(claudeRecord, JSON.stringify({ projects: { [local.split('\\').join('/')]: { hasTrustDialogAccepted: true } } }))
trustLocal()
mkdirSync(codexHome, { recursive: true })
writeFileSync(join(codexHome, 'config.toml'), `[projects.'${local}']\ntrust_level = "trusted"\n`)

const chat = (id, vendor, title, n) => ({ id, vendor, cwd: local, title, createdAt: n, view: 'chat', chatOnly: true })
const quoted = (file) => (process.platform === 'win32' ? `node "${file}"` : `node '${file}'`)
writeFileSync(
  stateFile,
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [chat('s_claude', 'claude', 'Claude chat', 1), chat('s_codex', 'codex', 'Codex chat', 2), chat('s_lead', 'claude', 'Lead', 3), chat('s_worker', 'claude', 'Worker', 4)],
    workbenches: [{
      id: 'wb_main',
      name: 'Main',
      layout: {
        kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5],
        children: [
          { kind: 'pane', id: 'p_0', sessionId: 's_claude', tabs: ['s_claude', 's_codex'] },
          { kind: 'pane', id: 'p_1', sessionId: 's_lead', tabs: ['s_lead', 's_worker'] },
        ],
      },
    }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: quoted(fakeClaude), codex: quoted(fakeCodex) } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const logged = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const saved = (id) => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.find((s) => s.id === id)
/** What a session was given that has all of these words in it. */
const given = (session, ...words) => logged(givenLog).filter((m) => m.session === session && words.every((w) => m.text.includes(w))).length
const allGiven = (session) => JSON.stringify(logged(givenLog).filter((m) => m.session === session))
/** `oyakata <args>`, run in a session. */
const cli = (session, ...args) =>
  fetch(readFileSync(join(userData, 'url-' + session), 'utf8'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ args }) }).then((r) => r.json())

const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: codexHome }
// This check answers the question itself (see testData.mjs).
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForSelector('.chat', { timeout: 40000 })
  const pane = (title) => page.locator('.pane', { has: page.locator('.tab', { hasText: title }) })
  const show = async (id, title) => {
    const tab = pane(title).locator('.tab', { hasText: title })
    // Pressed again, the tab shown already would be renamed.
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
    await page.locator(`.chat[data-session-id="${id}"]`).waitFor()
  }
  const resting = (title) => until(async () => (await pane(title).locator('.composer .stop').count()) === 0)
  const say = async (title, text) => {
    const box = pane(title).locator('.composer textarea')
    await box.fill(text)
    await box.press('Enter')
  }
  const began = (id) => until(() => existsSync(join(userData, 'url-' + id)), 40000)
  await show('s_lead', 'Lead')
  check('the lead runs', await began('s_lead'))
  await show('s_worker', 'Worker')
  check('the worker runs', await began('s_worker'))

  writeFileSync(wrongFolder, '')
  const told = { s_claude: 0, s_codex: 0 }
  for (const [id, title, how] of [['s_claude', 'Claude chat', 'asked'], ['s_codex', 'Codex chat', 'undone'], ['s_codex', 'Codex chat', 'moved']]) {
    const times = ++told[id]
    if (times === 1) {
      await show(id, title)
      await began(id)
      await say(title, 'hello')
      check(`${title}: it answers where it starts`, await until(() => given(id, 'hello') === 1 && !!saved(id).vendorSessionId) && await resting(title), allGiven(id))
    }

    const task = `slow work ${times} for ${id}`
    await say('Worker', task)
    await until(async () => given('s_worker', task) === 1 && (await pane('Worker').locator('.composer .stop').count()) === 1)
    const watches = await cli(id, 'session', 'watch', 'Worker')
    const watched = await cli('s_lead', 'session', 'watch', title)
    check(`${title}: it watches the worker, and the lead watches it`, watches.ok && watched.ok, JSON.stringify([watches, watched]))

    await pane(title).locator('.tab', { hasText: title }).click({ button: 'right' })
    await page.locator('.tab-menu').getByText('Change working location…').click()
    const dialog = page.getByRole('dialog', { name: 'Change working location' })
    const move = dialog.getByRole('button', { name: 'Move conversation' })
    await until(() => move.isEnabled())
    const starts = () => logged(startsLog).filter((s) => s.session === id)
    const there = (s) => s?.cwd === realpathSync.native(worktree)
    const before = starts().length
    // The dialog asks for trust before a move. Lost as the move ends, before Claude starts
    // again, the chat waits in its pane for the answer.
    if (how === 'asked') await app.evaluate(({ ipcMain }, file) => {
      const moveIt = ipcMain._invokeHandlers.get('work-location:change')
      ipcMain._invokeHandlers.set('work-location:change', async (...args) => {
        const moved = await moveIt(...args)
        process.getBuiltinModule('node:fs').rmSync(file)
        ipcMain._invokeHandlers.set('work-location:change', moveIt)
        return moved
      })
    }, claudeRecord)
    await move.click()
    const trust = page.getByRole('alertdialog', { name: 'Trust this folder?' })
    if (how === 'asked') await trust.waitFor()
    if (how === 'undone') check(`${title}: Codex starts in the worktree`, await until(() => starts().length === before + 1) && there(starts().at(-1)), JSON.stringify(starts()))
    if (how === 'moved') await dialog.waitFor({ state: 'hidden' })
    // The worker finishes, in two of these while the chat watching it is stopped or not moved yet.
    writeFileSync(join(userData, task), '')
    check(`${title}: the worker finishes`, await resting('Worker'))
    if (how !== 'moved') {
      await page.waitForTimeout(1000)
      check(`${title}: nothing is given to it meanwhile`, given(id, '"Worker"') === times - 1, allGiven(id))
    }
    if (how === 'asked') {
      await trust.getByRole('button', { name: 'Trust this folder' }).click()
      trustLocal()
    }
    if (how === 'undone') {
      writeFileSync(sayFolder, '')
      check(`${title}: the move is undone`, await until(async () => (await dialog.getByRole('alert').innerText()) === 'The move failed. The conversation reopened in its original folder.'), await dialog.innerText())
      rmSync(wrongFolder)
      await dialog.getByRole('button', { name: 'Cancel' }).click()
    }
    const where = how === 'undone' ? local : worktree
    check(`${title}: it runs in the ${how === 'undone' ? 'repository’s own folder' : 'worktree'}`, await until(() => saved(id).cwd === where && starts().at(-1).cwd === realpathSync.native(where)), JSON.stringify([saved(id), starts()]))
    check(`${title}: it is told there that the worker finished`, await until(() => given(id, '"Worker"', 'finished its turn') === times), allGiven(id))
    check(`${title}: the lead is told of its next turn`, await until(() => given('s_lead', `"${title}"`, 'finished its turn') === times), allGiven('s_lead'))
    await page.waitForTimeout(1500)
    check(`${title}: each once, and never that it stopped`, given(id, '"Worker"') === times && given('s_lead', `"${title}"`) === times, JSON.stringify([allGiven(id), allGiven('s_lead')]))
  }

  // An agent that does not end in time (no time is given it here) is not moved. It counts as stopped;
  // and what is sent to it while it still ends is refused, not taken and lost.
  await app.evaluate(() => {
    const real = globalThis.setTimeout
    globalThis.setTimeout = (done, ms, ...rest) => real(done, ms === 5000 ? 0 : ms, ...rest)
  })
  for (const [id, title, why] of [['s_claude', 'Claude chat', 'Claude did not stop in time'], ['s_codex', 'Codex chat', 'Codex did not stop in the original folder.']]) {
    const watched = await cli('s_lead', 'session', 'watch', title)
    const { moved, sent } = await page.evaluate(async ([session, folder]) => {
      const plan = await window.oyakata.workLocationPlan(session, folder)
      const moved = await window.oyakata.changeWorkLocation(session, folder, plan.revision)
      return { moved, sent: await window.oyakata.streamSend(session, 'sent as it ends', []) }
    }, [id, local])
    check(`${title}: not ended in time, it is not moved`, !moved.ok && moved.error.startsWith(why) && saved(id).cwd === worktree, JSON.stringify(moved))
    check(`${title}: a message sent as it ends is refused`, sent === false, JSON.stringify(sent))
    check(`${title}: the lead is told that it stopped`, watched.ok && await until(() => given('s_lead', `"${title}"`, 'stopped before it finished a turn') === 1), allGiven('s_lead'))
  }
} catch (error) {
  await captureWindow(app, join(shotsDir, 'move-keeps-watches.png'))
  throw error
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
