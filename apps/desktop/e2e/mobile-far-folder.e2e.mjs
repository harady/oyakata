// End-to-end check of starting a session from a phone in a folder on another machine: only one the
// person used and trusted is offered, with its machine's name; out of reach, nothing starts and the
// phone says so; reached, it starts there and its agent is told its permission mode; and when
// another machine answers to the name, nothing starts. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` (as for
// far-folder.e2e.mjs), so it is checked on Linux only. Node is downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e mobile-far-folder

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'linux') {
  console.log('skipped: it needs Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('mobile-far-'))
const here = join(root, 'here')
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
const api = join(there, 'api')
const down = join(root, 'down')
for (const folder of [here, join(home, '.ssh'), bin, join(there, 'bin'), api, join(there, 'other')]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(there, '.bashrc'), 'PATH=$HOME/bin:$PATH\n')
writeFileSync(join(there, '.bash_profile'), '. ~/.bashrc\n')
writeFileSync(join(there, 'bin', 'claude'), `#!/bin/sh
if [ "$1" = auth ]; then echo '{"loggedIn": true}'; exit; fi
echo "$PWD $*" >> "$HOME/started.txt"
exec cat
`, { mode: 0o755 })
writeFileSync(join(bin, 'ssh'), `#!/bin/sh
if [ -e '${down}' ]; then echo "ssh: connect to host dev-box port 22: Network is unreachable" >&2; exit 255; fi
for last; do :; done
export HOME='${there}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })
// With a file changed there that is not committed.
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: api })
writeFileSync(join(api, 'notes.md'), 'a note\n')
// Kept from a phone: a secret, and what a link leads to outside the folder.
writeFileSync(join(api, '.env'), 'TOKEN=secret\n')
writeFileSync(join(there, 'outside.txt'), 'outside\n')
symlinkSync(join(there, 'outside.txt'), join(api, 'link.txt'))
const place = (path) => `ssh://dev-box${path}`
const port = 20000 + Math.floor(Math.random() * 20000)
const stateFile = join(userData, 'state.json')
const session = (id, cwd, at) => ({ id, vendor: 'shell', cwd, title: id, createdAt: at, lastActiveAt: at })
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  // In no pane, so none of them starts, nor is the machine reached for one.
  sessions: [session('s_here', here, 3), session('s_api', place(api), 2), session('s_other', place(join(there, 'other')), 1)],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { mobile: true, trustedFolders: [here, place(api)] },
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
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const startedThere = () => (existsSync(join(there, 'started.txt')) ? readFileSync(join(there, 'started.txt'), 'utf8').trim().split('\n') : [])
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))),
  HOME: home,
  PATH: `${bin}${delimiter}${process.env.PATH}`,
  OYAKATA_USER_DATA: userData,
  OYAKATA_HIDDEN: '1',
  OYAKATA_LANGUAGE: 'en',
  OYAKATA_TRUST_ALL_FOLDERS: '',
  OYAKATA_MOBILE_PORT: String(port),
  OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
}
/** The app started, and a phone's page paired with it, at its form for a new session. */
const open = async () => {
  const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })
  const page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.sidebar')
  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  await phone.getByRole('button', { name: 'New session' }).click()
  const form = phone.locator('.phone-new-form')
  await form.waitFor()
  return { app, page, phone, form, folder: form.locator('label', { hasText: 'Folder' }).locator('select') }
}
const shot = async (app, name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  }).catch(() => null)
  if (png) writeFileSync(join(shotsDir, `mobile-far-folder-${name}.png`), Buffer.from(png, 'base64'))
}
const fill = async (form, folder) => {
  await form.locator('select').first().selectOption('claude')
  await folder.selectOption(place(api))
  await form.locator('#phone-first-message').fill('Look around')
}

let { app, page, phone, form, folder } = await open()
try {
  const listed = await folder.locator('option').allInnerTexts()
  check('the folder there that is trusted is offered with its machine, and no other', listed.join() === 'here,api · dev-box', listed.join())
  await fill(form, folder)
  check('no worktree of it is offered', (await form.locator('.phone-worktree').count()) === 0)
  await form.locator('.phone-start-options summary').click()
  const options = form.locator('.phone-start-options')
  check('of the options, only the permission mode', await until(async () => (await options.locator('select').count()) === 1 && /Permissions/.test(await options.innerText())), await options.innerText())
  check('with the one it is told when none is chosen', (await options.locator('option').first().innerText()) === 'Default (Ask permissions)', await options.innerText())
  await shot(app, 'chosen')

  writeFileSync(down, '')
  const start = form.locator('.phone-start')
  const said = form.locator('.warn')
  await start.click()
  check('out of reach, the phone says so, with the machine’s name', await until(async () => (await said.innerText()) === 'Could not connect to dev-box. Nothing was started.', 60_000), await form.innerText())
  await shot(app, 'apart')
  rmSync(down)
  await start.click()
  check('nothing is put on one that has nothing of the app’s yet', await until(async () => (await said.innerText()).startsWith('Connect to dev-box from the New session page'), 60_000), await form.innerText())
  check('and no session was made', saved().sessions.length === 3, JSON.stringify(saved().sessions))

  const connected = await page.evaluate(() => window.oyakata.connectMachine({ kind: 'ssh', name: 'dev-box' }, true))
  check('the person connects to it on the computer', connected.ok, JSON.stringify(connected))
  await start.click()
  check('then it starts there', await until(() => startedThere().length > 0, 60_000), await phone.locator('body').innerText())
  check('in its folder, told its permission mode', startedThere()[0]?.startsWith(`${api} `) && / --permission-mode manual\b/.test(startedThere()[0]), startedThere()[0])
  check('and the phone opens it', await until(async () => (await phone.locator('.phone-new-form').count()) === 0), await phone.locator('body').innerText())
  const read = []
  phone.on('request', (r) => {
    const { pathname } = new URL(r.url())
    if (['/api/changes', '/api/read-folder', '/api/read-file'].includes(pathname)) read.push(pathname)
  })
  const changes = phone.locator('.phone-changes')
  check('its changes there can be opened', await until(async () => (await changes.innerText()).startsWith('Changes on dev-box')), await phone.locator('body').innerText())
  await page.waitForTimeout(1_000)
  check('that machine is asked nothing before', read.length === 0, read.join())
  await shot(app, 'lines')
  await changes.click()
  const over = phone.locator('.phone-over').last()
  check('opened, they list the file changed there', await until(async () => (await over.innerText()).includes('notes.md') && !/No changes|could not/.test(await over.innerText()), 60_000), await over.innerText())
  check('with no way to commit', (await over.locator('.phone-commit').count()) === 0)
  await shot(app, 'changes')
  await over.locator('.phone-file', { hasText: '.env' }).click()
  check('the lines of a secret are not shown', await until(async () => (await phone.locator('.phone-over').count()) === 2 && !/Loading/.test(await over.innerText())) && !(await over.innerText()).includes('TOKEN'), await over.innerText())
  await phone.goBack()
  await until(async () => (await phone.locator('.phone-over').count()) === 1)
  await over.locator('.phone-file', { hasText: 'notes.md' }).click()
  check('and those of the file are', await until(async () => (await over.locator('.diff-line.add').innerText()).includes('a note')), await over.innerText())
  await phone.goBack()
  await until(async () => (await phone.locator('.phone-over').count()) === 1)
  await phone.goBack()
  await until(async () => (await phone.locator('.phone-over').count()) === 0)
  await phone.locator('.phone-files-line').click()
  const names = () => over.locator('.phone-file').allInnerTexts().then((all) => all.map((text) => text.replace(/\s*›\s*$/, '').trim()).join())
  check('its files there are listed, without the secret, the link and the git folder', await until(async () => (await names()) === 'notes.md', 60_000), await over.innerText())
  await shot(app, 'files')
  await over.locator('.phone-file').click()
  check('and one can be read', await until(async () => (await over.locator('.phone-text').innerText()).trim() === 'a note'), await over.innerText())
  await phone.goBack()
  await phone.goBack()
  await until(async () => (await phone.locator('.phone-over').count()) === 0)
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const started = saved().sessions.find((s) => s.vendor === 'claude')
  const asks = async (path, init = {}) => (await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } })).json()
  const linked = await asks(`/api/read-file?session=${started.id}&path=link.txt`)
  check('nor is what the link leads to, asked for all the same', linked.file?.kind === 'none', JSON.stringify(linked))
  const committed = await asks('/api/commit', { method: 'POST', body: JSON.stringify({ session: started.id, message: 'x', stamp: 'a' }) })
  check('and nothing is committed there', committed.ok === false && execFileSync('git', ['status', '--porcelain'], { cwd: api, encoding: 'utf8' }).includes('?? notes.md'), JSON.stringify(committed))
  const offered = await asks(`/api/git-push?session=${started.id}`)
  const pushed = await asks('/api/git-push', { method: 'POST', body: JSON.stringify({ session: started.id, stamp: '0'.repeat(20) }) })
  check('nor is a push offered or made', offered.push === null && pushed.ok === false && pushed.why === 'changed', JSON.stringify([offered, pushed]))
  await shot(app, 'started')
  await page.waitForTimeout(2_000)
  check('once', startedThere().length === 1 && saved().sessions.length === 4, JSON.stringify(startedThere()))
  check('the app closes by itself', await closeApp(app, 'first'))

  // Another machine answers to the name: it has another word of its own.
  const word = join(there, '.oyakata', 'data', readFileSync(join(userData, 'far-id'), 'utf8').trim(), 'machine-word')
  check('the machine has a word of its own', existsSync(word), word)
  writeFileSync(word, '00000000-0000-4000-8000-000000000000\n')
  // Out of reach until the phone asks, so that the app does not find it out before.
  writeFileSync(down, '')
  ;({ app, page, phone, form, folder } = await open())
  await phone.locator('.phone-back').click()
  await phone.locator('.phone-session', { hasText: 'Claude' }).click()
  await phone.locator('.phone-changes').click()
  const cut = phone.locator('.phone-over')
  check('while that machine is not connected, its changes say so, and not that there are none', await until(async () => (await cut.innerText()).includes('That machine is not connected.')) && !(await cut.innerText()).includes('No changes'), await cut.innerText())
  await shot(app, 'not-connected')
  await phone.goBack()
  await until(async () => (await cut.count()) === 0)
  await phone.goBack()
  await phone.getByRole('button', { name: 'New session' }).click()
  await form.waitFor()
  await fill(form, folder)
  rmSync(down)
  await form.locator('.phone-start').click()
  check('another machine by that name: nothing starts', await until(async () => (await form.locator('.warn').innerText()).startsWith('That folder is not trusted any more.'), 60_000), await phone.locator('body').innerText())
  check('nor is a session made', saved().sessions.length === 4 && startedThere().length === 1, JSON.stringify([saved().sessions.length, startedThere()]))
  check('and its folder is offered no more', await until(async () => (await folder.locator('option').allInnerTexts()).join() === 'here'), (await folder.locator('option').allInnerTexts()).join())
} finally {
  check('the app closes by itself', await closeApp(app, 'last'))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
