// End-to-end check of a session in a folder that holds repositories and is in none itself: the Changes
// tab shows those of each repository, one can be shown alone to commit there, and Files stays the whole
// folder. Real git in a temporary folder and a plain terminal. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e repositories-inside

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const shop = join(userData, 'shop')
const web = join(shop, 'web')
const api = join(shop, 'services', 'api')
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
for (const root of [web, api]) {
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'server.js'), 'listen(1)\n')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'First')
}
writeFileSync(join(shop, 'notes.txt'), 'plan\n')
const plain = join(userData, 'plain')
mkdirSync(plain)
writeFileSync(join(api, 'server.js'), 'listen(2)\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: shop, title: 'Shell', createdAt: 1 }, { id: 's_plain', vendor: 'shell', cwd: plain, title: 'Plain shell', createdAt: 0 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  const choice = side.getByRole('combobox', { name: 'Folder' })
  const names = () => choice.locator('option').allInnerTexts()
  check('the folder and the repositories in it can be chosen', await until(async () => (await names()).join() === 'shop,services/api,web' && (await choice.inputValue()) === shop), JSON.stringify(await names().catch(() => null)))
  check('its files are those of the whole folder', await until(async () => (await side.getByText('notes.txt').count()) === 1))

  await side.getByRole('tab', { name: 'Changes' }).click()
  const places = side.locator('.changes-place')
  check('the changes are those of each repository, under its name', await until(async () => (await places.locator('h2').allInnerTexts()).join() === 'services/api,web' &&
    (await places.nth(0).locator('.changes-name', { hasText: 'server.js' }).count()) === 1 && /No changes/.test(await places.nth(1).innerText())), await side.innerText())
  check('the folder itself, which has none, is not offered there', (await names()).join() === 'All folders,services/api,web', JSON.stringify(await names()))
  await captureWindow(app, join(shotsDir, 'repositories-inside.png'))

  // While the one repository is being read, its changes must not be said to be none.
  await page.evaluate(() => {
    window.saidNone = false
    new MutationObserver(() => {
      if ([...document.querySelectorAll('.changes-none')].some((p) => p.textContent === 'No changes' && !p.closest('.changes-place'))) window.saidNone = true
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await places.nth(0).getByRole('button', { name: 'services/api', exact: true }).click()
  check('one alone, to commit there', await until(async () => (await choice.inputValue()) === api && (await side.getByRole('button', { name: 'Commit', exact: true }).count()) === 1), await side.innerText())
  check('it was never said to have no changes while being read', !(await page.evaluate(() => window.saidNone)))
  await side.locator('.changes-name', { hasText: 'server.js' }).click()
  await side.getByRole('button', { name: 'Open file', exact: true }).click()
  check('a file opened from it leaves its changes shown', await until(async () => (await page.locator('.pane .file-editor').count()) > 0 && (await side.locator('.right-side-folder').innerText()).trim() === 'api' && (await side.locator('.changes-name', { hasText: 'server.js' }).count()) === 1), await side.innerText())
  await side.getByRole('tab', { name: 'Files' }).click()
  check('and its files those of the whole folder', await until(async () => (await side.getByText('notes.txt').count()) === 1), await side.innerText())

  // A new worktree cannot be made for such a folder: the page says why, and leads to a repository.
  await page.locator('.sidebar .project-head', { hasText: 'shop' }).hover()
  await page.getByRole('button', { name: 'New session in shop', exact: true }).click()
  const chip = page.locator('.new-page .worktree-chip')
  await until(() => chip.isEnabled())
  await chip.click()
  check('the worktree menu says why there is none', await until(async () => /shop is in no git repository/.test(await page.locator('.worktree-elsewhere').innerText())))
  await captureWindow(app, join(shotsDir, 'repositories-inside-worktree.png'))
  await page.getByRole('menuitem', { name: /^web/ }).or(page.getByRole('menuitemradio', { name: /^web/ })).click()
  await until(async () => (await chip.isEnabled()) && !(await page.locator('.worktree-elsewhere').count()))
  await chip.click()
  check('in the repository chosen there is one', await until(async () => (await page.getByRole('menuitemradio', { name: /^New worktree/ }).count()) === 1))
  await page.keyboard.press('Escape')

  await page.locator('.sidebar').getByText('Plain shell', { exact: true }).click()
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('a folder in no repository says so, and not that nothing changed there', await until(async () => /not in a Git repository, so it has no changes to show/.test(await side.innerText())) &&
    !/No changes|no base branch/.test(await side.innerText()), await side.innerText())
  await captureWindow(app, join(shotsDir, 'repositories-inside-none.png'))
} finally {
  check('the app closes by itself', await closeApp(app, 'run'))
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
