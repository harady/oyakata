// End-to-end check of the `oyakata` command in sessions on a Windows machine reached over SSH. A
// session there may rename itself, say what it is doing, see the status, and list, read and send
// to the sessions on that machine; it sees none of this computer's, which are answered as names no
// session has, and any other command is refused. Its token does not speak for another session
// there, and it reads no conversation, though another session there says its own is one of this
// computer's. The same after the app starts again. Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as in ssh-windows-terminal-status.e2e.mjs
// (far-windows.e2e.mjs runs before it and leaves Node there). No real agent is started: `claude.cmd`
// there starts a stand-in that runs the command (see farCliStandIn.mjs). Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-cli.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkFirstRound, checkSecondRound, farCliStandIn } from './farCliStandIn.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const host = process.platform === 'win32' ? process.argv[2] || null : null
if (!host) {
  console.log('skipped: no host of ~/.ssh/config named')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const localFolder = tempFolder()
const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const folder = there(`$d = Join-Path $env:USERPROFILE ("oyakata cli " + [guid]::NewGuid().ToString('N').Substring(0, 8)); $null = New-Item -ItemType Directory -Path $d; $d`)
const bin = join(folder, 'bin')
mkdirSync(bin)
const hostFolder = join(dirname(folder), '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
// As npm writes it: the Node beside it starts the script.
writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\claude.js" %*\r\n')
// The command as the stand-in runs it: the script there, by the host's Node, as the launchers do.
writeFileSync(join(bin, 'claude.js'), farCliStandIn(`(args) => {
  const r = spawnSync(process.env.OYAKATA_CLI_RUNTIME, [join(process.env.OYAKATA_CLI_BIN, 'oyakata-cli.js'), ...args], { encoding: 'utf8', windowsHide: true })
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() }
}`))

// A conversation of this computer, in the Claude Code folder the app is given: the other session
// there says its conversation is this one. None of it is to be read there.
const secret = 'only-on-this-computer-' + randomUUID()
const forgedId = randomUUID()
const claudeHome = tempFolder()
mkdirSync(join(claudeHome, 'projects', 'here'), { recursive: true })
writeFileSync(join(claudeHome, 'projects', 'here', `${forgedId}.jsonl`), [
  { type: 'user', sessionId: forgedId, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'user', content: secret } },
  { type: 'assistant', sessionId: forgedId, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: secret }] } },
].map((l) => JSON.stringify(l)).join('\n') + '\n')
writeFileSync(join(folder, 'forged-id'), forgedId)
const psText = (text) => `'${text.replace(/'/g, "''")}'`
const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
const place = `ssh://${host}/${folder.replace(/\\/g, '/')}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_far', vendor: 'claude', cwd: place, title: 'Claude there', createdAt: 1, view: 'terminal' },
    { id: 's_two', vendor: 'claude', cwd: place, title: 'Claude two', createdAt: 2, view: 'terminal' },
    { id: 's_here', vendor: 'shell', cwd: localFolder, title: 'Local helper', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: [{ kind: 'pane', id: 'p1', sessionId: 's_far' }, { kind: 'pane', id: 'p2', sessionId: 's_two' }, { kind: 'pane', id: 'p3', sessionId: 's_here' }] } }],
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
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeHome } })

let app
try {
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)
  app = await launch()
  const page = await app.firstWindow({ timeout: 30_000 })
  check('the stand-in runs the command there', await until(() => read('cli-1.json') !== '', 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  const env = JSON.parse(read('s_far-env.json') || '{}')
  check('its folder is first on the Path there', !!env.bin && env.path.split(';')[0] === env.bin, JSON.stringify(env).slice(0, 300))
  check('with the launcher in it', existsSync(join(env.bin || folder, 'oyakata')))
  checkFirstRound(JSON.parse(read('cli-1.json') || '{}'), check, secret)
  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  await app.firstWindow({ timeout: 30_000 })
  check('started again, the stand-in runs it again', await until(() => read('cli-2.json') !== '', 240_000))
  checkSecondRound(JSON.parse(read('cli-2.json') || '{}'), check)
} finally {
  if (app) check('the app closes by itself', await closeApp(app, 'second'))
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
