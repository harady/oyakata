// End-to-end check of what the app leaves on a Windows machine reached over SSH when it quits.
// Quitting stops its session host there, with the sessions it runs, also when a terminal there was
// asked for a moment before; another app's host there (a second Oyakata, with data of its own) is
// left alone. Quit with its connection gone, it closes at once and leaves its host running there;
// reached again, what no session of the app has ends there, and its own session goes on. Hidden like
// layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config (see the
// `ssh` job in .github/workflows/screen-checks.yml, and far-windows.e2e.mjs, which runs before it
// and leaves Node there). Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-quit.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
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
const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const folder = there(`$d = Join-Path $env:USERPROFILE ("oyakata quits " + [guid]::NewGuid().ToString('N').Substring(0, 8)); $null = New-Item -ItemType Directory -Path $d; $d`)
const folderName = folder.split('\\').pop()
const place = `ssh://${host}/${folder.replace(/\\/g, '/')}`

// Two apps, each with data of its own, and so its own name there (see farId in farParts.ts).
const apps = {
  one: { userData: tempFolder(), id: '0a0a0a0a0a0a0a0a', session: 's_one' },
  other: { userData: tempFolder(), id: '0b0b0b0b0b0b0b0b', session: 's_other' },
}
const writeState = (a) => writeFileSync(join(a.userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: a.session, vendor: 'shell', cwd: place, title: 'On Windows', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: a.session } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))
for (const a of Object.values(apps)) {
  writeFileSync(join(a.userData, 'far-id'), a.id)
  writeState(a)
}

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const launch = (a) => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: a.userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const opened = async (a) => {
  const app = await launch(a)
  const page = await app.firstWindow({ timeout: 30_000 })
  const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  // PowerShell's prompt ends with the folder it is in: it is ready once that shows.
  const ready = await until(async () => (await text()).includes(`${folderName}>`), 240_000)
  return { app, page, ready, text }
}
// The host there of each app, by its name there, and what it runs: its process and those under it.
const hostOf = (a) => there(`$h = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*host.js*' -and $_.CommandLine -like '*${a.id}*' } | Select-Object -First 1
if (-not $h) { 'none'; exit }
$all = Get-CimInstance Win32_Process
$under = @(); $next = @($h.ProcessId)
while ($next.Count) { $kids = @($all | Where-Object { $next -contains $_.ParentProcessId }); $under += $kids; $next = @($kids | ForEach-Object { $_.ProcessId }) }
"$($h.ProcessId) " + (($under | Where-Object { $_.Name -eq 'powershell.exe' }).Count)`)
const hostPid = (a) => hostOf(a).split(' ')[0]
const shellsUnder = (a) => Number(hostOf(a).split(' ')[1] ?? -1)
// A terminal of a session the app does not have, asked for there as a pane would ask.
const startOther = (page, id) => page.evaluate(({ id, cwd }) => window.oyakata.spawn({ sessionId: id, vendor: 'shell', cwd, command: '', cols: 80, rows: 24 }), { id, cwd: place })

let one
let other
try {
  // Another app reaches the same machine: its host there is its own.
  other = await opened(apps.other)
  check('another app has a terminal there', other.ready, (await other.text().catch(() => '')).slice(-300))
  const otherHost = hostPid(apps.other)
  check('with a host of its own there', /^\d+$/.test(otherHost), otherHost)

  one = await opened(apps.one)
  check('a terminal shows there', one.ready, (await one.text().catch(() => '')).slice(-300))
  check('its host runs there', /^\d+$/.test(hostPid(apps.one)), hostOf(apps.one))

  // A terminal is asked for, and the app quits before it can have started.
  void startOther(one.page, 's_starting').catch(() => {})
  const quitAt = Date.now()
  check('the app closes by itself', await closeApp(one.app, 'first'))
  const took = Date.now() - quitAt
  check('in a few seconds', took < 15_000, `${took} ms`)
  check('quit, its host there stops, with what it ran', await until(() => hostOf(apps.one) === 'none', 15_000), hostOf(apps.one))
  check('another app’s host there runs on', hostPid(apps.other) === otherHost, hostOf(apps.other))

  // Opened again, its session starts anew there; a terminal of no session of its runs beside it.
  one = await opened(apps.one)
  check('opened again, its terminal shows', one.ready, (await one.text().catch(() => '')).slice(-300))
  const reply = await startOther(one.page, 's_left')
  check('a terminal of no session of its starts there', reply?.ok === true && await until(() => shellsUnder(apps.one) === 2, 30_000), `${JSON.stringify(reply)} ${hostOf(apps.one)}`)
  const leftHost = hostPid(apps.one)

  // The connection is cut, with nothing said, and the app quits: it does not wait on that machine.
  const connects = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name = 'ssh.exe'" | Where-Object { $_.CommandLine -like '*connect.js*${apps.one.id}*' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true }).split(/\s+/).filter(Boolean).map(Number)
  check('its connection there is found', connects.length > 0)
  for (const pid of connects) process.kill(pid)
  await new Promise((r) => setTimeout(r, 2000))
  const cutAt = Date.now()
  check('cut off, the app closes by itself', await closeApp(one.app, 'second'))
  const cutTook = Date.now() - cutAt
  check('and does not wait on the machine it cannot reach', cutTook < 15_000, `${cutTook} ms`)
  check('its host there runs on, with both terminals', hostPid(apps.one) === leftHost && shellsUnder(apps.one) === 2, hostOf(apps.one))

  // Reached again: what no session of its has ends there, and its session goes on in the same host.
  one = await opened(apps.one)
  check('opened again, its session shows there', one.ready, (await one.text().catch(() => '')).slice(-300))
  check('what no session of its has ends there', await until(() => shellsUnder(apps.one) === 1, 30_000), hostOf(apps.one))
  check('in the same host', hostPid(apps.one) === leftHost, hostOf(apps.one))
  check('another app’s host there runs on still', hostPid(apps.other) === otherHost, hostOf(apps.other))
} finally {
  if (one) check('the app closes by itself', await closeApp(one.app, 'third'))
  if (other) check('the other app closes by itself', await closeApp(other.app, 'other'))
  check('nothing of either is left there', await until(() => hostOf(apps.one) === 'none' && hostOf(apps.other) === 'none', 15_000), `${hostOf(apps.one)} | ${hostOf(apps.other)}`)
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
