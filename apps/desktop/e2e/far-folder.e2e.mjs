// End-to-end check of "Folder over SSH or in WSL…" in the New session page's folder list: a machine
// is picked by the name the ssh settings give it, one that cannot be reached says why, nothing is
// put on a machine before the person agrees, a folder there is picked, what the agent needs there is
// said, a shell starts in that folder there, and its files and what changed in it are shown. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` that runs
// what it is given in a shell here, on Linux and macOS. On Windows it is one with an SSH server, whose name is
// given, or a distribution of WSL (OYAKATA_E2E_WSL), where only its worktrees are looked at. Without either it sees that the panel opens and refuses what is no address. Node is
// downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-folder
//   node e2e/far-folder.e2e.mjs <host>     on Windows

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { COMMAND, shownKeys } from './commandKey.mjs'
import { changedRepository, checkChangesThere, gitIn } from './farChanges.mjs'
import { checkFilesThere, downloadTo } from './farFiles.mjs'
import { farMachine, LINK } from './farMachine.mjs'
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
const wsl = process.platform === 'win32' && !windowsHost ? farMachine() : null
const root = realpathSync(tempFolder('far-folder-'))
const saves = join(root, 'saved here')
/** Starts a download too long to end before the app closes, where one can. */
let startVast
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
for (const folder of [saves, join(home, '.ssh'), join(there, 'work', 'my app'), join(there, 'work', 'docs'), join(there, 'kept'), join(there, 'bin'), bin]) mkdirSync(folder, { recursive: true })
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

/** The agent there is not asked for its models, so its menu has the names every Claude Code takes. */
async function checkModelsThere(draft) {
  const chip = draft.locator('.model-chip')
  await chip.click()
  const menu = draft.page().locator('.options-menu').first()
  const names = ['Fable (latest)', 'Opus (latest)', 'Sonnet (latest)', 'Haiku (latest)']
  const listed = async () => (await menu.locator('.menu-item .mi-label').allInnerTexts()).filter((name) => /latest/.test(name))
  check('its newest models can be picked by name', await until(async () => (await listed()).join() === names.join()), await menu.innerText())
  await draft.page().waitForTimeout(300)
  await captureWindow(app, join(shotsDir, 'far-folder-models.png')).catch(() => {})
  await menu.locator('.menu-item', { hasText: 'Opus (latest)' }).click()
  check('one picked is the one it starts with', await until(async () => /Opus/.test(await chip.innerText())), await chip.innerText())
  await chip.click()
  await menu.locator('.menu-item', { hasText: /^Default/ }).first().click()
  check('and the default again once that is picked', await until(async () => /Default model/.test(await chip.innerText())), await chip.innerText())
}

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
if (linux) Object.assign(env, { HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` })
const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
try {
  const page = await app.firstWindow({ timeout: 40_000 })
  const shot = (name) => captureWindow(app, join(shotsDir, `far-folder-${name}.png`)).catch(() => {})
  await page.waitForSelector('.pane', { timeout: 40_000 })
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  const entry = draft.getByRole('button', { name: /^Folder over SSH/ })
  check('the panel is not there until asked for', (await draft.locator('.far-folder').count()) === 0)
  check('the entry says it is in beta', (await entry.innerText()).includes('Beta'))
  await entry.click()
  const panel = draft.locator('.far-folder')
  const address = panel.getByLabel('SSH address')
  const connect = panel.getByRole('button', { name: 'Connect', exact: true })
  await address.waitFor()
  await address.fill('-oProxyCommand=calc')
  check('what is no address is refused where it is typed', (await panel.locator('.clone-problem').isVisible()) && (await connect.isDisabled()))
  await address.fill('')
  if (linux) {
    const names = async () => panel.getByRole('radio').allInnerTexts()
    check('the names of the ssh settings are listed, and no patterns', await until(async () => (await names()).map((n) => n.split('\n')[0]).join() === 'dev-box,away'), (await names()).join())
    await panel.getByRole('radio', { name: /^away/ }).click()
    await connect.click()
    check('one that cannot be reached says why', await until(async () => /Connection refused/.test(await panel.locator('.clone-error').innerText())), await panel.innerText())
    check('and offers to try it in a terminal', await panel.getByRole('button', { name: 'Try it in a terminal' }).isVisible())
    await shot('unreachable')

    await panel.getByRole('radio', { name: /^dev-box/ }).click()
    await shot('machines')
    await connect.click()
    const agree = panel.getByRole('button', { name: 'Put them there and connect' })
    check('the first time, it is asked before anything is put there', (await until(() => agree.isVisible(), 60_000)) && !existsSync(join(there, '.oyakata')), await panel.innerText())
    await shot('first')
    await agree.click()
    const path = panel.getByLabel('Folder on dev-box')
    check('then its folders are shown, from the home there', await until(async () => (await path.inputValue()) === there, 180_000), await panel.innerText())
    await panel.getByRole('button', { name: /^work/ }).click()
    check('a folder opens', await until(async () => (await path.inputValue()) === join(there, 'work')))
    check('a repository is marked', /^my app\s+Git$/.test((await panel.getByRole('button', { name: /^my app/ }).innerText()).trim()))
    await shot('folders')
    const use = panel.getByRole('button', { name: 'Use this folder' })
    await path.fill(join(there, 'none'))
    check('a path typed is not taken before it is opened', await use.isDisabled())
    await path.press('Enter')
    check('one that is not there says so', await until(async () => /no such folder/.test(await panel.locator('.clone-error').innerText())))
    const wrong = panel.locator('.clone-error')
    await path.fill(join(there, 'kept'))
    await path.press('Enter')
    check('one that may not be opened says so, and on a Mac how to allow it', await until(async () => /cannot be opened/.test(await wrong.innerText()) && /Allow full disk access/.test(await wrong.innerText()) === (process.platform === 'darwin')), await wrong.innerText())
    chmodSync(join(there, 'kept'), 0o700)
    await shot('kept')
    await panel.getByRole('button', { name: /^my app/ }).click()
    await until(async () => (await path.inputValue()) === join(there, 'work', 'my app'))
    await use.click()
    const chosen = draft.getByRole('radio', { name: /^my app/ })
    check('the folder is chosen, with its machine named', (await until(async () => (await chosen.getAttribute('aria-checked')) === 'true')) && /dev-box/.test(await chosen.innerText()), await draft.innerText())
    check('what the agent needs there is said', await until(async () => /Claude is not signed in on dev-box/.test(await draft.innerText()), 40_000), await draft.innerText())
    await checkModelsThere(draft)
    if (process.platform === 'darwin') check('and, of a Mac, that a sign-in on its own screen may not count', await until(async () => /may not work over SSH/.test(await draft.innerText())), await draft.innerText())
    await shot('chosen')

    await draft.getByRole('radio', { name: /^Shell/ }).click()
    await draft.locator('button.start').click()
    const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
    await until(() => page.locator('.pane .xterm').count().then((n) => n > 0), 60_000)
    await page.waitForTimeout(1500)
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type('echo "AT=$(basename "$PWD")=$((6*7))=END"')
    await page.keyboard.press('Enter')
    check('a shell runs in that folder there', await until(async () => /AT=my app=42=END/.test(await text()), 60_000), (await text()).slice(-400))
    // Found in the machine's own list of users, not in what the stand-in for ssh was given.
    await page.keyboard.type('echo "HOME=$HOME=$SHELL=END"')
    await page.keyboard.press('Enter')
    const own = userInfo()
    check('it is the person’s own shell, with their home', await until(async () => (await text()).includes(`HOME=${own.homedir}=${own.shell}=END`), 30_000), (await text()).slice(-400))
    await shot('running')
    // A file of that machine, named in its terminal, opens in the editor at its line.
    await page.keyboard.type('seq 90 > lines.txt; echo "./lines.txt:40"')
    await page.keyboard.press('Enter')
    const named = page.locator('.pane .xterm-rows > div', { hasText: /^\.\/lines\.txt:40/ })
    await named.waitFor({ timeout: 30_000 })
    const box = await named.boundingBox()
    await page.mouse.move(box.x + 20, box.y - 20)
    await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 5 })
    await page.locator(`.pane .term-host[title="${shownKeys('Ctrl+click to open')}"]`).waitFor({ timeout: 15_000 }).catch(() => {})
    await page.keyboard.down(COMMAND)
    await page.mouse.click(box.x + 20, box.y + box.height / 2)
    await page.keyboard.up(COMMAND)
    const linesTab = page.locator('.pane .tab.file-tab', { hasText: 'lines.txt' })
    const lineShown = page.locator('.pane .file-editor .active-line-number').first()
    check('a file its terminal names opens in the editor at its line', await until(async () => (await linesTab.count()) === 1 && (await lineShown.textContent({ timeout: 500 }).catch(() => '')) === '40', 30_000), await linesTab.count())
    if (await linesTab.count()) await linesTab.locator('.tab-x').click()
    rmSync(join(there, 'work', 'my app', 'lines.txt'), { force: true })
    await page.locator('.pane .xterm').first().click()
    await checkChangesThere(page, check, until, gitIn(join(there, 'work', 'my app')), { shot, pushes: true })
    // Its connection is cut, and none can be made for a while.
    const side = page.locator('.right-side')
    writeFileSync(join(root, 'down'), '')
    execFileSync('pkill', ['-f', 'far\\.js.{1,3}folder'])
    check('cut off, the panel says so, and how to connect', await until(async () => /Not connected to dev-box\. Open or restart a session there/.test(await side.innerText()), 30_000), await side.innerText())
    await shot('cut-off')
    rmSync(join(root, 'down'))
    // Looked at again as when the window comes back, which is at most every few seconds.
    check('and shows the changes once it can be reached', await until(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      return (await side.locator('.changes-file-row').count()) > 0
    }, 30_000), await side.innerText())
    const work = join(there, 'work', 'my app')
    const place = `ssh://dev-box${work}`
    await checkFilesThere(page, check, until, { app, write: (name, text) => {
      mkdirSync(dirname(join(work, name)), { recursive: true })
      writeFileSync(join(work, name), text)
    }, place, shot })
    // A folder of very many files, and a link that leads out of the session's folder.
    mkdirSync(join(work, 'many'))
    for (let i = 0; i < 30_000; i++) writeFileSync(join(work, 'many', `file-${i}.txt`), '')
    writeFileSync(join(there, 'work', 'docs', 'secret.txt'), 'not in the folder')
    symlinkSync(join(there, 'work', 'docs'), join(work, 'way-out'))
    const files = page.locator('.right-side')
    const linked = files.locator('[data-path="way-out"]')
    check('a link is shown as one', await until(async () => /Link/.test(await linked.innerText()), 30_000))
    const through = await page.evaluate(async (at) => [await window.oyakata.folderEntries(at, 'way-out'), await window.oyakata.readTextFile(`${at}/way-out/secret.txt`), await window.oyakata.fileExists('way-out/secret.txt', at)], place)
    check('and nothing is read through it', JSON.stringify(through) === '[null,{"error":"outside"},false]', JSON.stringify(through))
    const began = Date.now()
    await files.locator('[data-path="many"]').click()
    check('a folder of 30,000 files opens, and says that there are more', await until(async () => (await files.locator('[data-path="many/…"]').count()) === 1, 30_000))
    console.log(`     it took ${Date.now() - began} ms`)
    await files.locator('[data-path="many"]').click()

    // Go to Definition in a file there: not searched yet, and it says so (F12 is not the developer tools there either).
    writeFileSync(join(work, 'far.ts'), 'export const x = thing()\n')
    await until(() => files.locator('[data-path="far.ts"]').isVisible(), 30_000)
    await files.locator('[data-path="far.ts"]').dblclick()
    const editor = page.locator('.pane .file-editor')
    await until(async () => /thing/.test(await editor.locator('.view-lines').innerText()), 30_000)
    await editor.locator('.view-lines').click()
    // To the start of the text: Control+Home does nothing on a Mac.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    for (let i = 0; i < 19; i++) await page.keyboard.press('ArrowRight')
    await page.keyboard.press('F12')
    const note = editor.locator('.monaco-editor-overlaymessage')
    check('F12 in a file there says it is not available there yet', await until(async () => /not available yet for files on another computer/.test(await note.innerText().catch(() => '')), 10_000), await note.innerText().catch(() => ''))
    check('and does not open the developer tools', !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened())))
    await page.keyboard.press('Escape')
    // Its tab closed, for the one editor below.
    await page.keyboard.press('ControlOrMeta+W')
    await until(async () => (await page.locator('.pane .tab', { hasText: 'far.ts' }).count()) === 0)

    // The connection is cut with the files shown: they stay in view, and are followed again after it.
    await files.locator('[data-path="a.txt"]').dblclick()
    await until(async () => /three/.test(await editor.locator('.view-lines').innerText()), 30_000)
    const apart = files.getByText(/^Not connected to dev-box\./)
    writeFileSync(join(root, 'down'), '')
    execFileSync('pkill', ['-f', 'far\\.js.{1,3}folder'])
    check('cut off, the Files panel says so and keeps what it shows', (await until(() => apart.isVisible(), 30_000)) && (await files.locator('[data-path="a.txt"]').isVisible()), (await files.innerText()).slice(0, 600))
    await editor.locator('.view-lines').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('typed while cut off')
    check('what is typed then is kept, and it says why it is not saved', (await until(() => editor.getByText('Not connected to dev-box. Your edits are kept here.').isVisible(), 30_000)) && !/while cut off/.test(readFileSync(join(work, 'a.txt'), 'utf8')), await editor.innerText())
    await shot('files-cut-off')
    rmSync(join(root, 'down'))
    check('which goes once it can be reached', await until(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      return !(await apart.isVisible())
    }, 30_000), (await files.innerText()).slice(0, 600))
    check('and what was typed is saved then', (await until(() => /three\ntyped while cut off/.test(readFileSync(join(work, 'a.txt'), 'utf8')), 30_000)) && (await until(async () => !(await editor.getByText(/^Not connected to/).isVisible()))), readFileSync(join(work, 'a.txt'), 'utf8'))
    check('with nothing left beside it', !readdirSync(work).some((name) => name.includes('.oyakata-part')), readdirSync(work).join())
    writeFileSync(join(work, 'after-the-cut.txt'), '')
    check('and a file made after that shows', await until(() => files.locator('[data-path="after-the-cut.txt"]').isVisible(), 30_000), (await files.innerText()).slice(0, 600))

    // Cut off partway through a download. The file takes no room there, and long enough to come.
    const vast = join(work, 'vast.bin')
    const makeVast = () => {
      writeFileSync(vast, '')
      truncateSync(vast, 4 * 1024 ** 3)
    }
    makeVast()
    await until(() => files.locator('[data-path="vast.bin"]').isVisible(), 30_000)
    await downloadTo(app, join(saves, 'cut.bin'))
    await files.locator('[data-path="vast.bin"]').click({ button: 'right' })
    await page.locator('.menu-item').filter({ hasText: /^Download…/ }).click()
    const download = files.locator('.web-download')
    check('a large file says how much of it has come', await until(async () => /[\d.]+ MB of 4\.3 GB/.test(await download.innerText()), 30_000), await files.innerText())
    check('and is not there under its name before it is whole', readdirSync(saves).length === 1 && /^oyakata-.+\.part$/.test(readdirSync(saves)[0]), readdirSync(saves).join())
    await shot('files-downloading')
    writeFileSync(join(root, 'down'), '')
    execFileSync('pkill', ['-f', 'far\\.js.{1,3}folder'])
    check('cut off, its row says why it stopped', await until(async () => (await download.innerText()).includes('The connection to dev-box was lost. Download the file again once it is back.'), 30_000), await files.innerText())
    check('and nothing of it is left', readdirSync(saves).length === 0, readdirSync(saves).join())
    await shot('files-download-cut-off')
    rmSync(join(root, 'down'))
    rmSync(vast)
    await download.getByRole('button', { name: 'Dismiss download' }).click()
    check('files can be read once it can be reached', await until(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      return !(await apart.isVisible())
    }, 30_000), (await files.innerText()).slice(0, 600))
    // Asked for at the very end, so that the app closes partway through it.
    startVast = async () => {
      makeVast()
      await downloadTo(app, join(saves, 'closed.bin'))
      const why = await page.evaluate((at) => window.oyakata.downloadFar(at), `${place}/vast.bin`)
      check('a download is under way as the app closes', why === null && (await until(() => readdirSync(saves).length === 1, 30_000)), `${why} ${readdirSync(saves).join()}`)
    }

    // The one that deletes there is ended partway through a large folder.
    const leftIn = (name) => (existsSync(join(work, name)) ? readdirSync(join(work, name)).length : 0)
    const askToDelete = async () => {
      await files.locator('[data-path="many"]').click({ button: 'right' })
      await page.locator('.menu-item').filter({ hasText: /^Delete permanently…/ }).click()
      await page.locator('.file-tree-dialog').getByRole('button', { name: 'Delete permanently' }).click()
    }
    const dialog = page.locator('.file-tree-dialog')
    const all = leftIn('many')
    const beside = () => readdirSync(work).filter((name) => name !== 'many').sort().join()
    const others = beside()
    await askToDelete()
    // Looked at without a pause: it takes a second or so.
    for (const end = Date.now() + 20_000; leftIn('many') === all && Date.now() < end; );
    writeFileSync(join(root, 'down'), '')
    execFileSync('pkill', ['-f', 'far\\.js.{1,3}folder'])
    check('cut off while a large folder is deleted, it says that some of it may be gone', await until(async () => (await dialog.innerText()).includes('Some or all of it may be deleted already: look at the files again first.'), 30_000), await dialog.innerText({ timeout: 500 }).catch(() => 'no dialog'))
    const left = leftIn('many')
    check('which is so, and nothing beside it is', left > 0 && left < all && beside() === others, `${left} of ${all} left; ${beside()}`)
    console.log(`     ${left} of ${all} were left`)
    await shot('files-delete-cut-off')
    await page.keyboard.press('Escape')
    rmSync(join(root, 'down'))
    check('once it can be reached, what is left is still listed', (await until(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      return !(await apart.isVisible())
    }, 30_000)) && (await files.locator('[data-path="many"]').isVisible()), (await files.innerText()).slice(0, 600))
    await askToDelete()
    check('and deleted when asked again', (await until(async () => (await dialog.count()) === 0 && !existsSync(join(work, 'many')), 30_000)) && beside() === others, await dialog.innerText({ timeout: 500 }).catch(() => ''))

    const tree = join(there, 'work', 'the fix')
    gitIn(work)('worktree', 'add', '-q', '-b', 'fix', tree)
    const cut = () => {
      writeFileSync(join(root, 'down'), '')
      execFileSync('pkill', ['-f', 'far\\.js.{1,3}folder'])
      return () => rmSync(join(root, 'down'))
    }
    // Taken before origin, which is a folder.
    gitIn(work)('remote', 'add', 'upstream', 'https://github.com/example/app.git')
    await checkWorktreesThere(page, check, until, {
      userData, repository: work, tree, place: (path) => `ssh://dev-box${path}`, shot,
      pick: (page) => page.getByRole('radio', { name: /^my app/ }).click(),
      exists: existsSync,
      write: (path, text = 'mine') => appendFileSync(path, `${text}\n`),
      link: symlinkSync,
      takeAway: (path) => void gitIn(work)('worktree', 'remove', '--force', path),
      branches: () => gitIn(work)('branch', '--format=%(refname:short)').trim().split('\n'),
      cut,
    })
    await checkPullRequestsThere(page, check, until, { bin, place: `ssh://dev-box${tree}`, userData, shot, cut })
    await checkPullRequestStartsThere(page, check, until, { app, bin, git: gitIn(work), repository: work, place: `ssh://dev-box${work}`, userData, shot, pick: (page) => page.getByRole('radio', { name: /^my app/ }).click() })
    await checkPullRequestMadeFromThere(page, check, until, { bin, git: gitIn(work), place: `ssh://dev-box${tree}`, userData, shot })
  } else if (windowsHost) {
    await panel.getByRole('radio', { name: new RegExp(`^${windowsHost}`) }).click()
    await connect.click()
    const path = panel.getByLabel(`Folder on ${windowsHost}`)
    const agree = panel.getByRole('button', { name: 'Put them there and connect' })
    // Another check may have put them there before.
    await until(async () => (await agree.isVisible()) || (await path.isVisible()), 60_000)
    if (await agree.isVisible()) await agree.click()
    check('the folders of the home there are shown', await until(async () => /^[A-Z]:\/Users\/[^/]+$/.test(await path.inputValue()), 180_000), await panel.innerText())
    const homeThere = await path.inputValue()
    check('without what Windows hides in it', (await panel.getByRole('button', { name: /^(AppData|Application Data|Cookies)$/ }).count()) === 0 && (await panel.getByRole('button', { name: /^Documents$/ }).isVisible()), await panel.innerText())
    await shot('windows-home')
    const up = panel.getByRole('button', { name: 'Up one folder' })
    const use = panel.getByRole('button', { name: 'Use this folder' })
    const at = async (folder) => until(async () => (await path.inputValue()) === folder)
    await up.click()
    check('the folder above opens', await at('C:/Users'), await path.inputValue())
    await up.click()
    check('and the drive above that', await at('C:/'), await path.inputValue())
    await up.click()
    check('above a drive are the drives, and none to work in', (await at('/')) && (await panel.getByRole('button', { name: /^C:$/ }).isVisible()) && (await up.count()) === 0 && (await use.isDisabled()), await panel.innerText())
    await shot('windows-drives')
    await panel.getByRole('button', { name: /^C:$/ }).click()
    check('a drive opens', await at('C:/'), await path.inputValue())
    await panel.getByRole('button', { name: /^Users$/ }).click()
    check('a folder in it opens', await at('C:/Users'), await path.inputValue())
    await path.fill('C:\\Users\\Public')
    await path.press('Enter')
    // Open to those signed in at the machine itself, and to administrators.
    check('one that is not the person\'s to open says so', await until(async () => /cannot be opened/.test(await panel.locator('.clone-error').innerText())), await panel.innerText())
    await path.fill(`${homeThere}/Documents`.replaceAll('/', '\\'))
    await path.press('Enter')
    check('a path typed as Windows writes it is opened', await at(`${homeThere}/Documents`), await panel.innerText())
    await up.click()
    await at(homeThere)
    await panel.getByRole('button', { name: /^it's an app/ }).click()
    check('a folder with a quote in its name opens', await at(`${homeThere}/it's an app`), await path.inputValue())
    await use.click()
    const chosen = draft.getByRole('radio', { name: /^it's an app/ })
    check('the folder is chosen, with its machine named', (await until(async () => (await chosen.getAttribute('aria-checked')) === 'true')) && (await chosen.innerText()).includes(windowsHost), await draft.innerText())
    check('what the agent needs there is said', await until(async () => new RegExp(`Claude is not signed in on ${windowsHost}`).test(await draft.innerText()), 60_000), await draft.innerText())
    await checkModelsThere(draft)
    // Claude Code runs there as a chat too: this check goes on in its terminal.
    check('a chat is offered, and the terminal', (await draft.getByText(/^Start chat/).count()) > 0 && (await draft.getByText(/^Start in the terminal/).count()) > 0, await draft.innerText())
    await shot('windows-chosen')
    await draft.getByRole('button', { name: /^Start in the terminal/ }).click()
    const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
    check('the agent installed there runs in that folder', await until(async () => (await text()).replaceAll('\\', '/').toLowerCase().includes(`at=${homeThere}/it's an app=end`.toLowerCase()), 120_000), (await text()).slice(-600))
    await shot('windows-running')

    const work = `${homeThere}/work/my app`
    const tree = `${homeThere}/work/the fix`
    console.log(onWindows(`
      $null = New-Item -ItemType Directory -Force '${work}'
      Set-Location '${work}'
      git init -q -b main
      Set-Content -Encoding ascii a.txt 'one'
      git add a.txt
      git -c user.name=t -c user.email=t@example.com commit -qm first
      git worktree add -q -b fix '${tree}'
      git worktree list`))
    await checkWorktreesThere(page, check, until, {
      userData, repository: work, tree, place: (path) => `ssh://${windowsHost}/${path}`, shot,
      pick: async (page) => {
        const known = page.getByRole('radio', { name: /^my app/ })
        if (await known.isVisible()) return known.click()
        await entry.click()
        await panel.getByRole('radio', { name: new RegExp(`^${windowsHost}`) }).click()
        await connect.click()
        await until(async () => (await path.inputValue()) === homeThere, 60_000)
        await path.fill(work)
        await path.press('Enter')
        await until(() => use.isEnabled())
        await use.click()
      },
      exists: (path) => onWindows(`Test-Path '${path}'`) === 'True',
      write: (path, text = 'mine') => onWindows(`Add-Content -Encoding ascii '${path}' '${text}'`),
      link: (to, path) => onWindows(`$null = New-Item -ItemType Junction -Path '${path}' -Target '${to}'`),
      takeAway: (path) => void onWindows(`git -C '${work}' worktree remove --force '${path}'`),
      branches: () => onWindows(`git -C '${work}' branch '--format=%(refname:short)'`).split(/\r?\n/),
    })
  } else if (wsl) {
    console.log('skipped in part: of a folder on another machine only its worktrees were looked at; the rest needs Linux, macOS or a Windows machine that has an SSH server')
    const { name } = wsl.machine
    const base = wsl.bash('mktemp -d "$HOME/oyakata-folder-XXXXXX"')
    const work = `${base}/my app`
    const tree = `${base}/the fix`
    wsl.bash(`set -e
      mkdir -p "$1" ~/.local/bin
      printf %s "$3" > ~/.local/bin/claude
      chmod +x ~/.local/bin/claude
      cd "$1"
      git init -q -b main
      echo one > a.txt
      git add a.txt
      git -c user.name=t -c user.email=t@example.com commit -qm first
      git worktree add -q -b fix "$2"`, work, tree, readFileSync(join(there, 'bin', 'claude'), 'utf8'))
    const path = panel.getByLabel(`Folder on ${name}`)
    const agree = panel.getByRole('button', { name: 'Put them there and connect' })
    const use = panel.getByRole('button', { name: 'Use this folder' })
    await panel.getByRole('button', { name: 'Cancel' }).click()
    await checkWorktreesThere(page, check, until, {
      userData, repository: work, tree, place: wsl.place, shot,
      pick: async (page) => {
        const known = page.getByRole('radio', { name: /^my app/ })
        if (await known.isVisible()) return known.click()
        await entry.click()
        await panel.getByRole('radio', { name: new RegExp(`^${name}`) }).click()
        await connect.click()
        // Another check may have put the app's parts there before.
        await until(async () => (await agree.isVisible()) || (await path.isVisible()), 60_000)
        if (await agree.isVisible()) await agree.click()
        check('the folders of the home there are shown', await until(async () => /^\/home\//.test(await path.inputValue()), 180_000), await panel.innerText())
        await path.fill(work)
        await path.press('Enter')
        await until(() => use.isEnabled())
        await use.click()
      },
      exists: (path) => wsl.bash('[ -e "$1" ] && echo yes || echo no', path) === 'yes',
      write: (path, text = 'mine') => wsl.bash('echo "$2" >> "$1"', path, text),
      link: (to, path) => wsl.bash(`${LINK}link "$1" "$2"`, to, path),
      takeAway: (path) => void wsl.bash('git -C "$1" worktree remove --force "$2"', work, path),
      branches: () => wsl.bash(`git -C "$1" branch '--format=%(refname:short)'`, work).split('\n'),
    })
  } else {
    console.log('skipped in part: nothing on another machine was looked at, which needs Linux, macOS or a Windows machine that has an SSH server')
  }

  // Which distributions of WSL there are is made up here: no machine of the checks has any.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('machines:list')
    ipcMain.handle('machines:list', () => ({ wsl: [{ name: 'Ubuntu', running: true }, { name: 'Debian', running: false }, { name: 'Fedora', running: null }], ssh: ['build-box'] }))
  })
  if (await panel.isVisible()) await panel.getByRole('button', { name: 'Cancel' }).click()
  else await page.getByRole('button', { name: 'New session', exact: true }).click()
  await entry.click()
  const rows = async () => (await panel.getByRole('radio').allInnerTexts()).map((row) => row.split(/\s*\n\s*/).join(' '))
  check('a distribution of WSL says whether it runs, and nothing when that is not known', await until(async () => (await rows()).join() === 'Ubuntu WSL Running,Debian WSL Stopped,Fedora WSL,build-box SSH'), (await rows()).join())
  await shot('wsl')
  await startVast?.()
} finally {
  check('the app closes by itself', await closeApp(app))
}
if (startVast) check('nothing of the download is left', readdirSync(saves).length === 0, readdirSync(saves).join())
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
