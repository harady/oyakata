// The Changes panel opens, in another worktree of the same repository, the file last opened by hand:
// comparing what several agents did with one request takes a press on each pane. Not in another
// repository, not once the file was closed by hand, and it never closes a file open there.
// Hidden like layout.e2e.mjs, with shell sessions in temporary repositories.
//
//   pnpm build && node e2e/changes-follow-worktrees.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder()

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
const repository = (name) => {
  const cwd = join(data, name)
  mkdirSync(join(cwd, 'src'), { recursive: true })
  git(cwd, 'init', '-q', '-b', 'main')
  writeFileSync(join(cwd, 'src', 'orders.js'), 'export const shown = 20\n')
  writeFileSync(join(cwd, 'README.md'), 'Orders\n')
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-qm', 'First')
  return cwd
}
const shop = repository('shop')
const ash = join(data, 'ash')
const birch = join(data, 'birch')
git(shop, 'worktree', 'add', '-q', '-b', 'ash', ash)
git(shop, 'worktree', 'add', '-q', '-b', 'birch', birch)
const other = repository('other')
// Each changed the same two files, as agents given one request would.
for (const [cwd, value] of [[ash, 40], [birch, 50], [other, 60]]) {
  writeFileSync(join(cwd, 'src', 'orders.js'), `export const shown = ${value}\n`)
  writeFileSync(join(cwd, 'README.md'), `Orders, ${value} at a time\n`)
}
const sessions = [['Ash work', ash], ['Birch work', birch], ['Other repository', other]]
  .map(([title, cwd], i) => ({ id: `s_${i}`, vendor: 'shell', cwd, title, createdAt: i + 1 }))
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, sessions,
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_0', tabs: sessions.map((s) => s.id) } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' } })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.waitForSelector('.sidebar')
  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.getByRole('complementary', { name: 'Files, changes and history' })
  const fileRow = (name) => side.locator('.changes-file-row', { hasText: name }).first()
  const open = async (name) => (await fileRow(name).getAttribute('aria-expanded')) === 'true'
  // Shows the session's folder, with its rows read, and gives the panel time to open what it would.
  const show = async (title, cwd) => {
    await page.locator('.sidebar .session', { hasText: title }).click()
    await side.getByText(cwd.split(/[\\/]/).pop(), { exact: true }).first().waitFor()
    await fileRow('orders.js').waitFor()
    await fileRow('README.md').waitFor()
    await page.waitForTimeout(1500)
  }

  await show('Ash work', ash)
  check('at first, nothing is open', !(await open('orders.js')) && !(await open('README.md')))
  await fileRow('orders.js').click()
  check('a file is opened by hand', await open('orders.js'))

  await show('Other repository', other)
  check('in another repository it does not open', !(await open('orders.js')) && !(await open('README.md')))

  await show('Birch work', birch)
  check('in another worktree of the same repository it opens, and nothing else does', await open('orders.js') && !(await open('README.md')))
  await page.screenshot({ path: join(shots, 'changes-follow-worktrees.png'), timeout: 10_000 }).catch(() => {})
  await fileRow('README.md').click()
  check('a file opened there by hand stays open beside it', await open('README.md') && await open('orders.js'))

  await fileRow('README.md').click()
  await fileRow('orders.js').click()
  await show('Ash work', ash)
  check('a file closed by hand does not open in the next worktree', !(await open('orders.js')) && !(await open('README.md')))

  await fileRow('README.md').click()
  await side.getByRole('button', { name: 'Collapse all diffs' }).click()
  await show('Birch work', birch)
  check('nor once all were collapsed', !(await open('orders.js')) && !(await open('README.md')))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)
