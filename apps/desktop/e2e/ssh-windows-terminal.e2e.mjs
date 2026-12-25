// End-to-end check of a terminal on a Windows machine reached over SSH: a session whose folder is
// there (ssh://<host>/C:/...) runs PowerShell in that folder, as the user there, with the
// variables of that machine; closed, the app leaves it running, and opened again takes it up. An
// agent started in a terminal there runs what npm's `.cmd` starts, as a chat does. And the folders
// there are listed without those Windows hides, which an administrator could open.
// Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config (see the
// `ssh` job in .github/workflows/screen-checks.yml, and far-windows.e2e.mjs). Without a host named,
// it passes.
//
//   pnpm build && node e2e/ssh-windows-terminal.e2e.mjs <host>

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
// Packed in letters, as the app sends its scripts: the shell of that server may be cmd or PowerShell.
const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
// A folder with a space and a quote in its name, in the home folder there.
const folder = there(`$d = Join-Path $env:USERPROFILE ("oyakata it's " + [guid]::NewGuid().ToString('N').Substring(0, 8)); $null = New-Item -ItemType Directory -Path $d; $d`)
const user = there('$env:USERNAME')
const folderName = folder.split('\\').pop()
// A stand-in for an agent, on the PATH of that user there, as npm writes it: the Node beside the
// `.cmd` starts the script. It says where it runs, with what, and which program started it.
const bin = join(folder, 'bin')
mkdirSync(bin)
const hostFolder = join(dirname(folder), '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
writeFileSync(join(bin, 'codex.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\codex.js" %*\r\n')
writeFileSync(join(bin, 'codex.ps1'), "Write-Output 'not this one'\n")
writeFileSync(join(bin, 'codex.js'), `const by = require('node:child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Process -Id ' + process.ppid + ').ProcessName'], { encoding: 'utf8' }).trim()
require('node:fs').writeFileSync('agent.json', JSON.stringify({ cwd: process.cwd(), by, terminal: process.stdout.isTTY === true, args: process.argv.slice(2) }))
console.log('stand-in agent here')
setInterval(() => {}, 1000)
`)
const psText = (text) => `'${text.replace(/'/g, "''")}'`
const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
const place = `ssh://${host}/${folder.replace(/\\/g, '/')}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_win', vendor: 'shell', cwd: place, title: 'On Windows', createdAt: 1 }, { id: 's_agent', vendor: 'codex', cwd: place, title: 'Agent there', createdAt: 1, view: 'terminal' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_win' } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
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
// What the terminal shows, from its start: what it says when it cannot start comes first.
const shown = (t) => t.replace(/\s+/g, ' ').trim().slice(0, 900)
// `leaves`: the app leaves what runs there as it closes. The last one does not, so nothing is left for the checks after this.
const launch = (leaves) => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: leaves ? '1' : '0' } })

let app
try {
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)
  app = await launch(true)
  let page = await app.firstWindow({ timeout: 30_000 })
  const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const type = async (line) => {
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }
  check('a terminal shows in the pane', await until(() => page.locator('.pane .xterm').count().then((n) => n > 0), 60_000))
  // PowerShell's prompt ends with the folder it is in: it is ready once that shows.
  const ready = () => until(async () => (await text()).includes(`${folderName}>`), 240_000)
  check('PowerShell there is ready, in the folder', await ready(), shown(await text()))
  await type('"AT=$((Get-Location).ProviderPath)|$env:USERNAME|$([bool]$env:SystemRoot)|$($PSVersionTable.PSEdition)|$(6*7)=END"')
  const said = async () => /AT=([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|42=END/.exec(await text())
  check('it runs there, in the folder, as the user, with the variables of that machine', await until(async () => {
    const m = await said()
    return !!m && m[1].toLowerCase() === folder.toLowerCase() && m[2].toLowerCase() === user.toLowerCase() && m[3] === 'True' && m[4] === 'Desktop'
  }, 60_000), (await text()).slice(-400))
  await type('"SELF=$PID=END"')
  check('its process says who it is', await until(async () => /SELF=\d+=END/.test(await text())))
  const self = /SELF=(\d+)=END/.exec(await text())?.[1]

  // Closed, the app leaves it running there; opened again, it takes up the same PowerShell.
  check('the app closes by itself', await closeApp(app, 'first', 30_000, { leaves: true }))
  app = await launch(false)
  page = await app.firstWindow({ timeout: 30_000 })
  check('opened again, the terminal shows', await until(() => page.locator('.pane .xterm').count().then((n) => n > 0), 60_000))
  check('with what it printed before', await until(async () => (await text()).includes(`SELF=${self}=END`), 60_000), (await text()).slice(-400))
  for (let tries = 0; tries < 4; tries++) {
    await type('"AGAIN=$PID=END"')
    if (await until(async () => /AGAIN=\d+=END/.test(await text()), 15_000)) break
  }
  check('it is the same PowerShell, taken up where it ran on', await until(async () => new RegExp(`AGAIN=${self}=END`).test(await text()), 60_000), `SELF=${self} ${(await text()).slice(-400)}`)
  await type('exit')

  await page.locator('.sidebar .session', { hasText: 'Agent there' }).first().click()
  const agent = () => JSON.parse(readFileSync(join(folder, 'agent.json'), 'utf8'))
  check('an agent starts in a terminal there', await until(() => !!agent().cwd, 90_000), shown(await text()))
  check('in the folder, started by PowerShell as a chat starts it, with no cmd between', await until(() => {
    const a = agent()
    return a.cwd.toLowerCase() === folder.toLowerCase() && a.by.toLowerCase() === 'powershell' && a.terminal
  }, 1000), existsSync(join(folder, 'agent.json')) ? readFileSync(join(folder, 'agent.json'), 'utf8') : 'it did not start')
  check('and what it writes shows', await until(async () => (await text()).includes('stand-in agent here')), shown(await text()))
  // Stopped, so nothing holds the folder.
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.press('Control+C')

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  await draft.getByRole('button', { name: /^Folder over SSH/ }).click()
  const panel = draft.locator('.far-folder')
  await panel.getByRole('radio', { name: new RegExp(`^${host}`) }).click()
  await panel.getByRole('button', { name: 'Connect', exact: true }).click()
  const path = panel.getByLabel(`Folder on ${host}`)
  for (const at of [dirname(folder), 'C:\\']) {
    const slashed = at.replace(/\\/g, '/')
    if (at === 'C:\\') {
      await path.fill(slashed)
      await path.press('Enter')
    }
    check(`the folders in ${slashed} are listed`, await until(async () => (await path.inputValue()) === slashed && (await panel.getByRole('group', { name: `Folders in ${slashed}`, exact: true }).getAttribute('aria-busy')) !== 'true', 60_000), await panel.innerText())
    const names = await panel.locator('.pick-item .pi-label').allInnerTexts()
    const hides = JSON.parse(there(`ConvertTo-Json -Compress @(Get-ChildItem -Force -Directory -Attributes Hidden -LiteralPath '${at.replace(/'/g, "''")}' | ForEach-Object Name)`))
    const shown = hides.filter((name) => names.includes(name))
    check('without those Windows hides', hides.length > 0 && shown.length === 0, `shown: ${shown.join(', ')}; hidden there: ${hides.join(', ')}`)
    check('and with the others', names.includes(at === 'C:\\' ? 'Users' : folderName), names.join(', '))
  }
} finally {
  if (app) check('the app closes by itself', await closeApp(app, 'second'))
  there(`[Environment]::SetEnvironmentVariable('Path', ${pathBefore ? psText(pathBefore) : '$null'}, 'User')`)
  try {
    there(`Remove-Item -Recurse -Force -LiteralPath '${folder.replace(/'/g, "''")}'`)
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
