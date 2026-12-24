// End-to-end check of `oyakata session new --cwd ssh://…`: a session on this computer starts one on
// another machine. One the person has not worked on is never called; what stops it is said; a folder
// not trusted is asked about before anything runs in it; and the agent there is always told its
// permission mode. Hidden like layout.e2e.mjs.
//
// On Linux and macOS the other machine is this one, with another home folder, behind a stand-in for `ssh` (as
// for far-folder.e2e.mjs). On Windows it needs the name of a Windows machine with an SSH server:
//
//   pnpm build && pnpm e2e far-session-new
//   node e2e/far-session-new.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

/** Linux or macOS: the other machine is this one. */
const linux = process.platform !== 'win32'
const windowsHost = process.platform === 'win32' ? process.argv[2] : undefined
if (!linux && !windowsHost) {
  console.log('skipped: it needs Linux, macOS, or a Windows machine that has an SSH server')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-session-new-'))
const here = join(root, 'here')
const home = join(root, 'home')
const bin = join(root, 'bin')
const down = join(root, 'down')
const calls = join(root, 'calls.txt')
for (const folder of [here, join(home, '.ssh'), bin]) mkdirSync(folder, { recursive: true })

// A stand-in for Claude Code there: it writes down where and how it was started, and what it is sent.
const agent = `const { appendFileSync } = require('node:fs')
const { join } = require('node:path')
const { homedir } = require('node:os')
const args = process.argv.slice(2)
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
if (args.includes('--version')) { console.log('2.1.357 (Claude Code)'); process.exit(0) }
appendFileSync(join(homedir(), 'agent-started.txt'), JSON.stringify({ cwd: process.cwd(), args }) + '\\n')
const session_id = args[args.indexOf('--session-id') + 1]
const out = (value) => console.log(JSON.stringify({ ...value, session_id }))
out({ type: 'system', subtype: 'init', permissionMode: 'default' })
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line).message
  if (!message) return
  appendFileSync(join(homedir(), 'agent-got.txt'), JSON.stringify(message) + '\\n')
  out({ type: 'result', subtype: 'success', is_error: false })
})
`
/** Runs a script on that Windows machine: what it prints (see far-folder.e2e.mjs). */
const onWindows = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', windowsHost, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] }).trim()

let homeThere
if (linux) {
  homeThere = join(root, 'there')
  for (const folder of [join(homeThere, 'bin'), join(homeThere, 'api')]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box other-box\n  User me\n')
  // The app's own, on a Mac (see far-folder.e2e.mjs).
  for (const file of ['.bash_profile', '.zprofile']) writeFileSync(join(home, file), `PATH='${bin}':$PATH\n`)
  for (const file of ['.bashrc', '.zshrc']) writeFileSync(join(homeThere, file), 'PATH=$HOME/bin:$PATH\n')
  writeFileSync(join(homeThere, '.bash_profile'), '. ~/.bashrc\n')
  writeFileSync(join(homeThere, 'cli.js'), agent)
  writeFileSync(join(homeThere, 'bin', 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${homeThere}/cli.js' "$@"\n`, { mode: 0o755 })
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh
for last; do before=$name; name=$last; done
echo "$before" >> '${calls}'
if [ -e '${down}' ]; then echo "ssh: connect to host $before port 22: Network is unreachable" >&2; exit 255; fi
export HOME='${homeThere}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })
  const git = (...args) => execFileSync('git', args, { cwd: join(homeThere, 'api') })
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first')
} else {
  homeThere = onWindows(`
    $tools = Join-Path $env:USERPROFILE 'npm tools'
    $api = Join-Path $env:USERPROFILE 'session new/api'
    $null = New-Item -ItemType Directory -Force $tools, $api
    Remove-Item -ErrorAction SilentlyContinue (Join-Path $env:USERPROFILE 'agent-started.txt'), (Join-Path $env:USERPROFILE 'agent-got.txt')
    Set-Content -Encoding ascii (Join-Path $tools 'claude.cmd') '@ECHO off', 'SETLOCAL', 'SET dp0=%~dp0', 'SET "_prog=node"', '"%_prog%"  "%dp0%\\cli.js" %*'
    [IO.File]::WriteAllBytes((Join-Path $tools 'cli.js'), [Convert]::FromBase64String('${Buffer.from(agent).toString('base64')}'))
    [Environment]::SetEnvironmentVariable('Path', $tools, 'User')
    Set-Location $api
    git init -q -b main
    git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m first
    $env:USERPROFILE.Replace('\\', '/')`).split(/\r?\n/).at(-1)
}
const name = windowsHost ?? 'dev-box'
const api = linux ? join(homeThere, 'api') : `${homeThere}/session new/api`
const place = (path) => `ssh://${name}${path.startsWith('/') ? '' : '/'}${path}`
/** The lines the stand-in wrote there. */
const wrote = (file) => {
  const text = linux ? (existsSync(join(homeThere, file)) ? readFileSync(join(homeThere, file), 'utf8') : '') : onWindows(`$f = Join-Path $env:USERPROFILE '${file}'; if (Test-Path $f) { Get-Content -Raw $f }`)
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}
const called = () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '')

const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_here', vendor: 'shell', cwd: here, title: 'Here', createdAt: 2 },
    // The person has worked on that machine; this one is in no pane, so it does not start.
    { id: 's_before', vendor: 'shell', cwd: place(homeThere), title: 'Before', createdAt: 1 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_here' } }],
  activeWorkbenchId: 'wb_main',
  // What its agent would start in there is not this computer's to say: this is what the person set here.
  settings: {},
}))
const saved = (title) => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.find((s) => s.title === title)

let failed = 0
const check = (what, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, linux ? 100 : 1000))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '' }
if (linux) Object.assign(env, { HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` })
const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
try {
  const page = await app.firstWindow({ timeout: 40_000 })
  const shot = (what) => captureWindow(app, join(shotsDir, `far-session-new-${what}.png`)).catch(() => {})
  await page.locator('.pane .xterm').first().waitFor({ timeout: 40_000 })
  const screen = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  let url = ''
  // A shell that is still starting may lose what is typed: it is typed again, from an empty line.
  // With only the start of it lost, a quote is left open and the shell waits for the rest.
  for (let round = 0; round < 6 && !url; round++) {
    await page.waitForTimeout(1500)
    await page.locator('.pane .xterm').first().click()
    if (round) await page.keyboard.press('Control+c')
    await page.keyboard.type(linux ? 'echo "URL=$OYAKATA_CLI_URL=END"' : 'Write-Output ("URL=" + $env:OYAKATA_CLI_URL + "=END")')
    await page.keyboard.press('Enter')
    await until(async () => (url = /URL=(http\S+?)=END/.exec(await screen())?.[1] ?? ''), 10_000)
  }
  check('a session here has the command', !!url, (await screen()).slice(-400).replace(/cli\/[0-9a-f]+/g, 'cli/…'))
  if (!url) throw new Error('without it, nothing more can be checked')
  const start = async (cwd, ...more) => {
    const reply = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ args: ['session', 'new', '--agent', 'claude', '--view', 'chat', '--cwd', cwd, ...more], cwd: here }) })
    return reply.json()
  }
  const refused = async (what, words, ...args) => {
    const reply = await start(...args)
    check(what, reply.ok === false && words.test(reply.message), JSON.stringify(reply))
  }

  await refused('a machine not worked on is refused', /no session has been started on other-box yet/, 'ssh://other-box/home')
  if (linux) {
    check('and never called', !called().includes('other-box'), called())
    writeFileSync(down, '')
    await refused('one out of reach says so', /could not connect to dev-box, so nothing was started: .*Network is unreachable/s, place(api))
    rmSync(down)
    // The checks before this one have put the app's parts on that Windows machine.
    await refused('nothing is put on one that has nothing of the app’s yet', /has nothing of the app's yet/, place(api))
  }
  const connected = await page.evaluate((machine) => window.oyakata.connectMachine(machine, true), { kind: 'ssh', name })
  check('the person connects to it', connected.ok, JSON.stringify(connected))
  await refused('a folder that is not there is said', /the folder is not there on /, place(`${homeThere}/no such`))
  await refused('a model is not asked for there', /--model and --effort are for a folder on this computer/, place(api), '--model', 'opus')
  await refused('nor a looser permission mode', /cannot start a looser session/, place(api), '--permission', 'bypassPermissions')
  check('nothing ran there by then', wrote('agent-started.txt').length === 0, JSON.stringify(wrote('agent-started.txt')))

  const reply = await start(place(api), '--name', 'There', '--message', 'Read the notes')
  check('it starts one there', reply.ok && reply.message.startsWith('Started "There" (Claude, Ask permissions) in ssh://'), JSON.stringify(reply))
  check('kept with its place there', await until(() => saved('There')?.cwd.toLowerCase() === place(api).toLowerCase()), JSON.stringify(saved('There')))
  await page.locator('.pane .tab', { hasText: 'There' }).first().click()
  const trust = page.locator('.pane').getByRole('button', { name: 'Trust this folder' }).locator('visible=true')
  check('its folder is asked about', await until(async () => (await trust.count()) === 1, 60_000), await page.locator('.pane').first().innerText())
  await shot('trust')
  await page.waitForTimeout(2000)
  check('before anything runs in it', wrote('agent-started.txt').length === 0, JSON.stringify(wrote('agent-started.txt')))
  await trust.click()
  check('a yes starts it in that folder', await until(() => wrote('agent-started.txt').some((s) => s.cwd.replaceAll('\\', '/').toLowerCase() === api.toLowerCase()), 60_000), JSON.stringify(wrote('agent-started.txt')))
  const args = wrote('agent-started.txt')[0]?.args ?? []
  check('told its permission mode', args[args.indexOf('--permission-mode') + 1] === 'manual', JSON.stringify(args))
  check('then given its first message', await until(() => JSON.stringify(wrote('agent-got.txt')).includes('Read the notes'), 60_000), JSON.stringify(wrote('agent-got.txt')))
  await shot('running')

  const inTree = await start(place(api), '--name', 'In a worktree', '--worktree', 'new')
  check('and in a new worktree there', inTree.ok && /, in a new worktree /.test(inTree.message), JSON.stringify(inTree))
  check('kept as made for it', await until(() => {
    const tree = saved('In a worktree')?.worktree
    return tree?.root.toLowerCase() === place(api).toLowerCase() && tree.path.toLowerCase().startsWith(`${place(api)}/.claude/worktrees/`.toLowerCase())
  }), JSON.stringify(saved('In a worktree')))
} finally {
  check('the app closes by itself', await closeApp(app))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
