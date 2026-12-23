// A project opened through a link (a junction on Windows, a symbolic link elsewhere) is one project in the
// sidebar: with the worktree git names by the folder's real place, and with a session opened there directly.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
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
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_linked', vendor: 'shell', cwd: linked, title: 'Through the link', createdAt: 1 },
    { id: 's_other', vendor: 'shell', cwd: other, title: 'Another folder', createdAt: 2 },
    { id: 's_direct', vendor: 'shell', cwd: real, title: 'Opened directly', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_linked' } }],
  activeWorkbenchId: 'wb_main',
  settings: { defaultVendor: 'shell', shell: '"' + process.execPath + '" "' + standIn + '"' },
}))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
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

  await heads.filter({ hasText: 'link/shop' }).hover()
  await page.getByRole('button', { name: 'New session in link/shop', exact: true }).click()
  const chosen = page.getByRole('radiogroup', { name: 'Folder', exact: true }).getByRole('radio', { checked: true })
  assert.equal(await chosen.getAttribute('title'), linked, 'A new session there is not offered in the folder the person opened')
  console.log('PASS A new session of it starts in the folder the person opened')
} finally {
  await app.close()
}
