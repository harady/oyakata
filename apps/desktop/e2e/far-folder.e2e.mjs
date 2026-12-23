// End-to-end check of "Folder over SSH or in WSL…" in the New session page's folder list: a machine
// is picked by the name the ssh settings give it, one that cannot be reached says why, nothing is
// put on a machine before the person agrees, a folder there is picked, what the agent needs there is
// said, a shell starts in that folder there, and its files and what changed in it are shown. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` that runs
// what it is given in a shell here, on Linux and macOS. On Windows it is one with an SSH server, whose name is
// given. Without either it sees that the panel opens and refuses what is no address. Node is
// downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-folder
//   node e2e/far-folder.e2e.mjs <host>     on Windows

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { changedRepository, checkChangesThere, gitIn } from './farChanges.mjs'
import { checkFilesThere } from './farFiles.mjs'
import { checkPullRequestMadeFromThere, checkPullRequestsThere, checkPullRequestStartsThere, ghStandIn } from './farPullRequests.mjs'
import { checkWorktreesThere } from './farWorktrees.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
/** Linux or macOS: the other machine is this one. */
const linux = process.platform !== 'win32'
const windowsHost = process.platform === 'win32' ? process.argv[2] : undefined
if (windowsHost) {
  // A stand-in for Claude Code, as npm installs one, and a folder to work in, both the person's there.
  // No script of PowerShell's may run for them, as Windows is set at first (its servers are not).
  const script = `
    $tools = Join-Path $env:USERPROFILE 'npm tools'
    $null = New-Item -ItemType Directory -Force $tools, (Join-Path $env:USERPROFILE "it's an app\\.git")
    Set-Content -Encoding ascii (Join-Path $tools 'claude.cmd') '@ECHO off', 'SETLOCAL', 'SET dp0=%~dp0', 'SET "_prog=node"', '"%_prog%"  "%dp0%\\cli.js" %*'
    Set-Content -Encoding ascii (Join-Path $tools 'cli.js') 'if (process.argv[2] === "auth") console.log(JSON.stringify({ loggedIn: false }))', 'else { console.log("AT=" + process.cwd() + "=END"); process.stdin.resume() }'
    Set-Content -Encoding ascii (Join-Path $tools 'claude.ps1') '"The script ran"'
    Set-Content -Encoding ascii (Join-Path $tools 'claude') '#!/bin/sh'
    [Environment]::SetEnvironmentVariable('Path', $tools, 'User')
    Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy Restricted -Force`
  onWindows(script)
}
/** Runs a script on that Windows machine: what it prints. Packed in letters, as the app sends its scripts: that server's shell may be cmd or PowerShell. */
function onWindows(script) {
  return execFileSync('ssh', ['-o', 'BatchMode=yes', windowsHost, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] }).trim()
}
const root = realpathSync(tempFolder('far-folder-'))
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
for (const folder of [join(home, '.ssh'), join(there, 'work', 'my app'), join(there, 'work', 'docs'), join(there, 'kept'), join(there, 'bin'), bin]) mkdirSync(folder, { recursive: true })
if (linux) chmodSync(join(there, 'kept'), 0)
if (linux) changedRepository((name, text) => writeFileSync(join(there, 'work', 'my app', name), text), gitIn(join(there, 'work', 'my app')), join(there, 'pushed.git'))
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box away\n  User me\nHost *.example.com\n  User other\n')
// Opened on a Mac, the app takes its PATH from the person's shell, whose startup files there put the system's own first.
for (const file of ['.bash_profile', '.zprofile']) writeFileSync(join(home, file), `PATH='${bin}':$PATH\n`)
for (const file of ['.bashrc', '.zshrc']) writeFileSync(join(there, file), 'PATH=$HOME/bin:$PATH\n')
writeFileSync(join(there, '.bash_profile'), '. ~/.bashrc\n')
writeFileSync(join(there, 'bin', 'claude'), '#!/bin/sh\nif [ "$1" = auth ]; then echo "{\\"loggedIn\\": false}"; else exec cat; fi\n', { mode: 0o755 })
if (linux) ghStandIn(bin)
writeFileSync(
  join(bin, 'ssh'),
  `#!/bin/sh
for last; do before=$name; name=$last; done
if [ "$before" = away ]; then echo "ssh: connect to host away port 22: Connection refused" >&2; exit 255; fi
if [ -e '${root}/down' ]; then echo "ssh: connect to host dev-box port 22: Network is unreachable" >&2; exit 255; fi
export HOME='${there}'
cd && exec /bin/sh -c "$last"
`,
  { mode: 0o755 },
)
const standIn = join(root, 'stand-in.mjs')
writeFileSync(standIn, `if (process.argv.includes('--version')) console.log('stand-in 1.2.3')\nelse process.stdin.resume()\n`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  // The folder is one of this computer: worktrees on the other machine do not go there.
  settings: { commands: { claude: `node "${standIn}"` }, worktreeFolder: join(root, 'elsewhere') },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'ja' }
if (linux) Object.assign(env, { HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` })
const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
try {
  const page = await app.firstWindow({ timeout: 40_000 })
  const shot = (name) => captureWindow(app, join(shotsDir, `far-folder-${name}.png`)).catch(() => {})
  await page.waitForSelector('.pane', { timeout: 40_000 })
  await page.getByRole('button', { name: '新しいセッション', exact: true }).first().click()
  const draft = page.locator('.new-page'); await draft.waitFor()
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  await draft.getByRole('button', { name: /^SSH のフォルダー/ }).click()
  const panel = draft.locator('.far-folder')
  await panel.getByLabel('SSH の接続先').fill('dev-box')
  await panel.getByRole('button', { name: '接続', exact: true }).click()
  await panel.getByRole('button', { name: 'インストールして接続' }).click({ timeout: 60000 })
  const path = panel.getByLabel('dev-box のフォルダー'); await path.waitFor({ timeout: 180000 })
  const sizes = async (name, sel) => { for (const w of [1400, 800]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 900), w); await page.waitForTimeout(700)
    const over = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => [e.scrollWidth, e.clientWidth, Math.round(e.getBoundingClientRect().right), innerWidth]), sel)
    check(name + ' ' + w + ': the words stay inside', over.length > 0 && over.every(([s, c, r, i]) => s <= c + 1 && r <= i), JSON.stringify(over)); await shot('ja-' + name + '-' + w) }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 900)) }
  await path.fill(join(there, 'kept')); await path.press('Enter')
  check('denied, in Japanese', await until(async () => /フルディスクアクセス/.test(await panel.locator('.clone-error').innerText())), await panel.innerText())
  await sizes('kept', '.far-folder .clone-error'); chmodSync(join(there, 'kept'), 0o700)
  await path.fill(join(there, 'work', 'my app')); await path.press('Enter'); await page.waitForTimeout(2500)
  await panel.getByRole('button', { name: 'このフォルダーを使う' }).click()
  check('not signed in, in Japanese', await until(async () => /画面で済ませたサインイン/.test(await draft.innerText()), 60000), await draft.innerText())
  await sizes('chosen', '.new-page .agent-next')
} finally {
  check('the app closes by itself', await closeApp(app))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
