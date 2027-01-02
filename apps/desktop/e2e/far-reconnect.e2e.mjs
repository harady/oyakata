// End-to-end check of a connection to another machine that goes and is made again by itself
// (src/main/machineBack.ts): what runs there is taken up where it is, ten times over. A message sent
// before a cut arrives once, what is typed in a terminal meanwhile reaches it, a session that ended meanwhile is not started, and the programs that
// connect do not add up. While it is away, a session reads as reconnecting and not as ended. A
// machine that turns the app away is not tried again till the person does it. Hidden like layout.e2e.mjs.
//
// On Linux and macOS the other machine is this one, with another home folder, behind a stand-in for
// `ssh` that runs what it is given in a shell here. On Windows it is this one through its own OpenSSH
// server, as for ssh-windows-chat.e2e.mjs; without a host named, it passes there. No real agent is
// started: `claude` there is a small stand-in that speaks stream-json.
//
//   pnpm build && node e2e/far-reconnect.e2e.mjs [<host>]

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const windows = process.platform === 'win32'
const host = windows ? process.argv[2] || null : 'dev-box'
if (!host) {
  console.log('skipped: no host of ~/.ssh/config named')
  process.exit(0)
}
const CUTS = 10

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const run = (file, args) => execFileSync(file, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] })
const there = (script) => run('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]).trim()

const root = windows ? join(there('$env:USERPROFILE'), `oyakata-reconnect-${Date.now().toString(36)}`) : realpathSync(tempFolder('far-reconnect-'))
const [home, bin, down, refuses, jumps, tries] = ['home', 'bin', 'down', 'refuses', 'jumps', 'tries'].map((name) => join(root, name))
const folder = (name) => join(root, name)
for (const name of [join('home', '.ssh'), 'bin', 'chat', 'shell', 'ends']) mkdirSync(folder(name), { recursive: true })

// Answers each message after two seconds, so that a turn can be under way as the connection goes.
const agent = `const { appendFileSync, mkdirSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.200 (Claude Code)'); process.exit(0) }
appendFileSync('started.log', process.pid + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-reconnect')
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
    if (m.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
      continue
    }
    if (m.type !== 'user') continue
    const content = m.message.content
    const said = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync('received.log', said + '\\n')
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: said }] } })
    setTimeout(() => {
      const mid = 'msg_' + randomUUID()
      const message = { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text: 'Answer to ' + said + '.' }], usage: { input_tokens: 2, output_tokens: 3 } }
      record({ type: 'assistant', message })
      out({ type: 'assistant', parent_tool_use_id: null, message })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }, 2000)
  }
})
`
writeFileSync(join(bin, 'claude.js'), agent)
let env = { ...process.env }
let putBack = () => {}
if (windows) {
  const hosts = join(there('$env:USERPROFILE'), '.oyakata', 'host')
  const node = readdirSync(hosts).find((name) => name.startsWith('node-v') && existsSync(join(hosts, name, 'node.exe')))
  if (!node) throw new Error(`No Node in ${hosts}: far-windows.e2e.mjs runs first`)
  copyFileSync(join(hosts, node, 'node.exe'), join(bin, 'node.exe'))
  writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nSETLOCAL\r\n"%~dp0\\node.exe"  "%~dp0\\claude.js" %*\r\n')
  const text = (value) => `'${value.replace(/'/g, "''")}'`
  const before = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
  there(`[Environment]::SetEnvironmentVariable('Path', ${text(`${bin};${before}`)}, 'User')`)
  putBack = () => there(`[Environment]::SetEnvironmentVariable('Path', ${before ? text(before) : '$null'}, 'User')`)
} else {
  const own = join(root, 'own')
  mkdirSync(join(own, '.ssh'), { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${join(bin, 'claude.js')}' "$@"\n`, { mode: 0o755 })
  for (const name of ['.profile', '.bash_profile', '.zprofile', '.bashrc', '.zshrc']) writeFileSync(join(home, name), `PATH='${bin}':$PATH\n`)
  mkdirSync(join(root, 'ours'))
  // The app takes PATH from the person's login shell; macOS puts the system's folders first there.
  for (const name of ['.profile', '.bash_profile', '.zprofile', '.bashrc', '.zshrc']) writeFileSync(join(own, name), `PATH='${join(root, 'ours')}':$PATH\n`)
  // Its settings, when asked for them; else what it is given is run here, unless the machine is away.
  writeFileSync(join(root, 'ours', 'ssh'), `#!/bin/sh
if [ "$1" = -G ]; then printf 'user me\\nhostname dev-box\\nidentityfile ~/.ssh/id_ed25519\\n'; if [ -e '${jumps}' ]; then echo 'proxyjump gate'; fi; exit 0; fi
printf '%s\\n' "$(echo "\${SSH_ASKPASS_REQUIRE:-asks} $*" | tr '\\n' ' ' | cut -c1-2000)" >> '${tries}'
if [ -e '${refuses}' ]; then cat '${refuses}' >&2; exit 255; fi
if [ -e '${down}' ]; then echo 'ssh: connect to host dev-box port 22: Network is unreachable' >&2; exit 255; fi
for last; do :; done
export HOME='${home}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })
  env = { ...env, HOME: own, PATH: `${join(root, 'ours')}${delimiter}${process.env.PATH}` }
}

const place = (name) => (windows ? `ssh://${host}/${folder(name).replaceAll('\\', '/')}` : `ssh://${host}${folder(name)}`)
const pane = (id) => ({ kind: 'pane', id: `p_${id}`, sessionId: `s_${id}` })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_chat', vendor: 'claude', cwd: place('chat'), title: 'The chat', createdAt: 3, view: 'chat', chatOnly: true },
    { id: 's_shell', vendor: 'shell', cwd: place('shell'), title: 'The shell', createdAt: 2 },
    { id: 's_ends', vendor: 'shell', cwd: place('ends'), title: 'The one that ends', createdAt: 1 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: ['chat', 'shell', 'ends'].map(pane) } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place('chat')] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const read = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}
const lines = (file) => read(file).split('\n').filter(Boolean)
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' } })
const appPid = await app.evaluate(() => process.pid)
/** The programs through which the app reaches that machine: `kind` for those of one kind only. */
const connections = (kind = '') => {
  if (windows) return run('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${appPid} and Name='ssh.exe'" | Where-Object CommandLine -Match 'oyakata.*${kind}' | ForEach-Object ProcessId`]).split(/\s+/).filter(Boolean).map(Number)
  return run('ps', ['-axo', 'pid=,command=']).split('\n').filter((line) => line.includes(`${home}/.oyakata/`) && /(connect|far)\.js/.test(line) && line.includes(kind)).map((line) => Number(line.trim().split(/\s+/)[0]))
}
const cut = () => {
  const open = connections()
  for (const pid of open) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // It ended with another.
    }
  }
  return open.length
}

try {
  const page = await app.firstWindow({ timeout: 60_000 })
  page.setDefaultTimeout(30_000)
  const paneOf = (title) => page.locator('.pane').filter({ has: page.locator('.tab', { hasText: title }) })
  const [chat, shell, ends] = ['The chat', 'The shell', 'The one that ends'].map(paneOf)
  const box = chat.locator('.composer textarea')
  const screen = (of) => of.locator('.xterm-rows').innerText()
  const restarts = (of) => of.getByRole('button', { name: 'Restart', exact: true }).count()
  const reconnecting = () => page.locator('.sidebar .status', { hasText: 'Reconnecting…' }).count()
  const all = async () => ({ chat: (await chat.innerText()).slice(-300), shell: (await screen(shell)).slice(-300), ends: (await screen(ends)).slice(-300), badges: await page.locator('.sidebar .status').allInnerTexts() })
  const said = async () => JSON.stringify(await all().catch((e) => String(e)))
  const type = async (of, text) => {
    await of.locator('.xterm').click()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  /** The process a shell is, as it says itself; \`word\` tells this answer from an earlier one. */
  const pidOf = async (of, word) => {
    await type(of, windows ? `"${word}=$PID="` : `echo "${word}=$$="`)
    let pid = 0
    await until(async () => (pid = Number(new RegExp(`${word}=(\\d+)=`).exec((await screen(of)).replace(/\s/g, ''))?.[1])) > 0)
    return pid
  }
  const send = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  const received = (text) => lines(join(folder('chat'), 'received.log')).filter((line) => line === text).length
  const starts = () => lines(join(folder('chat'), 'started.log')).length

  check('the chat starts there', await until(async () => starts() === 1 && (await box.isEnabled()), 240_000), await said())
  await send('hello 0')
  check('and answers', await until(async () => (await chat.innerText()).includes('Answer to hello 0.')), await said())
  const shellPid = await pidOf(shell, 'one')
  const endsPid = await pidOf(ends, 'two')
  check('two shells run there', shellPid > 0 && endsPid > 0, await said())
  /** The tries of its own, which let ssh ask nothing. */
  const tried = () => lines(tries).filter((line) => line.startsWith('never '))
  // How it gets there is asked of ssh once it is reached; without the answer, it is not automatic.
  await wait(2000)
  if (failed) throw new Error('nothing to cut')
  const atFirst = connections('connect').length

  for (let n = 1; n <= CUTS; n++) {
    const away = !windows && n % 3 === 1
    const triedBefore = tried().length
    await send(`hello ${n}`)
    check(`cut ${n}: a message goes`, await until(() => received(`hello ${n}`) === 1), await said())
    if (away) writeFileSync(down, '')
    check(`cut ${n}: the connection is cut`, cut() > 0)
    if (away) {
      check(`cut ${n}: the sessions read as reconnecting`, await until(async () => (await reconnecting()) === (n > 4 ? 2 : 3), 10_000), await said())
      if (n === 1) {
        // The words are measured in the other language too, put in their place for a moment.
        const past = await page.evaluate(() => ['Reconnecting…', '再接続中…'].flatMap((words) => [...document.querySelectorAll('.sidebar .session .status .st-word')].map((word) => {
          const was = word.textContent
          word.textContent = words
          const over = Math.round(word.closest('.status').getBoundingClientRect().right - word.closest('.session').getBoundingClientRect().right)
          word.textContent = was
          return over
        })))
        check('and the mark that says so stays within its row', past.length >= 6 && past.every((over) => over <= 0), JSON.stringify(past))
        mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
        await page.screenshot({ path: join(appDir, '../../.scratch/e2e/far-reconnect.png'), timeout: 10_000 }).catch((err) => console.log('no picture: ' + err))
      }
      check(`cut ${n}: the chat says so`, (await chat.innerText()).includes(`The connection to ${host} was lost. Reconnecting…`), await said())
      check(`cut ${n}: and nothing reads as exited`, (await page.locator('.sidebar .status', { hasText: 'Exited' }).count()) === (n > 4 ? 1 : 0), await said())
      // Typed while it is away, it waits for the shell that runs on there.
      await type(shell, `echo "early${n}=$$="`)
      // Back as soon as one try has failed: each one more lengthens the waits after the later cuts too
      // (see machineReconnect.ts), and that of the third would be half a minute.
      if (n === 1) check('cut 1: a try fails while it is away', await until(() => tried().length > triedBefore), lines(tries).slice(-5).join('\n').slice(0, 2000))
      else await wait(2500)
    }
    check(`cut ${n}: no line says that sessions stopped`, (await page.locator('.host-stopped').count()) === 0)
    if (n === 4) process.kill(endsPid, 'SIGKILL')
    if (away) rmSync(down)
    const back = async () => (await reconnecting()) === 0 && (await box.isEnabled()) && !(await restarts(chat)) && !(await restarts(shell))
    // Cut again and again within a minute, the waits grow (see machineReconnect.ts): Restart
    // then tries at once, and so does a network that is there again.
    if (n > 3 && !(await until(back, 4_000))) {
      if (n % 2) await shell.getByRole('button', { name: 'Restart', exact: true }).click().catch(() => {})
      else await page.evaluate(() => window.dispatchEvent(new Event('online')))
    }
    check(`cut ${n}: they come back${n > 3 ? '' : ' by themselves'}`, await until(back), await said())
    check(`cut ${n}: the answer shows`, await until(async () => (await chat.innerText()).includes(`Answer to hello ${n}.`)), await said())
    check(`cut ${n}: the message arrived once`, received(`hello ${n}`) === 1, read(join(folder('chat'), 'received.log')))
    check(`cut ${n}: the same agent runs`, starts() === 1, read(join(folder('chat'), 'started.log')))
    check(`cut ${n}: and the same shell`, (await pidOf(shell, `again${n}`)) === shellPid, await said())
    if (away) check(`cut ${n}: what was typed there meanwhile reached it`, (await screen(shell)).replace(/\s/g, '').includes(`early${n}=${shellPid}=`), await said())
    if (n < 4) check(`cut ${n}: and the other`, (await pidOf(ends, `other${n}`)) === endsPid, await said())
    if (n === 4) check('one that ended meanwhile is not started, and offers Restart', (await until(async () => (await restarts(ends)) === 1)) && (await screen(ends)).replace(/\s+/g, '').includes('Restartconnectsagain.'), await said())
  }
  check('nothing was started in place of the one that ended', (await restarts(ends)) === 1 && !alive(endsPid), await said())
  check('the connections did not add up', await until(() => connections('connect').length === atFirst), `${atFirst} at first, now ${connections('connect').length}`)

  if (!windows) {
    check('its own tries could not have asked for a passphrase in a window', tried().length >= CUTS && tried().every((line) => line.includes('BatchMode=yes')), lines(tries).slice(-20).join('\n').slice(0, 2000))
    // Turned away: not tried again, but offered, with why. A changed host key is not passed over by Restart either.
    for (const [what, ssh, words] of [
      ['its key is not taken', 'me@dev-box: Permission denied (publickey).\n', 'The machine did not accept the key or password, so Oyakata stopped trying. Check them, then press Restart.'],
      ['its host key has changed', '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n', 'The machine’s host key has changed, so Oyakata stopped trying. Make sure it is the right machine and update its old key in known_hosts, then press Restart.'],
    ]) {
      writeFileSync(refuses, ssh)
      cut()
      check(`${what}: the sessions offer Restart, and say why`, await until(async () => (await restarts(chat)) === 1 && (await reconnecting()) === 0 && (await chat.innerText()).includes(words)), await said())
      check(`${what}: in a terminal too`, await until(async () => (await screen(shell)).replace(/\s+/g, '').includes(words.replace(/\s+/g, ''))), await said())
      check(`${what}: and does not say that Restart alone connects`, !(await chat.innerText()).includes('Restart connects again'), await said())
      const before = tried().length
      await wait(6000)
      check(`${what}: it is not tried again`, tried().length === before, tried().slice(before).join('\n').slice(0, 2000))
      if (what.includes('host key')) {
        await shell.getByRole('button', { name: 'Restart', exact: true }).click()
        check(`${what}: Restart does not connect either`, await until(async () => (await screen(shell)).replace(/\s+/g, '').includes('Hostkeyverificationfailed.')), await said())
        check(`${what}: and nothing told ssh to pass over it`, !read(tries).includes('StrictHostKeyChecking') && !read(tries).includes('KnownHosts'))
      }
      rmSync(refuses)
      if (what.includes('host key')) break
      await shell.getByRole('button', { name: 'Restart', exact: true }).click()
      check(`${what}: accepted again, they come back`, await until(async () => !(await restarts(chat)) && !(await restarts(shell)) && (await box.isEnabled()), 60_000), await said())
    }
    // From here on its ssh settings name a jump host.
    writeFileSync(jumps, '')
    await shell.getByRole('button', { name: 'Restart', exact: true }).click()
    check('one restarted, the machine is reached and the others come back', await until(async () => !(await restarts(chat)) && !(await restarts(shell)) && (await box.isEnabled()), 60_000), await said())
    check('as they ran', starts() === 1 && (await pidOf(shell, 'last')) === shellPid, `${starts()} ${await said()}`)
    await wait(2000)
    const before = tried().length
    cut()
    const words = 'Oyakata does not reconnect by itself through a jump host (ProxyJump).'
    check('behind a jump host, the sessions offer Restart, and say why', await until(async () => (await restarts(chat)) === 1 && (await reconnecting()) === 0 && (await chat.innerText()).includes(words)), await said())
    check('behind a jump host, in a terminal too', await until(async () => (await screen(shell)).replace(/\s+/g, '').includes(words.replace(/\s+/g, ''))), await said())
    await captureWindow(app, join(shotsDir, 'far-reconnect-jump-host.png'))
    await wait(6000)
    check('behind a jump host, it is not tried', tried().length === before, tried().slice(before).join('\n').slice(0, 2000))
    await shell.getByRole('button', { name: 'Restart', exact: true }).click()
    check('behind a jump host, Restart connects as before, and the others come back', await until(async () => !(await restarts(chat)) && !(await restarts(shell)) && (await box.isEnabled()), 60_000), await said())
    check('behind a jump host, as they ran', starts() === 1 && (await pidOf(shell, 'jumped')) === shellPid, `${starts()} ${await said()}`)
    // The session host there goes, and what it ran with it: said in each session, as when the connection goes.
    const hosts = readdirSync(join(home, '.oyakata', 'data')).map((id) => JSON.parse(read(join(home, '.oyakata', 'data', id, 'session-host.json')) || '{}').pid).filter((pid) => pid && alive(pid))
    for (const pid of hosts) process.kill(pid, 'SIGKILL')
    check('its session host gone, the sessions there offer Restart', hosts.length === 1 && await until(async () => (await restarts(chat)) === 1 && (await restarts(shell)) === 1), `${hosts} ${await said()}`)
    await wait(2000)
    check('and no line says that sessions of this computer stopped', (await page.locator('.host-stopped').count()) === 0)
  }
} catch (error) {
  check('the check runs to its end', false, error instanceof Error ? error.stack : String(error))
} finally {
  rmSync(down, { force: true })
  rmSync(refuses, { force: true })
  check('the app closes by itself', await closeApp(app, 'far-reconnect'))
  putBack()
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
