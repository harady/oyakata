// End-to-end check of a chat run over the Agent Client Protocol (ACP) on another machine: a chat
// whose folder is there (ssh://<host>/..., wsl://<name>/...) runs `agy acp` there, in that folder; what is sent
// reaches it and its answer shows, a permission it asks for is answered, a turn is stopped, files
// are sent there and named by their paths there, and nothing it is told holds a path of this
// computer. Then the app closes and, opened again, goes on with the same conversation. An agent added
// in the settings runs there the same way, without what is set for it here. What was used there is in
// the usage breakdown (farUsage.mjs). Hidden like layout.e2e.mjs.
//
// The machine is this one, so what the stand-in for the agent writes there is read here. On Linux and macOS it
// has another home folder, behind a stand-in for `ssh` that runs what it is given in a shell here
// (as for far-folder.e2e.mjs). On Windows it is one with an SSH server, whose name is given (as for
// ssh-windows-codex-chat.e2e.mjs), or a distribution of WSL (OYAKATA_E2E_WSL, as for
// wsl-terminal.e2e.mjs), whose files are read through `wsl.exe`. Without any of them, it passes.
//
//   pnpm build && pnpm e2e far-acp-chat
//   node e2e/far-acp-chat.e2e.mjs <host>     on Windows

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { checkUsageThere, usageFixture, writeUsageRecords } from './farUsage.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const windows = process.platform === 'win32'
const distribution = windows && !process.argv[2] ? process.env.OYAKATA_E2E_WSL || null : null
const host = windows ? process.argv[2] || distribution : 'dev-box'
if (!host) {
  console.log('skipped: it needs Linux, macOS, a Windows machine with an SSH server, or WSL')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const slashed = (path) => path.replace(/\\/g, '/')
const SESSION = '0a0b0c0d-2222-7222-8333-944455566677'
const COPY = '0a0b0c0d-3333-7333-8333-944455566677'

// Speaks ACP the way `agy acp` does. It keeps its history in the folder it runs in, and takes no pictures.
const agent = `const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')
appendFileSync('started.log', JSON.stringify(process.argv.slice(2)) + '\\n')
if (process.env.OWN_SECRET) appendFileSync('secret.log', process.env.OWN_SECRET)
if (process.argv[2] !== 'acp') { console.log('1.5.25'); process.exit(0) }
appendFileSync('variable.log', (process.env.SET_THERE ?? 'none') + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
let sessionId = '${SESSION}'
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
const history = existsSync('history.json') ? JSON.parse(readFileSync('history.json', 'utf8')) : []
const remember = (role, text) => { history.push({ role, text }); writeFileSync('history.json', JSON.stringify(history)) }
const reply = (id, text) => {
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  remember('agent', text)
  out({ id, result: { stopReason: 'end_turn' } })
}
let held = null
let asking = null
let rest = ''
process.stdin.on('end', () => process.exit(0))
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync('sent.log', JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: false } } } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId } })
    else if (m.method === 'session/fork') out({ id: m.id, result: { sessionId: '${COPY}' } })
    else if (m.method === 'session/load') {
      sessionId = m.params.sessionId
      for (const h of history) update({ sessionUpdate: h.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text: h.text } })
      out({ id: m.id, result: null })
    } else if (m.method === 'session/cancel') {
      if (held !== null) out({ id: held, result: { stopReason: 'cancelled' } })
      held = null
    } else if (m.method === 'session/prompt') {
      const text = m.params.prompt.filter((p) => p.type === 'text').map((p) => p.text).join('').split('\\n').pop()
      // A copy made and asked in one run is that of a side question: the conversation is another.
      if (m.params.sessionId !== sessionId) {
        out({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Beside it: ' + text + ' | ' + process.cwd() + ' | ' + process.platform } } } })
        out({ id: m.id, result: { stopReason: 'end_turn' } })
        continue
      }
      remember('user', text)
      if (text === 'run') {
        asking = m.id
        update({ sessionUpdate: 'tool_call', toolCallId: 'call_50', status: 'pending', kind: 'execute', title: 'echo hi' })
        out({ id: 50, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'call_50', kind: 'execute', title: 'echo hi', rawInput: { CommandLine: 'echo hi' } }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } })
      } else if (text === 'slow') {
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Thinking about it' } })
        held = m.id
      } else reply(m.id, 'Got it: ' + text + ' | ' + process.cwd() + ' | ' + process.platform)
    } else if (m.id === 50 && asking !== null) {
      const chose = m.result?.outcome?.optionId ?? 'cancelled'
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_50', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'hi' } }] })
      reply(asking, 'Ran it: ' + chose + '.')
      asking = null
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`

let folder
/** The home folder there. */
let homeThere
let restore = () => {}
/** Sets a variable in the startup files there; only on Linux. */
let setThere = null
let env = {}
let readThere = (path) => readFileSync(path, 'utf8')
let isThere = existsSync
let writeThere = (path, text) => writeFileSync(path, text)
let makeThere = (path) => void mkdirSync(path, { recursive: true })
let modeThere = (path) => (statSync(path).mode & 0o777).toString(8)
if (distribution) {
  // --exec: not through the shell there, which would read a quote or $1 itself.
  const inWsl = (args, input) => execFileSync('wsl.exe', ['-d', distribution, '--exec', ...args], { encoding: 'utf8', input: input ?? '', env: { ...process.env, WSL_UTF8: '1' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const write = (path, text) => inWsl(['sh', '-c', 'cat > "$1" && chmod +x "$1"', 'sh', path], text)
  const home = inWsl(['sh', '-c', 'printf %s "$HOME"'])
  folder = `${home}/oyakata it's ${Date.now().toString(36)}`
  // On the PATH of a login shell there (Ubuntu's profile adds ~/.local/bin). There is no Node of its
  // own there: the stand-in runs on the one the app sends.
  inWsl(['mkdir', '-p', folder, `${home}/.local/bin`])
  write(`${home}/.local/bin/agy`, '#!/bin/sh\nfor node in "$HOME"/.oyakata/host/*/node; do\n  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/stand-in-agy.cjs" "$@"\ndone\necho "no Node there" >&2\nexit 1\n')
  write(`${home}/.local/bin/stand-in-agy.cjs`, agent)
  homeThere = home
  readThere = (path) => inWsl(['cat', path])
  writeThere = (path, text) => void inWsl(['sh', '-c', 'cat > "$1"', 'sh', path], text)
  makeThere = (path) => void inWsl(['mkdir', '-p', path])
  modeThere = (path) => inWsl(['stat', '-c', '%a', path]).trim()
  isThere = (path) => {
    try {
      inWsl(['test', '-e', path])
      return true
    } catch {
      return false
    }
  }
} else if (windows) {
  // Packed in letters, as the app sends its scripts: the shell of that server may be cmd or PowerShell.
  const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const home = there('$env:USERPROFILE')
  homeThere = home
  // A folder with a space and a quote in its name, in the home folder there; the stand-in in it.
  folder = join(home, `oyakata it's ${Date.now().toString(36)}`)
  const bin = join(folder, 'bin')
  mkdirSync(bin, { recursive: true })
  const hostFolder = join(home, '.oyakata', 'host')
  const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
  if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
  copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
  // As npm writes it: the Node beside it starts the script.
  writeFileSync(join(bin, 'agy.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\agy.js" %*\r\n')
  writeFileSync(join(bin, 'agy.js'), agent)
  // On the PATH of that user there, as npm's folder is: what a new connection there gives programs.
  const psText = (text) => `'${text.replace(/'/g, "''")}'`
  const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)
  restore = () => there(`[Environment]::SetEnvironmentVariable('Path', ${pathBefore ? psText(pathBefore) : '$null'}, 'User')`)
} else {
  const root = realpathSync(tempFolder('far-acp-'))
  const home = join(root, 'home')
  const there = join(root, 'there')
  homeThere = there
  const bin = join(root, 'bin')
  folder = join(there, 'work', "it's an app")
  for (const path of [join(home, '.ssh'), folder, join(there, 'bin'), bin]) mkdirSync(path, { recursive: true })
  writeFileSync(join(home, '.ssh', 'config'), `Host ${host}\n  User me\n`)
  // The app's own, on a Mac (see far-folder.e2e.mjs).
  for (const file of ['.bash_profile', '.zprofile']) writeFileSync(join(home, file), `PATH='${bin}':$PATH\n`)
  // Only the startup files there put the agent on the PATH.
  setThere = (value) => { for (const file of ['.bashrc', '.zshrc']) writeFileSync(join(there, file), `PATH=$HOME/bin:$PATH\nexport SET_THERE=${value}\n`) }
  setThere('first')
  writeFileSync(join(there, '.bash_profile'), '. ~/.bashrc\n')
  writeFileSync(join(there, 'bin', 'agy'), `#!/usr/bin/env node\n${agent}`, { mode: 0o755 })
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\nunset CLAUDE_CONFIG_DIR CODEX_HOME\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })
  env = { HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` }
}
const notes = join(userData, 'my notes.txt')
writeFileSync(notes, 'Notes to read')
const picture = join(userData, 'dot.png')
writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))

// The command set for the agent here is not the one run there.
const place = distribution ? `wsl://${distribution}${folder}` : `ssh://${host}${windows ? '/' : ''}${slashed(folder)}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_acp', vendor: 'antigravity', cwd: place, title: 'Antigravity there', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_acp' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { antigravity: 'a-command-of-this-computer' }, trustedFolders: [place] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const read = (name) => {
  try {
    return readThere(distribution ? `${folder}/${name}` : join(folder, name))
  } catch {
    return ''
  }
}
const sent = () => read('sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const launch = (more = {}) => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...process.env, ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...more } })
const answer = (said) => `Got it: ${said} | ${folder} | ${distribution ? 'linux' : process.platform}`.toLowerCase()

/** Cuts the connection to the session host there, on Linux and macOS: its programs run on this machine. */
const cut = () => {
  for (const line of execFileSync('ps', ['-A', '-ww', '-o', 'pid=,args='], { encoding: 'utf8' }).split('\n')) {
    if (!line.includes(`${homeThere}/.oyakata/host/`) || !line.includes('connect.js')) continue
    try {
      process.kill(parseInt(line, 10), 'SIGKILL')
    } catch {
      // Ended meanwhile.
    }
  }
}

let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 40_000 })
  const said = () => page.locator('.pane .chat-list').first().innerText().then((t) => t.toLowerCase())
  const shown = async () => (await page.locator('.pane').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(-600)
  const idle = () => until(async () => (await page.locator('.composer .stop').count()) === 0)
  let box = page.locator('.composer textarea')
  const say = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  // While the machine is being connected to again, a command is turned away, and told so: sent again a moment later, as a person would.
  const command = async (text) => {
    await say(text)
    const refused = page.locator('.composer-note', { hasText: 'The message could not be sent. Try again in a moment.' })
    for (const end = Date.now() + 60_000; Date.now() < end && (await refused.count()) && (await box.inputValue()) === text; await new Promise((r) => setTimeout(r, 500))) await box.press('Enter')
  }
  check('it runs the agent’s ACP command there, in the folder', await until(() => read('started.log').includes('["acp"'), 240_000), await shown())
  check('and opens a session in that folder, by its path there', await until(() => sent().some((m) => m.method === 'session/new' && slashed(m.params.cwd).toLowerCase() === slashed(folder).toLowerCase()), 60_000), read('sent.log').slice(0, 600))
  await until(() => box.isEnabled(), 30_000)
  await say('hello there')
  check('what is sent reaches it, and its answer shows', await until(async () => (await said()).includes(answer('hello there')), 60_000), await shown())
  await idle()

  await say('run')
  const approval = page.locator('.composer .approval').filter({ hasText: 'wants to use' })
  check('a permission it asks for shows', await until(async () => (await approval.count()) === 1), await shown())
  await captureWindow(app, join(shotsDir, 'far-acp-chat-approval.png')).catch(() => {})
  await page.waitForTimeout(1500)
  check('and nothing is run while it waits', !sent().some((m) => m.id === 50) && !(await said()).includes('ran it:') && (await approval.count()) === 1, await shown())
  await approval.getByRole('button', { name: 'Yes', exact: true }).click()
  check('and the answer goes back to it', await until(async () => sent().some((m) => m.id === 50 && m.result?.outcome?.optionId === 'allow') && (await said()).includes('ran it: allow.')), await shown())
  await idle()

  await say('slow')
  check('a reply that takes long shows as it comes', await until(async () => (await said()).includes('thinking about it')), await shown())
  await page.locator('.composer .stop').click()
  check('Stop stops the turn there', await until(async () => sent().some((m) => m.method === 'session/cancel' && m.params.sessionId === SESSION) && (await said()).includes('interrupted')), await shown())
  await idle()

  // The agent says that it takes no pictures: the picture goes there as a file, as the other one does.
  await page.evaluate((paths) => window.dispatchEvent(new CustomEvent('oyakata:attach-to-chat', { detail: { sessionId: 's_acp', paths } })), [notes, picture])
  await until(async () => (await page.locator('.composer').innerText()).includes('my notes.txt') || (await page.locator('.composer [title*="notes"]').count()) > 0)
  await say('read these')
  check('files are sent there with the message', await until(async () => (await said()).includes(answer('read these')), 60_000), await shown())
  const words = sent().filter((m) => m.method === 'session/prompt').at(-1)?.params.prompt.map((p) => p.text ?? `(${p.type})`).join('\n') ?? ''
  const named = words.split('\n').map((line) => line.trim().replace(/^["'@]+|["']+$/g, '')).filter((line) => /\.(txt|png)$/.test(line))
  check('and named by the paths they have there', named.length === 2 && named.every((path) => slashed(path).includes('/.oyakata/') && isThere(path)), words)
  await idle()

  await say('/btw what is this?')
  const side = page.locator('section.side-question')
  const besides = answer('what is this?').replace('got it:', 'beside it:')
  check('a side question is answered by a copy of the conversation there', await until(async () => (await side.innerText()).toLowerCase().includes(besides), 60_000), await shown())
  const copied = sent().find((m) => m.method === 'session/fork')
  check('made in the folder there', copied?.params.sessionId === SESSION && slashed(copied.params.cwd).toLowerCase() === slashed(folder).toLowerCase(), JSON.stringify(copied))
  check('which changes nothing there', sent().some((m) => m.method === 'session/set_mode' && m.params.sessionId === COPY && m.params.modeId === 'plan'))
  check('and the conversation goes on without it', !read('history.json').includes('what is this?') && !(await said()).includes('beside it:'), read('history.json').slice(-600))
  await captureWindow(app, join(shotsDir, 'far-acp-chat-side.png')).catch(() => {})
  await side.locator('textarea').press('Escape')
  await box.fill('')
  // Text selected in a reply is asked about in the same way, by a copy there.
  await page.locator('.chat-list .md[data-quotable] p').last().click({ clickCount: 3 })
  const aside = page.locator('.quote-selection', { hasText: 'Ask in side chat' })
  check('selecting text in a reply offers Ask in side chat', await until(async () => (await aside.count()) === 1), await shown())
  await aside.click()
  const asked = side.locator('textarea')
  check('which opens the side chat with the text quoted', (await until(() => side.locator('.composer-reply').isVisible())) && (await asked.inputValue()) === '', await shown())
  await asked.pressSequentially('and this part?')
  await asked.press('Enter')
  check('and it is answered there too', await until(async () => (await side.innerText()).toLowerCase().includes(answer('and this part?').replace('got it:', 'beside it:')), 60_000), await shown())
  await side.getByRole('button', { name: 'Start over' }).click()
  await side.locator('textarea').press('Escape')

  const all = read('sent.log')
  // As WSL names it: /mnt/c/...
  const mounted = slashed(userData).replace(/^([A-Za-z]):/, (_, drive) => `/mnt/${drive.toLowerCase()}`)
  check('nothing it is told holds a path of this computer', ![slashed(userData), mounted, JSON.stringify(userData).slice(1, -1), 'ssh://', 'wsl://'].some((path) => all.includes(path)), all.slice(0, 900))
  check('nothing says the agent is not installed', !(await page.locator('body').innerText()).includes('is not installed'))
  await captureWindow(app, join(shotsDir, 'far-acp-chat.png')).catch(() => {})

  const opened = sent().length
  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  box = page.locator('.composer textarea')
  check('opened again, it loads the same conversation there', await until(() => sent().slice(opened).some((m) => m.method === 'session/load' && m.params.sessionId === SESSION), 120_000), read('sent.log').slice(-600))
  check('and shows it', await until(async () => (await said()).includes(answer('hello there')), 60_000), await shown())
  await until(() => box.isEnabled(), 30_000)
  await say('once more')
  check('it goes on with it', await until(async () => (await said()).includes(answer('once more')), 60_000), await shown())
  check('in the same session', sent().filter((m) => m.method === 'session/prompt').at(-1)?.params.sessionId === SESSION)
  await idle()

  // As docs/another-machine.md says: what starts has a change of the variables there once the machine is connected to again.
  const variables = () => read('variable.log').split('\n').filter(Boolean)
  const restart = page.locator('.pane').getByRole('button', { name: 'Restart', exact: true }).locator('visible=true').first()
  if (setThere) {
    const askBeside = async (text) => {
      const started = variables().length
      await command(`/btw ${text}`)
      const beside = page.locator('section.side-question')
      check(`a side question is answered (${text})`, await until(async () => (await beside.innerText()).toLowerCase().includes(answer(text).replace('got it:', 'beside it:')), 60_000), await shown())
      // The next question is asked of a copy of its own.
      await beside.getByRole('button', { name: 'Start over' }).click()
      await beside.locator('textarea').press('Escape')
      await box.fill('')
      return variables().slice(started).at(-1)
    }
    setThere('second')
    const same = await askBeside('before the cut')
    check('what starts at the same connection has the variables of when it was made', same === 'first', variables().join())
    cut()
    check('the connection going shows', await until(() => restart.isVisible(), 60_000), await shown())
    await restart.click()
    await until(() => box.isEnabled(), 60_000)
    const later = await askBeside('after the cut')
    check('connected to again, what starts has them as they are now', later === 'second', variables().join())
  }
  const sentBefore = sent().length
  await command('/fork')
  check('/fork copies the conversation there', await until(() => sent().slice(sentBefore).some((m) => m.method === 'session/fork' && m.params.sessionId === SESSION && slashed(m.params.cwd).toLowerCase() === slashed(folder).toLowerCase()), 60_000), read('sent.log').slice(-600))
  check('and opens the copy', await until(() => sent().some((m) => m.method === 'session/load' && m.params.sessionId === COPY), 60_000), read('sent.log').slice(-600))

  await page.locator('.tab', { hasText: 'Antigravity there' }).first().click({ button: 'right' })
  const menu = page.locator('.tab-menu')
  await menu.waitFor()
  check('the copy made on this computer for a terminal is not offered', (await menu.getByText('Fork conversation').count()) === 1 && (await menu.getByText('Continue in terminal').count()) === 0, await menu.innerText())

  // Another machine that answers to the same name: it has another word of its own (see machineIdentity.ts).
  // Folders are asked about in what follows, as for a person.
  const asks = { OYAKATA_TRUST_ALL_FOLDERS: '' }
  const trust = () => page.locator('.pane').getByRole('button', { name: 'Trust this folder' }).locator('visible=true')
  const loads = () => sent().filter((m) => m.method === 'session/load' && m.params.sessionId === SESSION).length
  const openAgain = async (which) => {
    check('the app closes by itself', await closeApp(app, which))
    const before = loads()
    app = await launch(asks)
    page = await app.firstWindow({ timeout: 40_000 })
    await page.locator('.tab', { hasText: 'Antigravity there' }).first().click()
    return before
  }
  setThere?.('third')
  let before = await openAgain('second')
  check('on the same machine, a folder trusted is not asked about again', await until(() => loads() > before, 120_000) && (await trust().count()) === 0, await shown())
  if (setThere) check('and with the app opened again, as they are now', await until(() => variables().at(-1) === 'third'), variables().join())
  const word = `${homeThere}/.oyakata/data/${readFileSync(join(userData, 'far-id'), 'utf8').trim()}/machine-word`
  writeThere(word, '00000000-0000-4000-8000-000000000000\n')
  before = await openAgain('third')
  check('on another by the same name it is, before anything runs there', (await until(async () => (await trust().count()) === 1, 120_000)) && loads() === before, await shown())
  await captureWindow(app, join(shotsDir, 'far-acp-chat-trust.png')).catch(() => {})
  await trust().click()
  check('and a yes starts it', await until(() => loads() > before, 120_000), await shown())

  if (setThere) {
    // The same once the connection is made again while the app runs.
    writeThere(word, '00000000-0000-4000-8000-000000000002\n')
    before = loads()
    cut()
    const restartNow = page.locator('.pane').getByRole('button', { name: 'Restart', exact: true }).locator('visible=true').first()
    check('the connection going shows again', await until(() => restartNow.isVisible(), 60_000), `${loads()} ${await shown()}`)
    await restartNow.click()
    check('connected to again, another by the same name is asked about too', (await until(async () => (await trust().count()) === 1, 60_000)) && loads() === before, await shown())
    await trust().click()
    check('and a yes starts it there', await until(() => loads() > before, 120_000), await shown())
  }

  // A terminal that is the first to reach another machine waits for its word too. Its agent is one whose folder the app asks about.
  check('the app closes by itself', await closeApp(app, 'fourth'))
  const state = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  state.sessions.push({ id: 's_term', vendor: 'goose', cwd: place, title: 'Terminal there', createdAt: 2, view: 'terminal' })
  state.workbenches = [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_term' } }]
  state.activeWorkbenchId = 'wb_main'
  writeFileSync(join(userData, 'state.json'), JSON.stringify(state))
  check('the folder is trusted by now', state.settings.trustedFolders?.includes(place), JSON.stringify(state.settings.trustedFolders))
  writeThere(word, '00000000-0000-4000-8000-000000000001\n')
  app = await launch(asks)
  page = await app.firstWindow({ timeout: 40_000 })
  // Its agent is not installed there: that its command ran is seen by what the shell there says of it.
  const ran = async () => /goose(?: ?:|' not found)|not found: goose/.test(await shown())
  check('a terminal is asked about too on another machine, before its command runs there', (await until(async () => (await trust().count()) === 1, 120_000)) && !(await ran()), await shown())
  await trust().click()
  check('and a yes runs it', await until(ran, 120_000), await shown())

  // Agents added in the settings: one whose program is there, one whose is not, and one with a key in its command.
  check('the app closes by itself', await closeApp(app, 'fifth'))
  const own = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  const key = ['sk', 'ant', 'api03', 'Ab1cD2eF3gH4iJ5kL6mN7oP8qR9sT0uV1wX2yZ3aB4cD5eF6'].join('-')
  own.settings.customAgents = [
    { id: 'custom-mytool', label: 'My tool', command: 'a-tool-of-this-computer', acp: 'agy acp --own' },
    { id: 'custom-gone', label: 'Gone', command: 'no-such-tool', acp: 'no-such-tool acp' },
    { id: 'custom-keyed', label: 'Keyed', command: 'agy', acp: `agy acp --key ${key}` },
  ]
  own.settings.agentEnv = { 'custom-mytool': 'OWN_SECRET=kept-here' }
  own.sessions.push(...['gone', 'keyed'].map((name, i) => ({ id: `s_${name}`, vendor: `custom-${name}`, cwd: place, title: name, createdAt: 3 + i, view: 'chat', chatOnly: true })))
  const claudeHere = join(userData, '.claude')
  writeUsageRecords({ claudeHere, homeThere, makeThere, writeThere, slash: windows && !distribution ? '\\' : '/' })
  const usage = { OYAKATA_USAGE_FIXTURE: usageFixture(userData), CLAUDE_CONFIG_DIR: claudeHere }
  own.workbenches = [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: ['gone', 'keyed'].map((name) => ({ kind: 'pane', id: `p_${name}`, sessionId: `s_${name}` })) } }]
  own.activeWorkbenchId = 'wb_main'
  writeFileSync(join(userData, 'state.json'), JSON.stringify(own))
  app = await launch(usage)
  page = await app.firstWindow({ timeout: 40_000 })
  const errors = async () => (await page.locator('.composer-error').allInnerTexts()).join('\n')
  check('one whose program is not there says so', await until(async () => (await errors()).includes(`no-such-tool was not found on ${distribution ?? host}`), 120_000), await errors())
  check('one with an API key in its command is not started there, and says why', await until(async () => (await errors()).includes('has an API key in it'), 60_000) && !read('started.log').includes('--key'), await errors())
  await captureWindow(app, join(shotsDir, 'far-acp-chat-own-refused.png')).catch(() => {})
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.locator('[aria-label="Folder"] .pick-item', { hasText: distribution ?? host }).first().click()
  await draft.locator('details.other-agents summary').click()
  await draft.locator('details.other-agents').getByRole('button', { name: /My tool/ }).click()
  const start = draft.getByRole('button', { name: /^Start chat/ })
  check('one whose program is only there can be started as a chat', await until(() => start.isEnabled(), 30_000), await draft.innerText())
  await captureWindow(app, join(shotsDir, 'far-acp-chat-own-new.png')).catch(() => {})
  await draft.locator('textarea').first().fill('hello from my tool')
  await start.click()
  const chats = async () => (await page.locator('.pane .chat-list').allInnerTexts()).join('\n').toLowerCase()
  check('it runs there by its chat command, and answers', await until(async () => (await chats()).includes(answer('hello from my tool')), 120_000) && read('started.log').includes('["acp","--own"]'), `${await chats()} ${read('started.log')}`)
  check('what is set for it here does not go there', read('secret.log') === '' && !read('sent.log').includes('kept-here'), read('secret.log'))
  await captureWindow(app, join(shotsDir, 'far-acp-chat-own.png')).catch(() => {})

  await checkUsageThere({
    app, page, check, until, name: distribution ? `${distribution} (WSL)` : `${host} (SSH)`, windowsThere: windows && !distribution, userData, homeThere, modeThere, shotsDir,
    restart: async (change) => {
      check('the app closes by itself', await closeApp(app, 'usage'))
      writeFileSync(join(userData, 'state.json'), JSON.stringify(change(JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')))))
      app = await launch(usage)
      page = await app.firstWindow({ timeout: 40_000 })
      return page
    },
  })
} finally {
  check('the app closes by itself', await closeApp(app, 'last'))
  restore()
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
