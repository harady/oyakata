// End-to-end check of the status of Codex in a terminal on a Windows machine reached over SSH: its
// hooks, given as `-c` overrides, run relays put beside its session's files there, which post to
// the session host there with the session's token from a variable (OYAKATA_HOOK_TOKEN); no file
// there holds it. Its tab shows what they tell. Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config (see the
// `ssh` job in .github/workflows/screen-checks.yml, and far-windows.e2e.mjs, which runs before it
// and leaves Node there). No real agent is started: `codex.cmd` there starts a stand-in that runs
// the hooks it is given in PowerShell, as Codex does on Windows, with the hook's JSON on their
// standard input. Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-codex-status.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const host = process.platform === 'win32' ? process.argv[2] || null : null
if (!host) {
  console.log('skipped: no host of ~/.ssh/config named')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const folder = there(`$d = Join-Path $env:USERPROFILE ("oyakata codex " + [guid]::NewGuid().ToString('N').Substring(0, 8)); $null = New-Item -ItemType Directory -Path $d; $d`)
const bin = join(folder, 'bin')
mkdirSync(bin)
const hostFolder = join(dirname(folder), '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
// As npm writes it: the Node beside it starts the script.
writeFileSync(join(bin, 'codex.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\codex.js" %*\r\n')
writeFileSync(join(bin, 'codex.ps1'), "Write-Output 'not this one'\n")
// The stand-in: it reads the hooks from its `-c` overrides and runs each in PowerShell with the
// hook's JSON on its standard input, noting how each ended and what it printed. Told to (a file
// `go-on` beside it), it ends its turn.
writeFileSync(join(bin, 'codex.js'), `const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')
const { spawn } = require('node:child_process')
const args = process.argv.slice(2)
const hooks = {}
for (let i = 1; i < args.length; i++) {
  const m = args[i - 1] === '-c' ? /^hooks\\.(\\w+)=.*command='([^']+)'/.exec(args[i]) : null
  if (m) hooks[m[1]] = m[2]
}
writeFileSync('hooks.json', JSON.stringify(hooks))
writeFileSync('had-token.txt', String(!!process.env.OYAKATA_HOOK_TOKEN))
const files = Object.values(hooks).flatMap((h) => {
  const dir = h.replace(/\` /g, ' ').slice(0, h.replace(/\` /g, ' ').lastIndexOf('\\\\'))
  return ['codex-relay.js', 'codex-hook.cmd', 'codex-permission.cmd'].map((n) => { try { return readFileSync(dir + '\\\\' + n, 'utf8') } catch { return '' } })
})
writeFileSync('relays.txt', files.join('\\n----\\n'))
const call = (event, extra = {}) => new Promise((done) => {
  const command = hooks[event]
  if (!command) return done(appendFileSync('hooks.log', event + ' none\\n'))
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  let printed = ''
  child.stdout.on('data', (d) => (printed += d))
  child.on('close', (code) => done(appendFileSync('hooks.log', event + ' ' + code + ' ' + printed.length + '\\n')))
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: '019b0000-0000-7000-8000-00000000c0de', cwd: process.cwd(), ...extra }))
})
console.log('stand-in codex here')
;(async () => {
  await call('UserPromptSubmit', { prompt: 'hello' })
  while (!existsSync('go-on')) await new Promise((r) => setTimeout(r, 300))
  await call('Stop')
  setInterval(() => {}, 1000)
})()
`)
const psText = (text) => `'${text.replace(/'/g, "''")}'`
const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
const place = `ssh://${host}/${folder.replace(/\\/g, '/')}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: place, title: 'Codex there', createdAt: 1, view: 'terminal' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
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
    return readFileSync(join(folder, name), 'utf8')
  } catch {
    return ''
  }
}
const statusOf = (page) => page.locator('.pane .tab.on .tab-status').first().getAttribute('title', { timeout: 2000 }).catch(() => 'not shown')

let app
try {
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)
  app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' } })
  const page = await app.firstWindow({ timeout: 30_000 })
  check('Codex starts in a terminal there', await until(() => read('hooks.json') !== '', 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  const hooks = JSON.parse(read('hooks.json') || '{}')
  check('it is given its hooks, by relays there', ['UserPromptSubmit', 'PermissionRequest', 'Stop'].every((e) => typeof hooks[e] === 'string' && /^[A-Za-z]:/.test(hooks[e]) && hooks[e].endsWith('.cmd')), read('hooks.json'))
  check('and it is given the token in a variable', read('had-token.txt') === 'true', read('had-token.txt'))
  check('no file of its relays holds the token', read('relays.txt').includes('OYAKATA_HOOK_TOKEN') && !/[0-9a-f]{40,}/.test(read('relays.txt')), read('relays.txt').slice(0, 400))
  check('its hooks reach the host there', await until(() => /^UserPromptSubmit 0 0$/m.test(read('hooks.log')), 30_000), read('hooks.log'))
  check('its tab says it is working', await until(async () => (await statusOf(page)) === 'Working', 30_000), await statusOf(page))
  writeFileSync(join(folder, 'go-on'), '')
  check('its turn ended, the tab says so', await until(async () => /^Stop 0 0$/m.test(read('hooks.log')) && (await statusOf(page)) !== 'Working', 30_000), `${await statusOf(page)} ${read('hooks.log')}`)
} finally {
  if (app) check('the app closes by itself', await closeApp(app))
  there(`[Environment]::SetEnvironmentVariable('Path', ${pathBefore ? psText(pathBefore) : '$null'}, 'User')`)
  try {
    there(`Remove-Item -LiteralPath '${folder.replace(/'/g, "''")}' -Recurse -Force`)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)
