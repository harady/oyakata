// End-to-end check of Git in a folder not trusted yet: Commit, a branch switch and Pull each ask once,
// over what was pressed, and go on by themselves when the folder is trusted. A phone is told where on the
// computer to answer, and its push goes once that is done. Drives a build of the app with Playwright,
// hidden like layout.e2e.mjs; origin is a folder made for the test.
//
//   pnpm build && node e2e/changes-trust.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = realpathSync.native(tempFolder())
const port = 20000 + Math.floor(Math.random() * 20000)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/** A checkout on `next`, one commit ahead of `main` on its origin. */
const repository = (name) => {
  const root = join(userData, name)
  const origin = join(userData, name + '-origin')
  git(userData, 'init', '-q', '-b', 'main', root)
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'commit.gpgsign', 'false')
  writeFileSync(join(root, 'list.txt'), 'one\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'First')
  git(userData, 'init', '-q', '--bare', '-b', 'main', origin)
  git(root, 'remote', 'add', 'origin', origin)
  git(root, 'push', '-q', 'origin', 'main')
  git(root, 'switch', '-qc', 'next')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'Second')
  return { root, origin, last: () => git(root, 'log', '-1', '--format=%s'), branch: () => git(root, 'symbolic-ref', '--short', 'HEAD') }
}
const shop = repository('shop')
const site = repository('site')
const pulled = repository('pulled')
const redone = repository('redone')
// Pushed, then its last commit written again here: origin takes it by force only.
git(redone.root, 'push', '-q', 'origin', 'next')
git(redone.root, 'commit', '-q', '--amend', '--allow-empty', '-m', 'Second, again')
writeFileSync(join(shop.root, 'list.txt'), 'two\n')
// A commit on origin that this checkout does not have, already seen.
git(pulled.root, 'push', '-q', 'origin', 'next')
git(pulled.root, 'reset', '-q', '--hard', 'HEAD~1')
const at = Date.now() - 3_600_000
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [['s_shop', shop, 'Shop work'], ['s_site', site, 'Site work'], ['s_pulled', pulled, 'Pulled work'], ['s_redone', redone, 'Redone work']].map(([id, { root }, title]) => ({ id, vendor: 'shell', cwd: root, title, createdAt: 1, lastActiveAt: at })),
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shop', tabs: ['s_shop', 's_site', 's_pulled', 's_redone'] } }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
// This check waits for the question itself: the blanket answer other checks give is taken away.
const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE || 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: join(userData, 'claude'), CODEX_HOME: join(userData, 'codex') }
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
const shot = async (name, ofPhone = false) => {
  const png = await app.evaluate(async ({ BrowserWindow }, small) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500 === small)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  }, ofPhone)
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  await phone.locator('.phone-session', { hasText: 'Shop work' }).click()
  const list = phone.getByRole('dialog', { name: 'Changes' })
  const sheet = phone.getByRole('dialog', { name: 'Push', exact: true })
  await until(async () => {
    if (await list.count()) return true
    await phone.locator('.phone-changes').click({ timeout: 2000 })
    return (await list.count()) > 0
  }, 30_000)
  const WHERE = 'On your computer, open Changes for this folder, press Commit or Push, and answer the question there.'
  await list.getByRole('button', { name: 'Push…' }).click()
  await sheet.getByRole('button', { name: 'Push 1 commit' }).click()
  check('a push from the phone says where to answer', await until(async () => (await sheet.innerText()).includes(WHERE)), await sheet.innerText())
  check('and sends nothing', !git(shop.root, 'ls-remote', 'origin', 'refs/heads/next'))
  await shot('changes-trust-phone-push.png', true)
  await sheet.getByRole('button', { name: 'Back to changes' }).click()
  await list.getByRole('button', { name: 'Commit all changes' }).click()
  await list.getByRole('textbox', { name: 'Commit message' }).fill('From the phone')
  await list.getByRole('button', { name: 'Commit', exact: true }).click()
  check('so does a commit', await until(async () => (await list.innerText()).includes(WHERE)), await list.innerText())
  check('and commits nothing', shop.last() === 'Second')
  await shot('changes-trust-phone-commit.png', true)

  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.getByRole('complementary', { name: 'Files, changes and history' })
  const question = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  const answer = (name) => question.getByRole('button', { name }).click()
  const kept = () => JSON.parse(readFileSync(stateFile, 'utf8')).settings.trustedFolders ?? []
  await side.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
  const commit = page.getByRole('dialog', { name: 'Stage all and commit' })
  await commit.getByRole('textbox', { name: 'Commit message' }).fill('Add the second')
  const press = commit.getByRole('button', { name: 'Stage all and commit' })
  await press.click()
  check('Commit asks about the folder first', await until(() => question.isVisible()), await commit.innerText())
  check('and names it', (await question.innerText()).includes(shop.root), await question.innerText())
  check('while it asks, nothing is said to be under way', !/Stop commit|Committing for|Working/.test(await commit.innerText()), await commit.innerText())
  await shot('changes-trust-commit.png')
  await page.keyboard.press('Escape')
  check('Escape closes the question alone, and the dialog is as it was', await until(async () => !(await question.count()) && (await press.isEnabled())) && !(await commit.getByRole('alert').count()), await commit.innerText())
  check('what was typed stays, and nothing is committed', (await commit.getByRole('textbox', { name: 'Commit message' }).inputValue()) === 'Add the second' && shop.last() === 'Second' && !kept().length)
  await press.click()
  await answer('Trust this folder')
  check('trusted, the commit is made with no other press', await until(async () => shop.last() === 'Add the second' && !(await commit.count())), shop.last())
  check('the folder is kept as trusted', await until(() => kept().includes(shop.root)), kept().join())

  await list.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await list.innerText()).includes('Commits not pushed: 2'))
  await list.getByRole('button', { name: 'Push…' }).click()
  await sheet.getByRole('button', { name: 'Push 2 commits' }).click()
  check('answered on the computer, the phone can push', await until(() => git(shop.root, 'ls-remote', 'origin', 'refs/heads/next').startsWith(git(shop.root, 'rev-parse', 'HEAD'))), await sheet.innerText())

  await page.locator('.pane .tab-title', { hasText: /^Site work$/ }).click()
  const branch = side.locator('.changes-branch-name', { hasText: 'next' })
  await branch.click()
  await page.getByRole('menuitemradio', { name: 'main', exact: true }).click()
  check('a branch switch asks too', await until(() => question.isVisible()))
  await shot('changes-trust-switch.png')
  await answer('Cancel')
  check('Cancel leaves the branch as it is', await until(async () => !(await question.count()) && (await branch.isEnabled())) && site.branch() === 'next' && !(await side.getByRole('alert').count()), await side.innerText())
  await branch.click()
  await page.getByRole('menuitemradio', { name: 'main', exact: true }).click()
  await answer('Trust this folder')
  check('trusted, it switches with no other press', await until(() => site.branch() === 'main'), site.branch())

  await page.locator('.pane .tab-title', { hasText: /^Pulled work$/ }).click()
  await side.getByRole('button', { name: 'Pull', exact: true }).click()
  check('Pull asks too', await until(() => question.isVisible()), await side.innerText())
  await answer('Trust this folder')
  check('trusted, it brings the commit in', await until(() => pulled.last() === 'Second'), pulled.last())

  // Whether history was rewritten is asked of origin only in a trusted folder: asked again once it is.
  await page.locator('.pane .tab-title', { hasText: /^Redone work$/ }).click()
  await side.locator('.changes-branch-name', { hasText: 'next' }).waitFor()
  await side.locator('[data-publish-action="push"], [data-publish-next="push"]').first().click()
  const push = page.getByRole('dialog', { name: 'Push branch to origin' })
  await push.getByRole('button', { name: 'Push to origin' }).click()
  check('a push of rewritten history asks about the folder too', await until(() => question.isVisible()), await push.innerText())
  await answer('Trust this folder')
  check('trusted and refused, the same dialog offers the force push', await until(() => push.getByRole('button', { name: 'Force push with lease…' }).isEnabled()), await push.innerText().catch(() => 'no dialog'))
} finally {
  if (!(await closeApp(app))) failed++
}
console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
