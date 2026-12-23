// End-to-end check of the status of Claude Code in a terminal on a Windows machine reached over
// SSH: its hooks post to the session host there, which passes them on, and its tab shows what they
// tell. The settings file it is given there holds no token: its hooks send the one in a variable it
// is given (OYAKATA_HOOK_TOKEN), as Claude Code fills in the variables a hook names. One that does
// not fill it in sends its name, is refused, and tells no status. A session's token does not speak
// for another session. Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config (see the
// `ssh` job in .github/workflows/screen-checks.yml, and far-windows.e2e.mjs, which runs before it
// and leaves Node there). No real agent is started: `claude.cmd` there starts a stand-in that
// calls the hooks of the settings it is given. Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-terminal-status.e2e.mjs <host>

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
const folder = there(`$d = Join-Path $env:USERPROFILE ("oyakata status " + [guid]::NewGuid().ToString('N').Substring(0, 8)); $null = New-Item -ItemType Directory -Path $d; $d`)
const bin = join(folder, 'bin')
mkdirSync(bin)
const hostFolder = join(dirname(folder), '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
// As npm writes it: the Node beside it starts the script.
writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\claude.js" %*\r\n')
writeFileSync(join(bin, 'claude.ps1'), "Write-Output 'not this one'\n")
// The stand-in: it calls its hooks as Claude Code does, filling in the variables they name (or,
// with a file `old-mode` beside it, leaving them as they are written, as a version that does not fill them in), and
// notes what each was answered. Told to (a file `go-on` beside it), it ends its turn.
writeFileSync(join(bin, 'claude.js'), `const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const name = existsSync('old-mode') ? 'old' : 'new'
const settingsFile = args[args.indexOf('--settings') + 1]
const settings = args.includes('--settings') ? JSON.parse(readFileSync(settingsFile, 'utf8')) : { hooks: {} }
writeFileSync(name + '-settings.json', JSON.stringify(settings))
writeFileSync(name + '-had-token.txt', String(!!process.env.OYAKATA_HOOK_TOKEN))
const fill = (text, allowed) => (name === 'old' ? text : text.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, v) => (allowed.includes(v) ? process.env[v] ?? '' : all)))
const call = async (event, extra = {}, asSession) => {
  const hook = settings.hooks[event]?.[0]?.hooks?.[0]
  if (!hook) return appendFileSync(name + '-hooks.log', event + ' none\\n')
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(hook.headers ?? {})) headers[k] = fill(v, hook.allowedEnvVars ?? [])
  const url = asSession ? hook.url.replace(/session=[^&]+/, 'session=' + asSession) : hook.url
  const code = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: event, session_id: 'vendor-' + name, ...extra }) }).then((r) => r.status, () => 'failed')
  appendFileSync(name + '-hooks.log', event + (asSession ? ' as ' + asSession : '') + ' ' + code + '\\n')
}
console.log('stand-in claude here')
;(async () => {
  await call('UserPromptSubmit', { prompt: 'hello' })
  await call('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' })
  // As the other session: its token is not this one's.
  await call('Stop', {}, 's_other')
  // A subagent it starts, as Claude Code tells of one.
  if (existsSync('record-path.txt')) await call('SubagentStart', { agent_id: 'a9', agent_type: 'far-helper', transcript_path: readFileSync('record-path.txt', 'utf8') })
  while (!existsSync('go-on')) await new Promise((r) => setTimeout(r, 300))
  await call('UserPromptSubmit', { prompt: 'go on' })
  await call('Stop')
  setInterval(() => {}, 1000)
})()
`)
const psText = (text) => `'${text.replace(/'/g, "''")}'`
const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
const place = `ssh://${host}/${folder.replace(/\\/g, '/')}`
const writeState = (id) => writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id, vendor: 'claude', cwd: place, title: 'Claude there', createdAt: 1, view: 'terminal' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: id } }],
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
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' } })
const statusOf = (page) => page.locator('.pane .tab.on .tab-status').first().getAttribute('title', { timeout: 2000 }).catch(() => 'not shown')

// What this PC keeps under the same names: the session there is shown from what comes from there.
const recordHere = join(userData, 'records', 'here.jsonl')
mkdirSync(join(userData, 'records', 'here', 'subagents'), { recursive: true })
writeFileSync(recordHere, '')
writeFileSync(join(userData, 'records', 'here', 'subagents', 'agent-a9.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Kept on this PC', finished: false }))
writeFileSync(join(folder, 'record-path.txt'), recordHere)

let app
try {
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)

  writeState('s_new')
  app = await launch()
  let page = await app.firstWindow({ timeout: 30_000 })
  check('Claude Code starts in a terminal there', await until(() => read('new-settings.json') !== '', 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  const settings = read('new-settings.json')
  check('with hooks to the host there', settings.includes('127.0.0.1') && settings.includes('"Notification"'), settings.slice(0, 300))
  check('its settings hold no token, only the name of the variable', !/[0-9a-f]{40,}/.test(settings) && settings.includes('$OYAKATA_HOOK_TOKEN'), settings.slice(0, 300))
  check('and it is given the token in that variable', read('new-had-token.txt') === 'true', read('new-had-token.txt'))
  check('its hooks reach the host there', await until(() => /^UserPromptSubmit 20\d$/m.test(read('new-hooks.log')) && /^Notification 20\d$/m.test(read('new-hooks.log')), 30_000), read('new-hooks.log'))
  check('its tab says it needs the person', await until(async () => (await statusOf(page)) === 'Needs you', 30_000), await statusOf(page))
  const subagent = page.locator('.sidebar li.subagent')
  check('a subagent it starts there is listed under it', await until(async () => (await subagent.count()) === 1), await page.locator('.sidebar .sessions').innerText().catch(() => ''))
  await new Promise((r) => setTimeout(r, 4000))
  check('and it is shown from what comes from there alone', !(await page.locator('.sidebar .sessions').innerText()).includes('Kept on this PC'), await page.locator('.sidebar .sessions').innerText())
  check('its token does not speak for another session', await until(() => /^Stop as s_other 404$/m.test(read('new-hooks.log'))), read('new-hooks.log'))
  writeFileSync(join(folder, 'go-on'), '')
  check('its turn ended, the tab says so', await until(async () => /^Stop 20\d$/m.test(read('new-hooks.log')) && (await statusOf(page)) !== 'Needs you' && (await statusOf(page)) !== 'Working', 30_000), `${await statusOf(page)} ${read('new-hooks.log')}`)
  check('the app closes by itself', await closeApp(app, 'first'))

  // A Claude Code that does not fill in the variable: refused, and nothing is told of its status.
  writeFileSync(join(folder, 'old-mode'), '')
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  check('one that does not fill in the variable starts there', await until(() => read('old-settings.json') !== '', 120_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  check('its hooks are refused', await until(() => /^UserPromptSubmit 40\d$/m.test(read('old-hooks.log')) && /^Notification 40\d$/m.test(read('old-hooks.log')), 30_000), read('old-hooks.log'))
  await new Promise((r) => setTimeout(r, 2000))
  check('and its tab does not say it needs the person', (await statusOf(page)) !== 'Needs you', await statusOf(page))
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
