// A checkout with a submodule: what changed inside it is told apart in Changes and can be read there, and the rest is committed.
// A push that names a commit of it that is only here says so first.
import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const shots = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const git = (cwd, ...args) => {
  const done = spawnSync('git', ['-c', 'protocol.file.allow=always', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`)
  return done.stdout.trim()
}
const repository = (name) => {
  const folder = join(userData, name)
  mkdirSync(folder)
  git(folder, 'init', '-qb', 'main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(folder, 'config', key, value)
  writeFileSync(join(folder, 'button.txt'), 'one\n')
  git(folder, 'add', '.')
  git(folder, 'commit', '-qm', 'First')
  return folder
}
const library = repository('library')
const shop = repository('shop')
git(shop, 'submodule', '--quiet', 'add', library, 'libs/ui')
git(shop, 'commit', '-qm', 'Add the library')
const origin = join(userData, 'shop.git')
git(userData, 'init', '-q', '--bare', '-b', 'main', origin)
git(shop, 'remote', 'add', 'origin', origin)
git(shop, 'push', '-q', 'origin', 'main')
writeFileSync(join(shop, 'libs', 'ui', 'button.txt'), 'wide\n')
mkdirSync(join(shop, 'libs', 'ui', 'icons'))
writeFileSync(join(shop, 'libs', 'ui', 'icons', 'plus.txt'), 'a plus sign\n')
writeFileSync(join(shop, 'page.txt'), 'uses the button\n')

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_shop', vendor: 'shell', cwd: shop, title: 'Shop', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shop', tabs: ['s_shop'] } }],
  activeWorkbenchId: 'wb_main',
}))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData } })
let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ` ${detail}`))
}
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor()
  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.getByRole('complementary', { name: 'Files, changes and history' })
  const row = (name) => side.locator('.changes-file', { hasText: name })
  await row('page.txt').waitFor()
  await side.getByRole('combobox', { name: 'Show uncommitted changes' }).selectOption('unstaged')
  await side.getByRole('button', { name: 'Stage page.txt', exact: true }).waitFor()
  check('a submodule with changes inside it says so, and has nothing to stage or discard', (await row('ui').innerText()).includes('Changes inside a submodule') &&
    await row('ui').locator('.changes-index-action').count() === 0, await row('ui').innerText())
  await page.screenshot({ path: join(shots, 'changes-submodules-list.png') })
  await row('ui').locator('.changes-file-row').first().click()
  const inside = side.getByRole('list', { name: 'Files changed in libs/ui' })
  const file = (name) => inside.locator('.changes-file', { hasText: name })
  await file('button.txt').waitFor()
  check('its row opens to the files changed inside it, a new one with them', await inside.locator('.changes-file').count() === 2 &&
    (await file('plus.txt').innerText()).includes('New') && await inside.locator('.changes-index-action').count() === 0, await inside.innerText())
  await file('button.txt').getByRole('button').first().click()
  await file('button.txt').locator('.diff-line.add', { hasText: 'wide' }).waitFor()
  await file('plus.txt').getByRole('button').first().click()
  await file('plus.txt').locator('.diff-line.add', { hasText: 'a plus sign' }).waitFor()
  check('and each of those to its lines', await file('button.txt').locator('.diff-line.del', { hasText: 'one' }).count() === 1)
  await page.screenshot({ path: join(shots, 'changes-submodules-inside.png') })
  await row('ui').locator('.changes-file-row').first().click()
  await inside.waitFor({ state: 'detached' })

  const next = side.locator('[data-publish-next]')
  await next.getByText('Commit', { exact: true }).waitFor()
  await side.getByRole('button', { name: 'Commit…', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Stage all and commit' })
  await dialog.getByText('Changes not committed inside libs/ui stay out of this commit.').waitFor()
  check('and the commit lists only the rest', (await dialog.locator('.changes-publish-files').innerText()).trim().startsWith('page.txt') &&
    await dialog.locator('.changes-publish-files li').count() === 1)
  await dialog.getByRole('textbox', { name: 'Commit message' }).fill('Use the wide button')
  await page.screenshot({ path: join(shots, 'changes-submodules-commit.png') })
  await dialog.getByRole('button', { name: 'Stage all and commit', exact: true }).click()
  await side.getByText('Commit created.').waitFor()
  check('which is made, and leaves the submodule as it was', git(shop, 'show', '--format=', '--name-only') === 'page.txt' && git(shop, 'status', '--porcelain') === 'M libs/ui')
  await side.getByRole('region', { name: 'Unstaged changes' }).locator('.changes-file', { hasText: 'page.txt' }).waitFor({ state: 'detached' })
  await side.getByRole('button', { name: 'Commit…', exact: true }).click()
  await page.getByText('The only changes are inside submodules.').waitFor()
  await page.screenshot({ path: join(shots, 'changes-submodules-none.png') })
  check('with nothing else changed, the commit says where those changes are committed', true)
  await page.keyboard.press('Escape')

  // The library's own commit is made, and the shop is moved to it. Only the shop is pushed.
  git(join(shop, 'libs', 'ui'), 'add', '.')
  git(join(shop, 'libs', 'ui'), 'commit', '-qm', 'A wide button')
  writeFileSync(join(shop, 'libs', 'ui', 'draft.txt'), 'not committed yet\n')
  await row('ui').locator('.changes-file-row').first().click()
  await file('draft.txt').waitFor()
  await file('button.txt').waitFor()
  check('moved to another commit with more not committed in it, its row opens to both', await inside.locator('.changes-file').count() === 3, await inside.innerText())
  await page.screenshot({ path: join(shots, 'changes-submodules-both.png') })
  await row('ui').locator('.changes-file-row').first().click()
  await inside.waitFor({ state: 'detached' })
  rmSync(join(shop, 'libs', 'ui', 'draft.txt'))
  git(shop, 'commit', '-qam', 'Use the newer library')
  writeFileSync(join(shop, 'libs', 'ui', 'only-new.txt'), 'only this is new\n')
  await side.getByRole('region', { name: 'Unstaged changes' }).locator('.changes-file', { hasText: 'Changes inside a submodule' }).waitFor()
  await side.getByRole('region', { name: 'Unstaged changes' }).locator('.changes-file-row').first().click()
  await inside.getByText('only-new.txt').waitFor()
  check('with nothing but a new file in it, it has a row too, which opens to that file', await inside.locator('.changes-file').count() === 1)
  await page.screenshot({ path: join(shots, 'changes-submodules-new.png') })
  await side.getByRole('button', { name: 'Commit…', exact: true }).click()
  await page.getByText('The only changes are inside submodules.').waitFor()
  check('and the commit says that it is committed there', true)
  await page.screenshot({ path: join(shots, 'changes-submodules-new-commit.png') })
  await page.keyboard.press('Escape')
  rmSync(join(shop, 'libs', 'ui', 'only-new.txt'))
  await inside.waitFor({ state: 'detached' })
  const committed = side.getByRole('region', { name: 'Committed' }).locator('.changes-file', { hasText: 'ui' }).first()
  await committed.locator('.changes-file-row').first().click()
  await inside.getByText('button.txt').waitFor()
  check('moved to another commit, its row opens to the files between the two', await inside.locator('.changes-file').count() === 2)
  await page.screenshot({ path: join(shots, 'changes-submodules-committed.png') })
  const push = page.getByRole('dialog', { name: 'Push branch to origin' })
  await side.getByRole('button', { name: 'Push…', exact: true }).click()
  await push.getByText('No remote is known to have the current commit of libs/ui.').waitFor()
  await page.screenshot({ path: join(shots, 'changes-submodules-push.png') })
  await push.getByRole('button', { name: 'Push anyway', exact: true }).click()
  await side.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  check('a push that names a commit of the submodule only here says so, and can still be made', git(origin, 'rev-parse', 'main') === git(shop, 'rev-parse', 'HEAD'))
  // Once the library has it, a push is as any other.
  git(join(shop, 'libs', 'ui'), 'push', '-q', 'origin', 'HEAD:refs/heads/wide')
  git(shop, 'commit', '-q', '--allow-empty', '-m', 'One more')
  await side.getByRole('button', { name: 'Push…', exact: true }).click()
  await push.getByRole('button', { name: 'Push to origin', exact: true }).waitFor()
  check('and says nothing once it is on its remote', !(await push.innerText()).includes('libs/ui'))
} finally {
  await app.close()
}
console.log(failures ? failures + ' failed' : 'all passed')
process.exit(failures ? 1 : 0)
