// A project opened through a link (a junction on Windows, a symbolic link elsewhere) is one project in the
// sidebar: with the worktree git names by the folder's real place, and with a session opened there directly.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = realpathSync.native(tempFolder())
const real = join(userData, 'real', 'shop')
const link = join(userData, 'link')
const linked = join(link, 'shop')
const other = join(userData, 'other', 'shop')
for (const folder of [real, other]) mkdirSync(folder, { recursive: true })
symlinkSync(join(userData, 'real'), link, 'junction')
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: real, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'Initial commit')

const standIn = join(userData, 'shell.mjs')
writeFileSync(standIn, "process.stdout.write('Ready\\r\\n> ')\nprocess.stdin.resume()\n")
// Saved of the project under its real place, which is not the path it is listed by.
const saved = {
  trustedFolders: [real],
  repositoryPreferences: [{ folder: real, badge: { shape: 'text', color: '#1f6feb', text: 'SH' }, muted: true }],
}
const port = 20000 + Math.floor(Math.random() * 20000)
const launch = (data, shown) => {
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_linked', vendor: 'shell', cwd: linked, title: 'Through the link', createdAt: 1 },
      { id: 's_other', vendor: 'shell', cwd: other, title: 'Another folder', createdAt: 2 },
      { id: 's_direct', vendor: 'shell', cwd: real, title: 'Opened directly', createdAt: 3 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: shown } }],
    activeWorkbenchId: 'wb_main',
    settings: { ...saved, mobile: true, defaultVendor: 'shell', shell: '"' + process.execPath + '" "' + standIn + '"' },
  }))
  return electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port) },
  })
}
let app = await launch(userData, 's_linked')
const until = async (test, seconds = 20) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((done) => setTimeout(done, 200))) if (await test()) return true
  return false
}

try {
  const page = await app.firstWindow()
  const heads = page.locator('.sidebar .project-head')
  const names = async () => (await heads.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
  await until(async () => (await heads.count()) === 2)
  assert.equal(await heads.count(), 2, `Not one project for the linked folder and one for the other: ${await names()}`)
  console.log('PASS A folder opened through a link and directly is one project, and another of its name stays apart:', await names())

  await heads.filter({ hasText: 'link/shop' }).hover()
  await page.getByRole('button', { name: 'New session in link/shop', exact: true }).click()
  await page.locator('.new-page .worktree-chip').click()
  const menu = page.getByRole('menu', { name: 'Worktree', exact: true })
  await menu.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('textbox', { name: 'Command to run' }).fill('echo in-a-worktree')
  await page.locator('.new-page .start').click()
  const sessions = page.locator('.sidebar .session')
  assert(await until(async () => (await sessions.count()) === 4, 40), 'The session in a worktree did not start')
  // Long enough for another heading to be there, if it is to come.
  const one = await until(async () => (await heads.count()) === 2, 5)
  assert(one, `The worktree of the linked project is a project of its own: ${await names()}`)
  console.log('PASS A worktree of a project opened through a link is listed with it:', await names())

  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  const onPhone = async () => (await phone.locator('.phone-project h3').allInnerTexts()).sort().join(',')
  assert(await until(async () => (await onPhone()) === 'link/shop,other/shop'), `The phone does not list the two projects: ${await onPhone()}`)
  const its = phone.locator('.phone-project', { hasText: 'link/shop' }).locator('li')
  assert(await until(async () => (await its.count()) === 3), `The project on the phone does not have its three sessions: ${await its.allInnerTexts()}`)
  console.log('PASS The phone lists it once too, with all its sessions:', await onPhone())

  await heads.filter({ hasText: 'link/shop' }).hover()
  await page.getByRole('button', { name: 'New session in link/shop', exact: true }).click()
  const chosen = page.getByRole('radiogroup', { name: 'Folder', exact: true }).getByRole('radio', { checked: true })
  assert.equal(await chosen.getAttribute('title'), linked, 'A new session there is not offered in the folder the person opened')
  console.log('PASS A new session of it starts in the folder the person opened')

  // What an earlier version saved by path. The project's own sessions are not started in this one.
  await app.close()
  const data = tempFolder()
  app = await launch(data, 's_other')
  const again = await app.firstWindow()
  const rows = again.locator('.sidebar .project-head')
  assert(await until(async () => (await rows.count()) === 2), 'The second window does not list two projects')
  assert.match(await rows.filter({ hasText: 'link/shop' }).innerText(), /SH/, 'The badge saved under the real place is not shown')
  const bell = rows.filter({ hasText: 'link/shop' }).getByRole('img', { name: 'Notifications muted' })
  assert(await until(async () => (await bell.count()) === 1), 'The project is not muted by its real place')
  assert.equal(await rows.getByRole('img', { name: 'Notifications muted' }).count(), 1, 'The other project is muted too')
  const key = (folder) => (process.platform === 'linux' ? folder : folder.replace(/\\/g, '/').toLowerCase())
  const show = async (shelf) => {
    await again.evaluate((value) => localStorage.setItem('oyakata.projectShelf', JSON.stringify(value)), shelf)
    await again.reload()
    await rows.first().waitFor()
  }
  const kept = () => again.evaluate(() => JSON.parse(localStorage.getItem('oyakata.projectShelf')))

  // The other project is the one worked in, so it comes first unless the pin holds.
  const pinned = { pinned: [key(real)], archived: {} }
  await show(pinned)
  assert(await until(async () => /link\/shop/.test(await rows.first().innerText())), `The pin saved under the real place does not hold: ${await rows.allInnerTexts()}`)
  assert.deepEqual(await kept(), pinned)
  console.log('PASS A badge, the mute and a pin saved under the real place show on the project')

  const archived = { pinned: [], archived: { [key(linked)]: ['s_linked'], [key(real)]: ['s_direct'] } }
  await show(archived)
  const listed = () => again.locator('.sidebar .session', { hasText: /Through the link|Opened directly/ }).count()
  // Long enough for it to come back, if it is to.
  await new Promise((done) => setTimeout(done, 3000))
  assert.equal(await listed(), 0, 'A project archived under both paths is in the list again')
  assert.deepEqual(await kept(), archived)
  console.log('PASS A project archived under both paths stays archived, and what is saved stays as it was')

  await show({ pinned: [], archived: {} })
  const row = again.locator('.sidebar .session', { hasText: 'Through the link' })
  await row.click()
  assert(await until(async () => /Ready/.test(await again.locator('.pane .xterm-rows').first().innerText().catch(() => ''))), 'The session of the linked project did not start')
  await show(archived)
  assert(await until(async () => Object.keys((await kept()).archived).length === 0), `A project with a session that runs is still archived: ${JSON.stringify(await kept())}`)
  assert.equal(await listed(), 2, 'A project with a session that runs is not in the list')
  console.log('PASS A session that runs takes the project off the archive under both paths')

  await app.close()
  const { settings } = JSON.parse(readFileSync(join(data, 'state.json'), 'utf8'))
  assert.deepEqual({ trustedFolders: settings.trustedFolders, repositoryPreferences: settings.repositoryPreferences }, saved)
  console.log('PASS Trust and the settings of the project stay under the path they were saved by')
} finally {
  await app.close().catch(() => {})
}
