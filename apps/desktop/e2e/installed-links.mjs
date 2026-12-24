// Run only on a fresh GitHub-hosted runner, Windows, Linux or macOS (.github/workflows/windows-installed.yml).
// The installed app is what the system opens a link such as oyakata://new?prompt=… with. Here the system
// is given such links, as a browser gives them: while the app runs, and with it closed. On Windows, one that
// carries arguments of its own too. Removed, the app leaves nothing that opens them.
// APP holds what to install: an .exe, a .deb, or on macOS the built .app.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, RUNNER_TEMP, APP: file, APPDATA, LOCALAPPDATA } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && file && existsSync(file))
assert(process.env.OYAKATA_HIDDEN === '1')
const system = process.platform
const data = { win32: join(APPDATA ?? '', 'Oyakata'), darwin: join(homedir(), 'Library/Application Support/Oyakata'), linux: join(homedir(), '.config/Oyakata') }[system]
const exe = { win32: join(LOCALAPPDATA ?? '', 'Programs/oyakata/Oyakata.exe'), darwin: '/Applications/Oyakata.app/Contents/MacOS/Oyakata', linux: '/opt/Oyakata/oyakata' }[system]
assert(!existsSync(data), 'Expected a clean runner')
const work = join(RUNNER_TEMP, 'links-sample')
mkdirSync(work, { recursive: true })

/** Runs a program to its end and gives its exit code and what it wrote. */
const run = (program, args) => {
  const ended = spawnSyncHidden(program, args, { encoding: 'utf8', timeout: 180_000 })
  return { status: ended.status, said: `${ended.stdout ?? ''}${ended.stderr ?? ''}`.trim() }
}
const powershell = (command) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command])
const must = (what, { status, said }) => {
  assert.equal(status, 0, `${what}: ${said}`)
  return said
}
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) if (await test()) return
  throw Error(reason)
}

function install() {
  // Twice on Windows, the second time as an update does it: the uninstaller of the first runs in between.
  if (system === 'win32') for (const args of [['/S'], ['/S', '--updated']]) must('The installer failed', run(file, args))
  else if (system === 'linux') must('The package did not install', run('sudo', ['apt-get', 'install', '-y', file]))
  else must('The app was not copied', run('ditto', [file, '/Applications/Oyakata.app']))
}
/** Has the system open a link, as a browser does once the person agreed. */
const open = (url) => system === 'win32'
  ? powershell(`Start-Process -FilePath '${url}'`)
  : system === 'darwin' ? run('open', [url])
    // It can stay until the program it started ends.
    : (spawnHidden('xdg-open', [url], { stdio: 'ignore' }), { status: 0, said: '' })
const link = (words) => `oyakata://new?prompt=${encodeURIComponent(words)}`
/** What the system opens these links with; empty when nothing. */
const opener = () => system === 'win32'
  ? powershell("(Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Classes\\oyakata\\shell\\open\\command' -ErrorAction SilentlyContinue).'(default)'").said
  : run('xdg-mime', ['query', 'default', 'x-scheme-handler/oyakata']).said

const state = () => { try { return JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')) } catch { return null } }
const seed = () => {
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, settings: { trustedFolders: [work] },
    sessions: [{ id: 's_shell', vendor: 'shell', title: 'Shell', cwd: work, createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
    activeWorkbenchId: 'wb_main',
  }))
}
let failed = 0
const check = async (name, test) => {
  try {
    await test()
    console.log('PASS', name)
  } catch (error) {
    failed++
    console.log('FAIL', name, '-', String(error.message).slice(0, 800))
  }
}
const hosts = () => powershell("(Get-Process -Name oyakata-host -ErrorAction SilentlyContinue).Id -join ','").said

install()
assert(existsSync(exe), 'The program is not where it is installed')
seed()
if (system === 'win32') await check('the installer has links open the app', () => assert.equal(opener().toLowerCase(), `"${exe.replaceAll('/', '\\')}" "%1"`.toLowerCase()))
if (system === 'linux') await check('the package has links open the app', () => assert.equal(opener(), 'oyakata.desktop'))

// The packaged app has no Node inspector: its page is looked at through a port on loopback.
const app = spawnHidden(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { stdio: ['ignore', 'ignore', 'pipe'] })
let log = ''
app.stderr.on('data', (chunk) => { log = (log + chunk).slice(-16384) })
const port = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
let browser, page
try {
  await until(port, `The installed app did not open: ${log}`)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port()}`)
  const context = browser.contexts()[0]
  await until(() => (page = context.pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
  await page.locator('.pane .xterm-rows').first().waitFor({ timeout: 60_000 })
  const box = page.locator('.new-page:visible textarea').first()
  const shows = (words) => until(async () => (await box.inputValue({ timeout: 1000 }).catch(() => null)) === words, `Not shown: ${words}`, 30)

  await check('a link opened by the system shows its message in the running app', async () => {
    must('The system did not open it', open(link('Say hello. Then "stop" & wait 100%')))
    await shows('Say hello. Then "stop" & wait 100%')
    assert.match(await page.locator('.new-page:visible .link-note').innerText(), /came from a link outside Oyakata/)
  })
  if (system === 'win32') await check('arguments put into a link do nothing', async () => {
    await until(hosts, 'No session host runs')
    const before = hosts()
    for (const more of ['" --stop-session-host-for-uninstall "', '" -- --stop-session-host-for-uninstall "', `" -- "${work}`]) {
      open(`oyakata://new?prompt=other${more}`)
      await wait(4000)
    }
    assert.equal(hosts(), before, 'The session host was stopped')
    await shows('Say hello. Then "stop" & wait 100%')
    assert.equal(state().sessions.filter((s) => s.draft).length, 1, 'Another page was opened')
  })
} catch (error) {
  failed++
  console.log('FAIL', error, 'On screen:', JSON.stringify((await page?.locator('body').innerText().catch(() => ''))?.slice(0, 1500)))
} finally {
  await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await until(() => app.exitCode !== null, 'The app did not quit').catch((error) => { failed++; console.log('FAIL', error.message); app.kill() })
  await browser?.close().catch(() => {})
}

// With the app closed. The message itself is looked at while it runs; here, that the page is there.
renameSync(data, `${data}-before`)
seed()
await check('a link starts the app when it is closed, and shows its page', async () => {
  must('The system did not open it', open(link('Opened with the app closed')))
  await until(() => state()?.sessions.some((s) => s.draft), 'No page was opened', 90)
  const page = state().sessions.find((s) => s.draft)
  console.log('The page:', JSON.stringify(page))
  assert(page.cwd === '', 'A folder was chosen')
})

if (system === 'win32') await check('uninstalled, nothing opens links any more', async () => {
  must('The uninstaller failed', run(join(LOCALAPPDATA, 'Programs/oyakata/Uninstall Oyakata.exe'), ['/S']))
  await until(() => !existsSync(exe) && !opener(), `Left: ${opener()}`, 90)
  assert.equal(powershell("Test-Path -LiteralPath 'HKCU:\\Software\\Classes\\oyakata'").said, 'False')
})
if (system === 'linux') await check('uninstalled, nothing opens links any more', async () => {
  must('The package was not removed', run('sudo', ['apt-get', 'remove', '-y', 'oyakata']))
  assert.equal(opener(), '')
})
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
