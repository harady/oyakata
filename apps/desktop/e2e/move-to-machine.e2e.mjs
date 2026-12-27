// End-to-end check of moving a Claude Code chat to another machine: what is sent is shown before it
// goes, the commits and changes that were only here are in a worktree there, the same conversation
// goes on there from its record, also when the app was closed before anything was said there, and
// the folder and the record here stay as they were. Then it comes back, into a new worktree here:
// with what was done there, shown whole, and with both folders it was in left as they were. A Codex
// chat goes there and back as well (moveCodex.mjs).
// Hidden like layout.e2e.mjs.
//
// The machine is this one, as in far-acp-chat.e2e.mjs: on Linux with another home folder, behind a
// stand-in for `ssh`; on Windows a distribution of WSL (OYAKATA_E2E_WSL), or one with an SSH server
// and git, whose name in ~/.ssh/config is given. Without any of them, it passes.
// No real agent is started: the stand-in for `claude`, the same here and there, keeps its records as
// Claude Code does. It writes that of a copy only once something is said in it, and from the last
// compaction on.
//
//   pnpm build && pnpm e2e move-to-machine
//   node e2e/move-to-machine.e2e.mjs <host>     on Windows

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { farMachine } from './farMachine.mjs'
import { checkCodexMove, codexStandIn, CODEX_THREAD, writeCodexRecord } from './moveCodex.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const windowsHost = process.platform === 'win32' ? process.argv[2] || null : null
const distribution = process.platform === 'win32' && !windowsHost ? process.env.OYAKATA_E2E_WSL || null : null
if (process.platform !== 'linux' && !distribution && !windowsHost) {
  console.log('skipped: it needs Linux, WSL or a host of ~/.ssh/config')
  process.exit(0)
}
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = realpathSync.native(tempFolder())
const stateFile = join(userData, 'state.json')
const claudeConfig = join(userData, 'claude-config')
/** The folder of the account its Codex chat has here. */
const codexHere = join(userData, 'codex-work')
const claudeWork = join(userData, 'claude-work')
const CONVERSATION = '0a0b0c0d-4444-4444-8444-944455566677'

const agent = `import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (!args.includes('-p')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const resume = value('--resume')
const id = value('--session-id') ?? resume
const home = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
appendFileSync(join(process.env.STAND_IN_STARTS || homedir(), 'starts.log'), JSON.stringify({ cwd: process.cwd(), home, id, resume, fork: args.includes('--fork-session') }) + '\\n')
const projects = join(home, 'projects')
const own = join(projects, process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(own, { recursive: true })
const recordOf = (id) => readdirSync(projects).map((name) => join(projects, name, id + '.jsonl')).find((file) => existsSync(file))
const from = resume && (resume.endsWith('.jsonl') ? resume : recordOf(resume))
if (resume && !(from && existsSync(from))) { console.error('No conversation found with session ID: ' + resume); process.exit(1) }
const file = from && !args.includes('--fork-session') ? from : join(own, id + '.jsonl')
let carried = file === from ? '' : from ? readFileSync(from, 'utf8') : ''
// Of a compacted conversation a copy holds only what is from the compaction on.
carried = carried.slice(Math.max(0, carried.lastIndexOf('\\n', carried.lastIndexOf('compact_boundary')) + 1))
const record = (o) => {
  if (carried) appendFileSync(file, carried.trimEnd().split('\\n').map((line) => JSON.stringify({ ...JSON.parse(line), sessionId: id }) + '\\n').join(''))
  carried = ''
  appendFileSync(file, JSON.stringify({ sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid: randomUUID(), parentUuid: null, ...o }) + '\\n')
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    else if (m.type === 'user') {
      const content = m.message.content
      const text = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      // As if it had been lost on the way.
      if (text === 'not taken in') continue
      record({ type: 'user', message: { role: 'user', content } })
      const said = [{ type: 'text', text: 'Got it: ' + text + ' on ' + process.platform }]
      const mid = 'msg_' + randomUUID()
      record({ type: 'assistant', message: { id: mid, role: 'assistant', content: said } })
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'stand-in', role: 'assistant', content: said } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  }
}).on('end', () => process.exit(0))
`

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const local = join(userData, 'local')
mkdirSync(join(local, 'part'), { recursive: true })
writeFileSync(join(local, 'part', 'tracked.txt'), 'one\n')
writeFileSync(join(local, '.gitignore'), '.env\n')
git(local, 'init', '-b', 'main')
git(local, 'add', '.')
git(local, 'commit', '-m', 'Fixture')

const binHere = join(userData, 'bin')
mkdirSync(binHere)
writeFileSync(join(binHere, 'claude-stand-in.mjs'), agent)
writeFileSync(join(binHere, 'codex-stand-in.mjs'), codexStandIn)
let env = { HOME: userData, USERPROFILE: userData }
/** What the machine finds its programs by, changed only while the app runs. */
let usePath = () => {}
let restore = () => {}
let home, there, inThere
/** Ends every connection to the machine, as when the network goes, and the file whose being there has a checkout there wait. */
let cut, hold
/** Holds up what goes to the machine, the connection still open, and lets it go on. */
let stall, goOn
if (windowsHost) {
  // The real home folder: `ssh` finds its settings and keys there.
  env = { STAND_IN_STARTS: userData }
  const far = farMachine(windowsHost)
  // In letters, so that spaces at the ends and the ends of lines come as they are.
  inThere = (words) => Buffer.from(far.bash('set -o pipefail; "$@" | base64 -w0', ...words), 'base64').toString()
  const powershell = (script, input = '') => execFileSync('ssh', ['-o', 'BatchMode=yes', windowsHost, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'; ${script}`, 'utf16le').toString('base64')], { encoding: 'utf8', input, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  const text = (said) => `'${said.replaceAll("'", "''")}'`
  /** Too long for a command: on its input. */
  const write = (path, content) => powershell(`$to = [IO.File]::Create(${text(path)}); [Console]::OpenStandardInput().CopyTo($to); $to.Close()`, content)
  home = powershell("$env:USERPROFILE.Replace('\\', '/')")
  there = `${home}/moved ${Date.now().toString(36)}`
  const tools = `${there} tools`
  inThere(['mkdir', '-p', tools])
  inThere(['rm', '-f', `${home}/starts.log`])
  // As npm writes it: the app reads there what it starts.
  write(`${tools}/claude.cmd`, '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nSET "_prog=node"\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n')
  write(`${tools}/cli.js`, agent)
  write(`${tools}/codex.cmd`, '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nSET "_prog=node"\r\n"%_prog%"  "%dp0%\\codex.js" %*\r\n')
  write(`${tools}/codex.js`, codexStandIn)
  write(`${tools}/package.json`, '{"type":"module"}')
  const pathBefore = powershell("[Environment]::GetEnvironmentVariable('Path', 'User')")
  const setPath = (path) => powershell(`[Environment]::SetEnvironmentVariable('Path', ${path ? text(path) : '$null'}, 'User')`)
  usePath = () => setPath(`${tools.replaceAll('/', '\\')};${pathBefore}`)
  restore = () => setPath(pathBefore)
  git(local, 'bundle', 'create', join(userData, 'first.bundle'), 'main')
  write(`${tools}/first.bundle`, readFileSync(join(userData, 'first.bundle')))
  inThere(['git', 'clone', '-q', '-b', 'main', `${tools}/first.bundle`, there])
  writeFileSync(join(binHere, 'claude.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\claude-stand-in.mjs" %*\r\n')
} else if (distribution) {
  // --exec: not through the shell there, which would read a quote or $1 itself.
  const inWsl = (args, input) => execFileSync('wsl.exe', ['-d', distribution, '--exec', ...args], { encoding: 'utf8', input: input ?? '', env: { ...process.env, WSL_UTF8: '1' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  inThere = inWsl
  home = inWsl(['sh', '-c', 'printf %s "$HOME"'])
  there = `${home}/moved ${Date.now().toString(36)}`
  inWsl(['mkdir', '-p', `${home}/.local/bin`])
  const write = (path, text) => inWsl(['sh', '-c', 'cat > "$1" && chmod +x "$1"', 'sh', path], text)
  // It runs on the Node the app sends there: there is none of its own.
  write(`${home}/.local/bin/claude`, '#!/bin/sh\nfor node in "$HOME"/.oyakata/host/*/node; do\n  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/claude-stand-in.mjs" "$@"\ndone\necho "no Node there" >&2\nexit 1\n')
  write(`${home}/.local/bin/claude-stand-in.mjs`, agent)
  write(`${home}/.local/bin/codex`, inWsl(['cat', `${home}/.local/bin/claude`]).replace('claude-stand-in', 'codex-stand-in'))
  write(`${home}/.local/bin/codex-stand-in.mjs`, codexStandIn)
  git(local, 'bundle', 'create', join(userData, 'first.bundle'), 'main')
  inWsl(['git', 'clone', '-q', '-b', 'main', inWsl(['wslpath', '-u', join(userData, 'first.bundle')]).trim(), there])
  writeFileSync(join(binHere, 'claude.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\claude-stand-in.mjs" %*\r\n')
} else {
  const root = realpathSync(tempFolder('move-there-'))
  home = join(root, 'there')
  there = join(home, 'work', 'moved app')
  inThere = ([file, ...args]) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  for (const path of [join(userData, '.ssh'), join(home, 'work'), join(home, 'bin')]) mkdirSync(path, { recursive: true })
  writeFileSync(join(userData, '.ssh', 'config'), 'Host dev-box\n  User me\n')
  writeFileSync(join(home, '.bashrc'), 'PATH=$HOME/bin:$PATH\n')
  writeFileSync(join(home, '.bash_profile'), '. ~/.bashrc\n')
  writeFileSync(join(home, 'bin', 'claude-stand-in.mjs'), agent)
  writeFileSync(join(home, 'bin', 'claude'), '#!/bin/sh\nexec node "$HOME/bin/claude-stand-in.mjs" "$@"\n', { mode: 0o755 })
  writeFileSync(join(home, 'bin', 'codex-stand-in.mjs'), codexStandIn)
  writeFileSync(join(home, 'bin', 'codex'), '#!/bin/sh\nexec node "$HOME/bin/codex-stand-in.mjs" "$@"\n', { mode: 0o755 })
  writeFileSync(join(binHere, 'codex'), `#!/bin/sh\nexec node '${join(binHere, 'codex-stand-in.mjs')}' "$@"\n`, { mode: 0o755 })
  writeFileSync(join(binHere, 'claude'), `#!/bin/sh\nexec node '${join(binHere, 'claude-stand-in.mjs')}' "$@"\n`, { mode: 0o755 })
  // Its settings name nothing that could ask, so the app connects again by itself.
  writeFileSync(join(binHere, 'ssh'), `#!/bin/sh\nif [ "$1" = -G ]; then printf 'user me\\nhostname dev-box\\nidentityfile ~/.ssh/id_ed25519\\n'; exit 0; fi\nfor last; do :; done\nunset CLAUDE_CONFIG_DIR CODEX_HOME\nexport HOME='${home}'\ncd && exec node '${join(binHere, 'line.mjs')}' "$last"\n`, { mode: 0o755 })
  // Apart from what runs there, as ssh is: ended, that goes on and finds its input and output closed.
  const lines = join(root, 'lines')
  mkdirSync(lines)
  writeFileSync(join(binHere, 'line.mjs'), `import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
const own = ${JSON.stringify(lines)} + '/' + process.pid
writeFileSync(own, '')
const there = spawn('/bin/sh', ['-c', process.argv[2]], { stdio: ['pipe', 'pipe', 'pipe'] })
there.stdin.on('error', () => {})
there.stdout.pipe(process.stdout)
there.stderr.pipe(process.stderr)
process.stdin.pipe(there.stdin)
there.on('close', (code) => { rmSync(own, { force: true }); process.exit(code ?? 255) })
`)
  cut = () => {
    for (const pid of readdirSync(lines)) {
      rmSync(join(lines, pid))
      process.kill(Number(pid), 'SIGKILL')
    }
  }
  stall = () => readdirSync(lines).forEach((pid) => process.kill(Number(pid), 'SIGSTOP'))
  goOn = () => readdirSync(lines).forEach((pid) => process.kill(Number(pid), 'SIGCONT'))
  hold = join(root, 'hold')
  git(home, 'clone', '-q', local, there)
  writeFileSync(join(there, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\n[ -e '${hold}' ] && touch '${hold}ing'\nwhile [ -e '${hold}' ]; do sleep 0.1; done\n`, { mode: 0o755 })
}
if (process.platform === 'win32') writeFileSync(join(binHere, 'codex.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\codex-stand-in.mjs" %*\r\n')
const machineName = distribution ?? windowsHost ?? 'dev-box'
const machine = `${distribution ? 'wsl' : 'ssh'}://${machineName}${windowsHost ? '/' : ''}`
const place = `${machine}${there}`
const systemThere = windowsHost ? 'win32' : 'linux'
/** A path or place there: Windows has two ways to write one. */
const plain = (path) => (windowsHost ? String(path).replaceAll('\\', '/').toLowerCase() : path)
/** What a file there holds: git on Windows may end its lines in its own way. */
const readThere = (path) => inThere(['cat', path]).replaceAll('\r', '')

// What is only here: a commit, changes to files, a new one, and one git ignores.
git(local, 'switch', '-q', '-c', 'fix-login')
writeFileSync(join(local, 'part', 'second.txt'), 'two\n')
git(local, 'add', '.')
git(local, 'commit', '-m', 'A commit only here')
writeFileSync(join(local, 'part', 'tracked.txt'), 'one\nand more\n')
writeFileSync(join(local, 'part', 'new file.txt'), 'new\n')
writeFileSync(join(local, '.env'), 'KEY=only-here\n')

const records = join(claudeConfig, 'projects', 'e2e-project')
mkdirSync(records, { recursive: true })
const line = (type, content, n) => `${JSON.stringify({ sessionId: CONVERSATION, cwd: join(local, 'part'), timestamp: `2026-01-01T00:00:0${n}.000Z`, uuid: `0a0b0c0d-000${n}-4000-8000-000000000000`, parentUuid: null, type, message: { role: type, content } })}\n`
const recordHere = join(records, `${CONVERSATION}.jsonl`)
writeFileSync(recordHere, line('user', 'said before the move', 1) + line('assistant', [{ type: 'text', text: 'Answered before the move' }], 2)
  + `${JSON.stringify({ sessionId: CONVERSATION, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', timestamp: '2026-01-01T00:00:03.000Z', uuid: '0a0b0c0d-0003-4000-8000-000000000000', parentUuid: null })}\n`
  + line('user', 'said after compacting', 4) + line('assistant', [{ type: 'text', text: 'Answered after compacting' }], 5))

const codexRecord = writeCodexRecord(codexHere, join(local, 'part'))

writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_there', vendor: 'claude', cwd: place, title: 'There already', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 's_moves', vendor: 'claude', cwd: join(local, 'part'), title: 'Fix the login', createdAt: 2, view: 'chat', chatOnly: true, vendorSessionId: CONVERSATION, lastActiveAt: 3 },
    { id: 's_codex', vendor: 'codex', cwd: join(local, 'part'), title: 'Tidy the login', createdAt: 3, view: 'chat', chatOnly: true, vendorSessionId: CODEX_THREAD, launch: { model: 'chosen-model' }, lastActiveAt: 2, account: { name: 'Work', folder: codexHere } },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_there', tabs: ['s_there', 's_moves', 's_codex'] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: 'claude' }, trustedFolders: [place, local], accounts: { codex: [{ name: 'Work', folder: codexHere }] } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const startsOf = (id) => starts().filter((s) => s.id === id)
const starts = () => inThere(['cat', `${home}/starts.log`]).trim().split('\n').map((l) => JSON.parse(l))
const session = (id = 's_moves') => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.find((s) => s.id === id)
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const launch = () => electron.launch({
  executablePath: electronPath, args: [appDir, ...rootArgs],
  env: { ...process.env, ...env, [pathKey]: binHere + delimiter + process.env[pathKey], CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
})
const hereNow = () => JSON.stringify([git(local, 'status', '--porcelain=v2', '--branch'), git(local, 'for-each-ref'), git(local, 'stash', 'list'), readFileSync(recordHere, 'utf8'), readdirSync(join(local, 'part'))])

let app
let page
/** Of the window open now: another one after each start. */
let tab, dialog, go, fetchIt, row
const open = async () => {
  page = await app.firstWindow({ timeout: 40_000 })
  page.setDefaultTimeout(30_000)
  await page.waitForSelector('.pane', { timeout: 40_000 })
  tab = page.locator('.tab', { hasText: 'Fix the login' })
  dialog = page.locator('.work-location')
  go = dialog.getByRole('button', { name: 'Send and move' })
  fetchIt = dialog.getByRole('button', { name: 'Fetch and move' })
  row = page.locator('.sidebar .session[data-session-id="s_moves"]')
}
/**
 * Presses it after a move that failed. The chat is started again then, which the dialog does not wait
 * for: until it has, the app says to wait, and nothing is moved. As a person would, it is pressed again.
 */
const pressAgain = async (button) => {
  for (const end = Date.now() + 60_000; ; ) {
    await button.click()
    await page.waitForTimeout(500)
    // While it moves the button has another name, and what was said last is still there.
    const refused = (await button.count()) === 1 && (await dialog.getByRole('alert').allInnerTexts()).some((text) => text.includes('Wait for Claude to finish'))
    if (!refused || Date.now() > end) return
  }
}
const pane = async () => (await page.locator('.pane').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(-900)
const chat = () => page.locator('.pane .chat-list').first().innerText()
// The whole conversation, not only what is drawn: the rows far from the view are not. Read from its top to its end,
// half a view at a time, each view joined to the rows it shares with the one before, so that a row said twice counts twice.
const joined = (views) => {
  let rows = views[0]
  let start = 0
  for (const view of views.slice(1)) {
    // Each view starts no higher than the one before it.
    const from = rows.findIndex((_, at) => at >= start && view.slice(0, rows.length - at).every((text, i) => text === rows[at + i]))
    if (from < 0) return null
    rows = [...rows, ...view.slice(rows.length - from)]
    start = from
  }
  return rows
}
const wholeChat = async () => {
  const views = await page.locator('.pane .chat-list').first().evaluate(async (el) => {
    const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const to = async (top) => {
      el.scrollTop = top
      el.dispatchEvent(new Event('scroll'))
      await drawn()
    }
    const isSpace = (row) => row.classList.contains('chat-history-space')
    const rows = () => {
      const all = [...el.children]
      const below = all.findLastIndex(isSpace)
      return (below > 0 ? all.slice(0, below) : all).filter((row) => !isSpace(row)).map((row) => row.innerText)
    }
    // The space above is a guess of its height: the top is reached once nothing is left above.
    for (let i = 0; i < 40 && (i === 0 || el.scrollTop > 0 || (el.firstElementChild && isSpace(el.firstElementChild))); i++) await to(0)
    const views = [rows()]
    for (let i = 0; i < 200 && el.scrollTop + el.clientHeight < el.scrollHeight - 1; i++) {
      await to(el.scrollTop + el.clientHeight / 2)
      views.push(rows())
    }
    await to(el.scrollHeight)
    return views
  })
  // None when it changed while it was read: the caller reads it again.
  return joined(views)?.join('\n') ?? ''
}
const say = async (text) => {
  const box = page.locator('.composer textarea').first()
  await until(() => box.isEnabled())
  await box.fill(text)
  await box.press('Enter')
}
const reopen = async (meanwhile) => {
  await closeApp(app)
  meanwhile?.()
  app = await launch()
  await open()
}
try {
  usePath()
  app = await launch()
  await open()
  check('a chat there starts, so the machine is reached', await until(() => starts().length === 1, 240_000), await pane())
  await tab.click()
  await until(async () => (await chat()).includes('Answered before the move'))
  await until(async () => (await page.locator('.composer textarea').first().isEnabled()) && (await page.locator('.composer .stop').count()) === 0)
  const before = hereNow()

  await tab.click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Change working location…').click()
  await dialog.locator('select').waitFor()
  check('a session of this computer names no machine', (await page.locator('.sidebar .session[data-session-id="s_moves"] .s-machine').count()) === 0)
  const options = await dialog.locator('optgroup[label="A new worktree on another machine"] option').allInnerTexts()
  check('the project there is among the destinations, with its machine', options.length === 1 && options[0].includes(machineName), options.join())
  await dialog.locator('select').selectOption(place)
  check('it is looked at, and can be moved', await until(() => go.isEnabled(), 90_000), await dialog.innerText())
  const words = (await dialog.innerText()).replace(/\s+/g, ' ')
  check('what is sent is listed', /record of this conversation \(\d KB\)/.test(words) && words.includes('Commits not there yet: 1') && words.includes('Files with uncommitted changes: 2'), words)
  check('and what is not', words.includes('repositories inside this one: 1'), words)
  check('it says what a record holds, the first time', words.includes('Send it only if you trust'), words)
  await dialog.locator('.move-sends details').last().locator('summary').click()
  check('by name when opened', (await dialog.innerText()).includes('.env'), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'move-to-machine-dialog.png')).catch(() => {})
  check('nothing was sent or changed by looking', hereNow() === before && starts().length === 1 && session().cwd === join(local, 'part'))

  // One that fails there: a file is where the folder of its worktrees would be.
  inThere(['mkdir', '-p', `${there}/.claude`])
  inThere(['touch', `${there}/.claude/worktrees`])
  await go.click()
  check('a move that fails says so', await until(async () => (await dialog.getByRole('alert').count()) === 1, 120_000), await dialog.innerText())
  const sentThere = () => inThere(['find', `${home}/.oyakata`, '-name', 'conversation.jsonl', '-o', '-name', 'move.bundle']).trim()
  check('nothing sent for it stays there', await until(() => sentThere() === ''), sentThere())
  const branches = inThere(['git', '-C', there, 'for-each-ref', '--format=%(refname)'])
  check('nor its branch', !branches.includes('fix-login') && !branches.includes('refs/oyakata'), branches)
  check('and the chat goes on here', session().cwd === join(local, 'part') && session().vendorSessionId === CONVERSATION && hereNow() === before && starts().length === 1, JSON.stringify(session()))
  inThere(['rm', `${there}/.claude/worktrees`])
  await until(async () => (await page.locator('.composer textarea').first().isEnabled()) && (await page.locator('.composer .stop').count()) === 0)
  await until(() => go.isEnabled(), 90_000)

  // One cut off in the middle: its worktree is being made there.
  if (cut) {
    writeFileSync(hold, '')
    await pressAgain(go)
    await until(() => existsSync(`${hold}ing`), 60_000)
    cut()
    check('a move that is cut off says that it is not known what is there', await until(async () => (await dialog.getByRole('alert').innerText()).includes('The worktree may be there all the same.')), await dialog.innerText())
    // Longer than anything else there is waited for.
    await new Promise((r) => setTimeout(r, 6000))
    rmSync(hold)
    const leftThere = () => inThere(['git', '-C', there, 'for-each-ref', '--format=%(refname)']) + inThere(['git', '-C', there, 'worktree', 'list'])
    check('what was made for it is taken back there', await until(() => !/fix-login|refs\/oyakata/.test(leftThere())), leftThere())
    check('and the chat goes on here too', session().cwd === join(local, 'part') && session().vendorSessionId === CONVERSATION && hereNow() === before, JSON.stringify(session()))
    await until(async () => (await page.locator('.composer textarea').first().isEnabled()) && (await page.locator('.composer .stop').count()) === 0)
    // The dialog looked there before it was taken back: that is looked at again.
    await dialog.locator('select').selectOption(place)
    await until(() => go.isEnabled(), 90_000)
  }

  // The page hears of the change to the session late, as it can on a busy computer.
  await app.evaluate(({ BrowserWindow }) => {
    for (const { webContents } of BrowserWindow.getAllWindows()) {
      const send = webContents.send
      webContents.send = (channel, ...args) => void (channel === 'state:patched' ? setTimeout(() => send.call(webContents, channel, ...args), 1500) : send.call(webContents, channel, ...args))
      setTimeout(() => { webContents.send = send }, 60_000)
    }
  })
  await pressAgain(go)
  check('the dialog closes once it is there', await until(async () => (await dialog.count()) === 0, 120_000), await dialog.innerText().catch(() => ''))
  const tree = `${there}/.claude/worktrees/fix-login`
  check('the session is in a worktree there, in the same folder of it', await until(() => plain(session().cwd) === plain(`${machine}${tree}/part`)), JSON.stringify(session()))
  check('its row in the sidebar names the machine', await until(async () => (await row.locator('.s-machine').innerText()) === machineName), await row.innerText())
  // The name is put in the row by hand: the machine of this check has a short one.
  const long = await row.locator('.s-machine').evaluate((el) => {
    const name = el.textContent
    el.textContent = 'ubuntu@build-server-01.example.internal'
    const widths = { title: el.previousElementSibling.getBoundingClientRect().width, machine: el.getBoundingClientRect().width, whole: el.scrollWidth }
    el.textContent = name
    return widths
  })
  check('a long name of a machine is cut before the title is', long.title >= 50 && long.machine > 0 && long.machine < long.whole, JSON.stringify(long))
  check('its agent goes on there from the file with the conversation', await until(() => starts().length === 2, 60_000), await pane())
  const second = starts()[1]
  const id = session().vendorSessionId
  check('in a copy with an ID of its own', second?.fork && second.resume.endsWith('.jsonl') && plain(second.cwd) === plain(`${tree}/part`) && second.id === id && id !== CONVERSATION, JSON.stringify(second))
  check('what was said before shows there', await until(async () => (await chat()).includes('Answered before the move'), 60_000), await pane())
  await captureWindow(app, join(shotsDir, 'move-to-machine-there.png')).catch(() => {})
  const gitThere = (...args) => inThere(['git', '-C', tree, ...args])
  check('its commit is there, on the same branch', gitThere('log', '-1', '--format=%s %D').trim() === 'A commit only here HEAD -> fix-login', gitThere('log', '-1', '--format=%s %D'))
  check('its changes are there, still not committed', gitThere('status', '--porcelain').trimEnd() === ' M part/tracked.txt\n?? "part/new file.txt"', gitThere('status', '--porcelain'))
  check('with what was in them', readThere(`${tree}/part/tracked.txt`) === 'one\nand more\n')
  check('and the file git ignores is not', !gitThere('status', '--porcelain', '--ignored').includes('.env'))
  check('here nothing changed', hereNow() === before)

  // Closed before anything was said there: its own record is not written yet.
  await reopen()
  check('opened again, it goes on from the same file', await until(() => startsOf(id).length === 2, 90_000) && startsOf(id)[1].fork, JSON.stringify(starts()))
  check('and shows the conversation', await until(async () => (await chat()).includes('Answered before the move'), 60_000), await pane())
  await say('hello there')
  check('what is said there is answered there', await until(async () => (await chat()).includes(`Got it: hello there on ${systemThere}`), 60_000), await pane())
  check('the message sent is in the conversation once, and no longer shown as being sent', await until(async () => (await page.locator('.chat-sent-card').count()) === 0 && (await chat()).split('hello there').length === 3, 15_000), await pane())
  const once = (all) => ['Answered before the move', 'Answered after compacting'].every((text) => all.split(text).length === 2)
  check('with what came before it, once, also from before it was compacted', await until(async () => once(await wholeChat())), await pane())

  if (stall) {
    const card = page.locator('.chat-sent-card')
    const back = card.getByText('Put back in the box')
    stall()
    await say('held up')
    check('a message held up on its way says that it is not known whether it arrived', await until(async () => (await card.innerText()).includes('Not known yet whether it arrived'), 20_000), await pane())
    // Longer than a message on this computer is given.
    await new Promise((r) => setTimeout(r, 9000))
    check('and is not offered to be sent again', (await back.count()) === 0, await pane())
    goOn()
    check('it arrives once the connection goes on', await until(async () => (await chat()).includes('Got it: held up on linux') && (await card.count()) === 0), await pane())
    check('and only once', (await chat()).split('Got it: held up').length === 2, await pane())
    await page.clock.install()
    await say('not taken in')
    await until(async () => (await card.count()) === 1)
    await page.clock.fastForward(9000)
    check('one that does not show says so too', await until(async () => (await card.innerText()).includes('Not known yet whether it arrived')), await pane())
    for (let n = 1; n <= 5; n++) {
      await say(`going on ${n}`)
      await until(async () => (await chat()).includes(`Got it: going on ${n} on linux`) && (await card.count()) === 1)
      if (n === 5) check('it is not offered to be sent again before its time', (await back.count()) === 0, await pane())
      await page.clock.fastForward(17_000)
    }
    check('with others sent after it, it is offered to be sent again a minute and a half after it was sent', await until(async () => (await card.innerText()).includes('Not delivered?') && await back.isVisible(), 20_000), await pane())
    await back.click()
    check('and goes back in the box', await until(async () => (await card.count()) === 0 && (await page.locator('.composer textarea').first().inputValue()) === 'not taken in'), await pane())
    stall()
    await say('never arrived')
    await until(async () => (await card.innerText()).includes('Not known yet whether it arrived'), 20_000)
    cut()
    check('once the connection is lost, it is offered to be sent again', await until(async () => (await card.innerText()).includes('Not delivered?') && await back.isVisible(), 20_000), await pane())
    // Closed before that, the app could not end the agent there, and would take it up again as it runs.
    check('and the chat is reconnected by itself', await until(async () => (await page.locator('.sidebar .status', { hasText: 'Reconnecting…' }).count()) === 0 && (await page.locator('.composer textarea').first().isEnabled()), 60_000), await pane())
  }

  await reopen()
  check('from then on it is resumed by its ID', await until(() => startsOf(id).at(-1).resume === id && !startsOf(id).at(-1).fork, 90_000), JSON.stringify(starts()))
  check('and shows both', await until(async () => (await wholeChat()).includes('Answered before the move') && (await wholeChat()).includes('Got it: hello there'), 60_000), await pane())
  check('the record here is as it was', hereNow() === before)

  // Back to this computer, with a commit and a change made there.
  inThere(['sh', '-c', 'cd "$1" && printf "made there\\n" > part/there.txt && git add part/there.txt && git -c user.name=Fixture -c user.email=fixture@example.test commit -qm "A commit only there" && printf "and there\\n" >> part/tracked.txt', 'sh', tree])
  const thereNow = () => [gitThere('status', '--porcelain=v2', '--branch'), gitThere('for-each-ref'), gitThere('stash', 'list'), inThere(['cat', `${tree}/part/tracked.txt`])].join('\n')
  const leftThere = thereNow()
  const leftHere = () => JSON.stringify([git(local, 'status', '--porcelain=v2', '--branch'), git(local, 'rev-parse', 'fix-login', 'main'), git(local, 'stash', 'list'), readFileSync(recordHere, 'utf8'), readFileSync(join(local, 'part', 'tracked.txt'), 'utf8'), readdirSync(join(local, 'part'))])
  const wasHere = leftHere()
  const isHereNow = () => session().cwd.startsWith(local)
  const atRest = () => until(async () => (await page.locator('.composer textarea').first().isEnabled()) && (await page.locator('.composer .stop').count()) === 0)
  await atRest()
  await tab.click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Change working location…').click()
  check('the project it left is chosen to come back to, and it can', await until(() => fetchIt.isEnabled(), 90_000) && (await dialog.locator('select').inputValue()) === join(local, 'part'), await dialog.innerText())
  const comes = (await dialog.innerText()).replace(/\s+/g, ' ')
  check('no account is named where there is only one', !comes.includes('Account'), comes)
  check('what comes is listed', /record of this conversation \(\d KB\)/.test(comes) && comes.includes('Commits not here yet: 1') && comes.includes('Files with uncommitted changes: 2'), comes)
  await captureWindow(app, join(shotsDir, 'move-back-dialog.png')).catch(() => {})
  check('nothing was changed by looking', thereNow() === leftThere && leftHere() === wasHere && plain(session().cwd) === plain(`${machine}${tree}/part`))

  // One that fails here: a file is where the folder of the worktrees would be.
  mkdirSync(join(local, '.claude'), { recursive: true })
  writeFileSync(join(local, '.claude', 'worktrees'), '')
  await fetchIt.click()
  check('a move back that fails says so', await until(async () => (await dialog.getByRole('alert').count()) === 1, 120_000) && !(await dialog.getByRole('alert').innerText()).includes('did not stop'), await dialog.innerText())
  rmSync(join(local, '.claude'), { recursive: true })
  const kept = () => (existsSync(join(userData, 'carried')) ? readdirSync(join(userData, 'carried')) : [])
  check('and leaves nothing here', leftHere() === wasHere && !git(local, 'for-each-ref', '--format=%(refname)').includes('fix-login-2') && !git(local, 'for-each-ref').includes('refs/oyakata') && kept().length === 0, kept().join())
  check('and the chat goes on there', session().vendorSessionId === id && plain(session().cwd) === plain(`${machine}${tree}/part`) && thereNow() === leftThere, JSON.stringify(session()))
  await atRest()
  await until(() => fetchIt.isEnabled(), 90_000)

  await pressAgain(fetchIt)
  check('once back, it says so', await until(async () => (await dialog.innerText()).includes('The chat is back on this computer'), 120_000), await dialog.innerText().catch(() => ''))
  check('and where the folder there still is', plain(await dialog.innerText()).includes(plain(`${machine}${tree}`)), await dialog.innerText())
  check('and that the one it once left here is too', (await dialog.innerText()).includes(`as it was\n${join(local, 'part')}`), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'move-back-done.png')).catch(() => {})
  await dialog.getByRole('button', { name: 'Close' }).click()
  const newTree = join(local, '.claude', 'worktrees', 'fix-login-2')
  check('the session is in a new worktree here, in the same folder of it', await until(() => session().cwd === join(newTree, 'part')), JSON.stringify(session()))
  check('and no longer names where it came from', session().movedFrom === undefined && session().worktreeOnBranch?.path === newTree && session().earlierVendorSessionIds?.at(-1) === id, JSON.stringify(session()))
  check('its row names no machine', await until(async () => (await row.locator('.s-machine').count()) === 0))
  const startsHere = () => (existsSync(join(userData, 'starts.log')) ? readFileSync(join(userData, 'starts.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  const backId = session().vendorSessionId
  check('its agent goes on here from the file with the conversation', await until(() => startsHere().some((s) => s.id === backId && s.fork && s.resume.endsWith('conversation.jsonl')), 60_000), JSON.stringify(startsHere()))
  const whole = (all) => ['Answered before the move', 'Answered after compacting', `Got it: hello there on ${systemThere}`].every((text) => all.split(text).length === 2)
  check('all that was said shows, once', await until(async () => whole(await wholeChat()), 60_000), await pane())
  check('the commit made there is here', git(newTree, 'log', '-1', '--format=%s %D') === 'A commit only there HEAD -> fix-login-2', git(newTree, 'log', '-1', '--format=%s %D'))
  check('its changes are here, still not committed', git(newTree, 'status', '--porcelain') === 'M part/tracked.txt\n?? "part/new file.txt"', git(newTree, 'status', '--porcelain'))
  check('with what was in them', readFileSync(join(newTree, 'part', 'tracked.txt'), 'utf8').replaceAll('\r', '') === 'one\nand more\nand there\n')
  check('the folder it once left is as it was', leftHere() === wasHere)
  check('and so is the one there', thereNow() === leftThere)

  // The session saved without that file: the file is found again by the conversation it is of.
  await atRest()
  const cameIn = session().carried
  await reopen(() => {
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    delete saved.sessions.find((s) => s.id === 's_moves').carried
    writeFileSync(stateFile, JSON.stringify(saved))
  })
  check('saved without the file it came back in, it still goes on from it', await until(() => startsHere().filter((s) => s.id === backId && s.fork).length === 2, 90_000), JSON.stringify(startsHere()))
  check('and shows all that was said, once', await until(async () => whole(await wholeChat()), 60_000), await pane())

  await say('home again')
  check('what is said here is answered here', await until(async () => (await chat()).includes(`Got it: home again on ${process.platform}`), 60_000), await pane())
  check('with all that came before it, once', await until(async () => whole(await wholeChat())), await pane())
  await reopen()
  check('from then on it is resumed by its ID', await until(() => startsHere().filter((s) => s.id === backId).at(-1)?.resume === backId, 90_000), JSON.stringify(startsHere()))
  check('and still shows it all, once', await until(async () => whole(await wholeChat()) && (await chat()).includes('Got it: home again'), 60_000), await pane())
  check('the session names that file again', !!cameIn && session().carried === cameIn, JSON.stringify([cameIn, session().carried]))
  check('the file it came in stays while the session names it', kept().length === 1 && kept()[0] === backId, kept().join())

  // And there once more: what was said before it was compacted is in the file it came back in.
  await atRest()
  await tab.click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Change working location…').click()
  await dialog.locator('select').selectOption(place)
  check('it can go there again', await until(() => go.isEnabled(), 90_000), await dialog.innerText())
  await go.click()
  check('and is there', await until(() => session().cwd.startsWith(machine) && session().vendorSessionId !== backId, 120_000), await dialog.innerText().catch(() => ''))
  check('with all that was said, once', await until(async () => whole(await wholeChat()) && (await chat()).includes('Got it: home again'), 60_000), await pane())

  // As one that left with an account no longer in the settings: it goes on with the one chosen in the project.
  await atRest()
  check('the account it had here is kept with where it came from', session().movedFrom?.account === null && !session().account, JSON.stringify(session()))
  mkdirSync(claudeWork, { recursive: true })
  await reopen(() => {
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const work = { name: 'Work', folder: claudeWork }
    saved.settings.accounts.claude = [work]
    // By the project's folder as the app writes it there: on Windows in small letters, with slashes.
    saved.settings.rememberedAccounts = { [process.platform === 'win32' ? local.replaceAll('\\', '/').toLowerCase() : local]: { claude: claudeWork } }
    saved.sessions.find((s) => s.id === 's_moves').movedFrom.account = { name: 'Before', folder: join(userData, 'claude-before') }
    writeFileSync(stateFile, JSON.stringify(saved))
  })
  await until(async () => (await wholeChat()).includes('Got it: home again'), 60_000)
  // The host there was just started. Where taskkill is refused, it takes some five seconds to find out (childEnd.ts),
  // and an agent asked to end meanwhile ends later than a move waits for it.
  if (windowsHost) await page.waitForTimeout(10_000)

  // The worktree it left is removed meanwhile: it comes back to a new one of the same repository.
  await atRest()
  git(local, 'worktree', 'remove', '--force', newTree)
  await tab.click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Change working location…').click()
  check('it can come back though the worktree it left is gone', await until(() => fetchIt.isEnabled(), 90_000), await dialog.innerText())
  check('the account it goes on with is named', (await dialog.innerText()).replace(/\s+/g, ' ').includes('Account Work'), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'move-back-account.png')).catch(() => {})
  await fetchIt.click()
  await until(async () => (await dialog.innerText()).includes('The chat is back on this computer'), 120_000)
  check('and no folder is named that is not there', !(await dialog.innerText()).includes('before the move'), await dialog.innerText())
  await dialog.getByRole('button', { name: 'Close' }).click()
  check('with all that was said, once, here too', await until(async () => isHereNow() && whole(await wholeChat()) && (await chat()).includes('Got it: home again'), 60_000), await pane())
  check('it goes on with that account', session().account?.folder === claudeWork && (await until(() => plain(startsHere().at(-1).home) === plain(claudeWork))), JSON.stringify([session(), startsHere().at(-1)]))

  // On a branch of its own: the one before went on there.
  git(local, 'switch', '-q', '-c', 'tidy-login')
  await checkCodexMove({ app, page, check, until, title: 'Tidy the login', session: () => session('s_codex'), place, machine, there, inThere, codexHere, codexThere: `${home}/.codex`, record: codexRecord, plain, say, shotsDir, systemThere, userData })
} catch (err) {
  check('the check ran to its end', false, String(err?.stack ?? err))
  await captureWindow(app, join(shotsDir, 'move-to-machine-failed.png')).catch(() => {})
} finally {
  try {
    if (app) await closeApp(app)
  } finally {
    restore()
  }
}
console.log(failed ? `\n${failed} failed` : '\nAll passed')
process.exit(failed ? 1 : 0)
