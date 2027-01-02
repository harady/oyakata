// Check of updating the app while sessions run on another machine: those started by an earlier version
// go on under this one, in the host that runs them there, then under the earlier one again and once
// more under this one. A message sent as the app went is answered, one queued behind it goes after it,
// and none arrives twice. What the earlier version put there stays while its host runs, however old
// it is. New sessions start beside them, and a scheduled task there runs once each time. Asked nothing anew about the folders.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` (as for
// far-schedule.e2e.mjs), so it runs on Linux only. No real agent is started: `claude` there is a small
// stand-in, which also goes into the home folder its user signs in to (~/.local/bin, which must be
// on the path of a login shell): only on a machine thrown away after it (OYAKATA_E2E_OWN_HOME=1). OLDER is `apps/desktop` of a
// working copy of the earlier version, built: 0.3.4 or later, as those before kept no queued messages.
// On GitHub's machines: gh workflow run linux-all-checks.yml --ref <branch> -f from=0.3.4
//
//   pnpm build && OYAKATA_E2E_OWN_HOME=1 OLDER=../../../older/apps/desktop node e2e/far-upgrade.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, giveCue, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const older = process.env.OLDER && resolve(process.env.OLDER)
if (!older || !existsSync(join(older, 'out', 'main', 'index.js'))) {
  console.error('It needs OLDER: apps/desktop of an earlier version, built')
  process.exit(1)
}
const versionOf = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
const [major, minor, patch] = versionOf(older).split('.').map((part) => parseInt(part, 10))
if (major === 0 && (minor < 3 || (minor === 3 && patch < 4))) {
  console.error(`The earlier version must be 0.3.4 or later, not ${versionOf(older)}`)
  process.exit(1)
}
const signedInTo = join(userInfo().homedir, '.local', 'bin', 'claude')
if (process.platform !== 'linux' || process.env.OYAKATA_E2E_OWN_HOME !== '1' || existsSync(signedInTo)) {
  console.error('It needs a Linux thrown away after it (OYAKATA_E2E_OWN_HOME=1), with no claude')
  process.exit(1)
}
const newer = appDir

const userData = tempFolder()
const root = realpathSync(tempFolder('far-upgrade-'))
const [home, there, bin] = ['home', 'there', 'bin'].map((name) => join(root, name))
const NAMES = ['chat', 'agent', 'shell', 'later-chat', 'later-shell', 'task']
for (const folder of [join(home, '.ssh'), bin, join(there, 'bin'), ...NAMES.map((name) => join(there, name))]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
for (const name of ['.bashrc', '.profile', '.bash_profile']) writeFileSync(join(there, name), 'PATH=$HOME/bin:$PATH\n')
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nif [ "$1" = -G ]; then printf 'user me\\nhostname dev-box\\n'; exit 0; fi\nfor last; do :; done\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })
// It answers "slow …" after eight seconds, anything else at once. In a terminal it draws what it is told, and
// calls the hook named in a file `cue`, as Claude Code does.
writeFileSync(join(there, 'bin', 'claude.js'), `
const { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.200 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log('{"loggedIn": true}'); process.exit(0) }
appendFileSync('started.log', process.pid + ' ' + JSON.stringify(args) + '\\n')
const settings = args.includes('--settings') ? JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')) : { hooks: {} }
const call = async (event) => {
  const hook = settings.hooks[event]?.[0]?.hooks?.[0]
  if (!hook) return appendFileSync('hooks.log', event + ' none\\n')
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(hook.headers ?? {})) headers[k] = v.replace(/[$][{]?([A-Z_][A-Z0-9_]*)[}]?/g, (all, n) => ((hook.allowedEnvVars ?? []).includes(n) ? process.env[n] ?? '' : all))
  const more = event === 'Notification' ? { notification_type: 'permission_prompt', message: 'Claude needs your permission' } : event === 'UserPromptSubmit' ? { prompt: 'hello' } : {}
  const code = await fetch(hook.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: event, session_id: 'vendor-there', ...more }) }).then((r) => r.status, () => 'failed')
  appendFileSync('hooks.log', event + ' ' + code + '\\n')
}
if (!args.includes('stream-json')) {
  process.stdout.write('stand-in ready\\r\\n> ')
  process.stdin.setEncoding('utf8').on('data', (d) => { appendFileSync('typed.log', d); process.stdout.write(d) })
  setInterval(() => {
    if (!existsSync('cue')) return
    const event = readFileSync('cue', 'utf8')
    rmSync('cue')
    void call(event)
  }, 200)
} else {
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
  const id = value('--session-id') ?? value('--resume') ?? 'none'
  const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-upgrade')
  mkdirSync(dir, { recursive: true })
  let n = 0
  let last = null
  const record = (o) => {
    const uuid = randomUUID().slice(0, 8) + '-0000-4000-8000-' + String(++n).padStart(12, '0')
    appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
    last = uuid
  }
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  let rest = ''
  process.stdin.on('end', () => process.exit(0))
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } }); continue }
      if (m.type !== 'user') continue
      const content = m.message.content
      const said = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      appendFileSync('received.log', said + '\\n')
      void call('UserPromptSubmit')
      record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: said }] } })
      setTimeout(() => {
        const message = { id: 'msg_' + randomUUID(), model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text: 'Answer to ' + said + '.' }], usage: { input_tokens: 2, output_tokens: 3 } }
        record({ type: 'assistant', message })
        out({ type: 'assistant', parent_tool_use_id: null, message })
        out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
        void call('Stop')
      }, said.startsWith('slow') ? 8000 : 300)
    }
  })
}
`)
mkdirSync(dirname(signedInTo), { recursive: true })
for (const at of [join(there, 'bin', 'claude'), signedInTo]) writeFileSync(at, `#!/bin/sh\nexec '${process.execPath}' '${join(there, 'bin', 'claude.js')}' "$@"\n`, { mode: 0o755 })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
  return ok
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')
const lines = (file) => read(file).split('\n').filter(Boolean)
const runs = (pid) => {
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return false
  }
}
const commands = () => readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map((id) => ({ pid: Number(id), line: read(`/proc/${id}/cmdline`).replaceAll('\0', ' ') }))
/** The session hosts there, by what they run. */
const hosts = () => commands().filter(({ line }) => line.includes(`${there}/.oyakata/host/`) && /\/host\.js /.test(line))
const copies = () => readdirSync(join(there, '.oyakata', 'host')).filter((name) => name.startsWith('code-') && !name.includes('.part-'))
const starts = (name) => lines(join(there, name, 'started.log'))
const received = (name, text) => lines(join(there, name, 'received.log')).filter((l) => l === text).length

const place = (name) => `ssh://dev-box${join(there, name)}`
const first = [
  { id: 's_chat', vendor: 'claude', cwd: place('chat'), title: 'The chat', createdAt: 1, view: 'chat', chatOnly: true },
  { id: 's_agent', vendor: 'claude', cwd: place('agent'), title: 'The agent', createdAt: 2, view: 'terminal' },
  { id: 's_shell', vendor: 'shell', cwd: place('shell'), title: 'The shell', createdAt: 3 },
]
const layout = (ids) => ({ kind: 'split', id: 'sp', direction: 'row', sizes: ids.map(() => 1 / ids.length), children: ids.map((id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id })) })
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: first,
  workbenches: [{ id: 'wb_main', name: 'Main', layout: layout(first.map((s) => s.id)) }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: NAMES.map(place) },
}))

const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const launch = (dir, more = {}) => electron.launch({
  executablePath: createRequire(join(dir, 'package.json'))('electron'),
  args: [dir, ...rootArgs],
  env: { ...plain, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '', OYAKATA_KEEP_SESSIONS: '1', ...more },
})
const paneOf = (page, title) => page.locator('.pane').filter({ has: page.locator('.tab', { hasText: title }) })
const seen = async (page) => (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1500)

let app
let before = {}
let turn = 0
/** The same sessions under the version in `dir`: what each is, and that nothing of it was started again. */
async function goesOn(dir, label) {
  app = await launch(dir)
  const page = await app.firstWindow({ timeout: 60_000 })
  page.setDefaultTimeout(30_000)
  const chat = paneOf(page, 'The chat')
  const box = chat.locator('.composer textarea')
  check(`${label}: the chat can be written to`, await until(async () => await box.isEnabled() && !(await chat.getByRole('button', { name: 'Restart', exact: true }).count()), 90_000), await seen(page))
  check(`${label}: what was asked as the app went is answered`, await until(async () => (await chat.innerText()).includes(`Answer to slow ${turn}.`)), (await chat.innerText()).slice(-400))
  check(`${label}: and what was queued behind it goes, once`, await until(async () => (await chat.innerText()).includes(`Answer to queued ${turn}.`)) && received('chat', `queued ${turn}`) === 1, `${lines(join(there, 'chat', 'received.log')).join(' | ')} ${(await chat.innerText()).slice(-400)}`)
  await box.fill(`hello ${label}`)
  await box.press('Enter')
  check(`${label}: a message is answered`, await until(async () => (await chat.innerText()).includes(`Answer to hello ${label}.`)), (await chat.innerText()).slice(-400))
  check(`${label}: it arrived once`, received('chat', `hello ${label}`) === 1 && received('chat', `slow ${turn}`) === 1, lines(join(there, 'chat', 'received.log')).join(' | '))
  const shell = paneOf(page, 'The shell')
  await shell.locator('.xterm').click()
  await page.keyboard.type(`echo "${label.replace(/\W/g, '')}=$$" > said`)
  await page.keyboard.press('Enter')
  check(`${label}: the shell is the one that ran`, await until(() => read(join(there, 'shell', 'said')).trim() === `${label.replace(/\W/g, '')}=${before.shell}`), `${before.shell} ${read(join(there, 'shell', 'said'))} ${await seen(page)}`)
  const agent = paneOf(page, 'The agent')
  // 0.3.4 leaves that in what is scrolled back to.
  if (dir === newer) check(`${label}: the agent's screen shows what it drew`, await until(async () => (await agent.locator('.xterm-rows').innerText()).includes('stand-in ready')), JSON.stringify(await agent.locator('.xterm-rows').innerText()))
  await agent.locator('.xterm').click()
  await page.keyboard.type(`x${turn}y`)
  await page.keyboard.press('Enter')
  check(`${label}: and takes what is typed`, await until(() => read(join(there, 'agent', 'typed.log')).includes(`x${turn}y`)), read(join(there, 'agent', 'typed.log')))
  const status = () => agent.locator('.tab.on .tab-status').first().getAttribute('title', { timeout: 2000 }).catch(() => 'not shown')
  check(`${label}: its state is the one it had`, await until(async () => (await status()) === 'Working', 10_000), await status())
  for (const [event, says] of [['Notification', 'Needs you'], ['UserPromptSubmit', 'Working']]) {
    giveCue(join(there, 'agent', 'cue'), event)
    check(`${label}: its hook (${event}) is heard`, await until(async () => (await status()) === says, 15_000), `${await status()} ${lines(join(there, 'agent', 'hooks.log')).join(' | ')}`)
  }
  check(`${label}: no agent was started again`, starts('chat').length === 1 && starts('agent').length === 1, [...starts('chat'), ...starts('agent')].join(' | ').slice(0, 600))
  check(`${label}: one host runs there, the same`, hosts().map((h) => h.pid).join() === String(before.host), JSON.stringify(hosts()))
  check(`${label}: the copy it runs from is there`, copies().includes(before.copy), copies().join())
  check(`${label}: nothing is asked about the folders`, !/Do you trust|Trust and/.test(await seen(page)), await seen(page))
  return page
}
/** Asks something that is answered only once the app has gone, and closes the app. */
async function leave(page, label) {
  const box = paneOf(page, 'The chat').locator('.composer textarea')
  await box.fill(`slow ${++turn}`)
  await box.press('Enter')
  check(`${label}: a last message goes`, await until(() => received('chat', `slow ${turn}`) === 1))
  await until(() => paneOf(page, 'The chat').locator('.composer .stop').isVisible(), 5000)
  await box.fill(`queued ${turn}`)
  await box.press('Control+Enter')
  check(`${label}: and one waits for its turn to end`, await until(async () => (await page.locator('.queued-message-row').count()) === 1), await seen(page))
  check(`${label}: the app closes by itself`, await closeApp(app, label, 30_000, { leaves: true }))
  app = null
}

try {
  const was = `${versionOf(older)}`
  app = await launch(older)
  let page = await app.firstWindow({ timeout: 60_000 })
  page.setDefaultTimeout(30_000)
  const started = check('the earlier version starts them there', await until(async () => starts('chat').length === 1 && starts('agent').length === 1 && await paneOf(page, 'The chat').locator('.composer textarea').isEnabled(), 240_000), await seen(page))
  if (!started) throw new Error('nothing to go on with')
  const shell = paneOf(page, 'The shell')
  await until(async () => /[$#]\s*$/.test((await shell.locator('.xterm-rows').innerText()).trimEnd()))
  await shell.locator('.xterm').click()
  await page.keyboard.type('echo $$ > pid')
  await page.keyboard.press('Enter')
  await until(() => read(join(there, 'shell', 'pid')).trim())
  before = { shell: Number(read(join(there, 'shell', 'pid'))), host: hosts()[0]?.pid, copy: copies()[0] }
  check('one host runs there, from the copy sent', hosts().length === 1 && copies().length === 1 && hosts()[0].line.includes(before.copy), JSON.stringify([hosts(), copies()]))
  check('its agent draws there', await until(async () => (await paneOf(page, 'The agent').locator('.xterm-rows').innerText()).includes('stand-in ready')), JSON.stringify(await paneOf(page, 'The agent').locator('.xterm-rows').innerText()))
  giveCue(join(there, 'agent', 'cue'), 'UserPromptSubmit')
  check('its agent works, as its hook says', await until(async () => (await paneOf(page, 'The agent').locator('.tab.on .tab-status').first().getAttribute('title')) === 'Working'), lines(join(there, 'agent', 'hooks.log')).join(' | '))
  // Tidied a moment after it is reached: that is over before the copy is made to look old.
  await wait(5000)
  await leave(page, `${was}, left`)
  const old = new Date(Date.now() - 60 * 24 * 60 * 60_000)
  utimesSync(join(there, '.oyakata', 'host', before.copy), old, old)

  // Two more sessions there, and a task that is due.
  const state = JSON.parse(readFileSync(stateFile, 'utf8'))
  const added = [
    { id: 's_later_chat', vendor: 'claude', cwd: place('later-chat'), title: 'A later chat', createdAt: 4, view: 'chat', chatOnly: true },
    { id: 's_later_shell', vendor: 'shell', cwd: place('later-shell'), title: 'A later shell', createdAt: 5 },
  ]
  state.sessions.push(...added)
  state.workbenches[0].layout = layout([...first, ...added].map((s) => s.id))
  writeFileSync(stateFile, JSON.stringify(state))
  const due = Date.now() - 2 * 60 * 60_000
  writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks: [{ id: 'far', name: 'Look there', enabled: true, schedule: { kind: 'cron', expression: `${new Date(Date.now() - 5 * 60_000).getMinutes()} * * * *` }, vendor: 'claude', cwd: place('task'), prompt: 'Look around', createdAt: due }], runs: {}, checkedAt: { far: due } }))

  page = await goesOn(newer, 'updated')
  check('updated: this version put its own copy beside it', copies().length === 2, copies().join())
  const later = paneOf(page, 'A later chat')
  const box = later.locator('.composer textarea')
  check('updated: a new chat starts there', await until(async () => starts('later-chat').length === 1 && await box.isEnabled(), 60_000), await seen(page))
  await box.fill('hello new')
  await box.press('Enter')
  check('updated: and answers', await until(async () => (await later.innerText()).includes('Answer to hello new.')), (await later.innerText()).slice(-400))
  check('updated: the task runs there, once', await until(() => starts('task').length === 1, 60_000), JSON.stringify(await page.evaluate(() => window.oyakata.scheduledTasks())).slice(0, 900))
  // The copy is looked at a while after the machine is reached.
  await wait(8000)
  check('updated: the copy the host runs from is there still, old as it is', copies().includes(before.copy), copies().join())
  await leave(page, 'updated, left')

  page = await goesOn(older, 'back')
  check('back: the later chat goes on too', await until(async () => (await paneOf(page, 'A later chat').innerText()).includes('Answer to hello new.')) && starts('later-chat').length === 1, starts('later-chat').join(' | ').slice(0, 400))
  await leave(page, 'back, left')

  page = await goesOn(newer, 'again')
  check('again: the task did not run anew', starts('task').length === 1, starts('task').join(' | ').slice(0, 400))
  check('again: the later chat goes on', starts('later-chat').length === 1, starts('later-chat').join(' | ').slice(0, 400))
  // The connection goes: this version comes back to the older host by itself.
  const connects = () => commands().filter(({ line }) => line.includes(`${there}/.oyakata/`) && line.includes('connect.js'))
  for (const { pid } of connects()) process.kill(pid, 'SIGKILL')
  const chat = paneOf(page, 'The chat')
  await wait(1500)
  check('cut off, it comes back to that host', await until(async () => connects().length > 0 && await chat.locator('.composer textarea').isEnabled(), 60_000) && hosts().map((h) => h.pid).join() === String(before.host) && starts('chat').length === 1, await seen(page))
  await leave(page, 'again, left')

  // Quit as usual, nothing is left there; started again, this version's own host runs them.
  app = await launch(newer, { OYAKATA_KEEP_SESSIONS: '0' })
  page = await app.firstWindow({ timeout: 60_000 })
  check('what was asked last is answered', await until(async () => (await paneOf(page, 'The chat').innerText()).includes(`Answer to slow ${turn}.`), 60_000), await seen(page))
  check('quit as usual, the app closes', await closeApp(app, 'quit'))
  app = null
  check('and the earlier host ends with what it ran', await until(() => !hosts().length && !runs(before.shell)), JSON.stringify(hosts()))
  app = await launch(newer, { OYAKATA_KEEP_SESSIONS: '0' })
  page = await app.firstWindow({ timeout: 60_000 })
  check('started again, the host is of this version', await until(() => hosts().length === 1 && !hosts()[0].line.includes(before.copy), 60_000), JSON.stringify(hosts()))
  check('and the chat goes on in it, with all that was said', await until(async () => starts('chat').length === 2 && (await paneOf(page, 'The chat').innerText()).includes(`Answer to slow ${turn}.`), 60_000), `${starts('chat').length} ${(await paneOf(page, 'The chat').innerText()).slice(-600)}`)
} catch (error) {
  check('the check runs to its end', false, error instanceof Error ? error.stack : String(error))
} finally {
  if (app) check('the app closes at the end', await closeApp(app, 'last'))
  rmSync(signedInTo, { force: true })
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
