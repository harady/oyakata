// End-to-end check of resolving a merge conflict in the editor: opened from Changes at the first
// clash, one side or both chosen at each, undone, marked as resolved and the merge carried on;
// then the same in a rebase, where the sides are the other way round. Last, the clashes that no
// merge or rebase left (a cherry-pick, a revert, a stash put back, a squash): no staged side either.
//
//   pnpm build && node e2e/resolve-conflicts.e2e.mjs
//
// Runs hidden like the other checks, with a shell, on a repository that really clashes.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { pressInRow } from './changeRow.mjs'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'shop')
mkdirSync(work)
const tree = join(userData, 'tree')
const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_EDITOR: 'true' } })
const clashes = (...args) => {
  try { git(...args) } catch { return }
  throw new Error(`${args.join(' ')} did not clash`)
}
const price = join(work, 'price.ts')
// Git takes clashes close to each other as one.
const between = ['// one', '// two', '// three', '// four', '// five'].join('\r\n')
const text = (a, b, c) => ['// prices', a, between, b, between, c, '// end', ''].join('\r\n')
const saved = () => readFileSync(price, 'utf8')
git('init', '-q', '-b', 'main')
for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']]) git('config', key, value)
writeFileSync(price, text('a = 0', 'b = 0', 'c = 0'))
// A guide about the markers, which never clashes.
writeFileSync(join(work, 'guide.md'), '# Guide\n\n<<<<<<< HEAD\nyours\n=======\ntheirs\n>>>>>>> topic\n')
git('add', '.')
git('commit', '-q', '-m', 'Start')
git('switch', '-q', '-c', 'add-shipping')
writeFileSync(price, text('a = "shipping"', 'b = "shipping"', 'c = "shipping"'))
git('commit', '-q', '-a', '-m', 'Add shipping')
git('switch', '-q', 'main')
writeFileSync(price, text('a = "main"', 'b = "main"', 'c = "main"'))
git('commit', '-q', '-a', '-m', 'New prices')
clashes('merge', 'add-shipping')
// The same clash in a worktree, whose index is not in its folder.
git('worktree', 'add', '-q', '--detach', tree, 'main')
clashes('-C', tree, 'merge', 'add-shipping')

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Shop', createdAt: 1 }, { id: 's_tree', vendor: 'shell', cwd: tree, title: 'Tree', createdAt: 2 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } },
    { id: 'wb_tree', name: 'Tree', layout: { kind: 'pane', id: 'p_tree', sessionId: 's_tree' } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await (async () => fn())().catch(() => false)) return true
    await page.waitForTimeout(100)
  }
  return false
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  await page.getByRole('tab', { name: 'Changes', exact: true }).click()
  const row = side.locator('.changes-file').filter({ has: page.locator('.changes-name', { hasText: /^price\.ts$/ }) })
  const compare = row.getByRole('button', { name: 'Compare and resolve price.ts' })
  await compare.waitFor()
  check('Changes says how many places clash', (await row.innerText()).includes('3 conflicts'), await row.innerText())
  check('no commit is offered first while the merge is under way', await side.locator('[data-publish-action="commit"]').isVisible() && await side.locator('[data-publish-next]').count() === 0)
  await side.locator('[data-publish-action="commit"]').click()
  const commit = page.locator('.changes-publish-dialog')
  check('and the one asked for says what to finish first', await until(page, async () => (await commit.innerText()).includes('Finish the current Git operation')), await commit.innerText())
  await commit.getByRole('button', { name: 'Cancel' }).click()
  await compare.click()

  const editor = page.locator('.pane .file-editor:visible')
  const lines = editor.locator('.view-lines')
  const bar = editor.locator('.file-editor-bar.conflicts')
  const shown = async () => (await lines.innerText()).replace(/\u00a0/g, ' ')
  const choices = editor.locator('.conflict-choices')
  // The text on screen follows an edit by a frame.
  const reads = (words) => until(page, async () => (await shown()).includes(words))
  const says = (words) => until(page, async () => (await bar.innerText()).includes(words))
  check('the editor opens with what is left to resolve', await says('Conflicts left: 3'), await bar.innerText().catch(() => ''))
  await until(page, async () => await choices.count() === 3)
  check('each clash offers the three choices', (await choices.first().getByRole('button').allInnerTexts()).join('|') === 'Use current|Use incoming|Use both', await choices.first().innerText())
  check('the sides are named by their branches', await reads('Current (main)') && await reads('Incoming (add-shipping)'), await shown())
  check('both sides are colored', await editor.locator('.conflict-current').count() > 0 && await editor.locator('.conflict-incoming').count() > 0)
  await captureWindow(app, join(shotsDir, 'resolve-conflicts.png'))
  const box = await choices.first().boundingBox()
  const first = await lines.locator('.view-line', { hasText: '<<<<<<<' }).first().boundingBox()
  check('the choices stand above the clash and cover no text', box.y + box.height <= first.y + 1, JSON.stringify([box, first]))

  const before = saved()
  const pick = (name, nth = 0) => choices.nth(nth).getByRole('button', { name, exact: true }).click()
  await pick('Use current')
  check('the current side is kept', await says('Conflicts left: 2') && await reads('// prices\na = "main"\n// one'), await shown())
  check('the edit is saved like any other, with its line ends', await until(page, () => saved().startsWith('// prices\r\na = "main"\r\n' + between + '\r\n<<<<<<<')), JSON.stringify(saved()))
  check('and Changes counts it', await until(page, async () => (await row.innerText()).includes('2 conflicts')), await row.innerText())
  await page.keyboard.press(command('Control+z'))
  check('it is undone in one step', await says('Conflicts left: 3') && await until(page, () => saved() === before), JSON.stringify(saved()))
  await pick('Use current')
  await says('Conflicts left: 2')
  await pick('Use incoming')
  check('the incoming side is kept', await says('Conflicts left: 1') && await reads('// five\nb = "shipping"\n// one'), await shown())

  // Markers that are not whole: nothing is guessed at.
  await lines.locator('.view-line', { hasText: '=======' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press(command('Control+Backspace'))
  // The colors go as the editor is drawn next, a frame after the bar says so.
  const left = async () => [await choices.count(), await editor.locator('.conflict-current').count(), await bar.getByRole('button').count()].join()
  const seen = []
  check('no choice is offered where a marker is missing', await says('Some conflict markers are incomplete') && await until(page, async () => { const n = await left(); seen.push(n); return n === '0,0,0' }), `${await bar.innerText()} ${seen.join(' ')}`)
  await page.keyboard.press(command('Control+z'))
  check('it is offered again once the marker is back', await says('Conflicts left: 1') && await until(page, async () => await choices.count() === 1))

  await pick('Use both')
  const whole = text('a = "main"', 'b = "shipping"', 'c = "main"\r\nc = "shipping"')
  check('both are kept, the current one first', await says('All conflicts are resolved.') && await until(page, () => saved() === whole), JSON.stringify(saved()))
  check('nothing is staged before it is asked for', git('ls-files', '--unmerged') !== '')

  // Something else writes the file while the person has typed: neither is lost, and nothing is staged.
  await page.getByRole('button', { name: 'File editor options' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  await lines.click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('// typed')
  appendFileSync(price, '// by an agent\r\n')
  const resolved = bar.getByRole('button', { name: 'Mark as resolved' })
  const heldBar = editor.locator('.file-editor-bar', { hasText: 'This file was changed on disk.' })
  await until(page, async () => await heldBar.count() === 1)
  await resolved.click()
  await page.waitForTimeout(500)
  check('unsaved edits and another’s write are both kept, and it is not marked as resolved', await heldBar.count() === 1 && await reads('// typed') &&
    saved() === whole + '// by an agent\r\n' && git('ls-files', '--unmerged') !== '', JSON.stringify(saved()))
  await heldBar.getByRole('button', { name: 'Use the file on disk' }).click()
  await until(page, async () => await heldBar.count() === 0)
  await page.getByRole('button', { name: 'File editor options' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()

  await resolved.click()
  check('Mark as resolved stages what is shown', await until(page, () => git('ls-files', '--unmerged') === '') && git('show', ':price.ts') === saved())
  check('and the bar goes', await until(page, async () => await bar.count() === 0))
  const carryOn = side.getByRole('button', { name: 'Continue merge' })
  await carryOn.click()
  check('the merge is carried on from Changes', await until(page, () => git('rev-list', '--merges', '--count', 'HEAD').trim() === '1'))

  // A file that only writes about markers.
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await side.locator('.file-row[data-path="guide.md"]').dblclick()
  await until(page, async () => (await shown()).includes('<<<<<<< HEAD'))
  await page.waitForTimeout(800)
  check('a file that did not clash is left alone', await bar.count() === 0 && await choices.count() === 0 && await editor.locator('.conflict-current').count() === 0)

  // A rebase, begun with the file open: HEAD is the branch it is put on, and what comes in is one's own.
  await side.locator('.file-row[data-path="price.ts"]').dblclick()
  await until(page, async () => (await shown()).includes('a = "main"'))
  git('reset', '-q', '--hard', 'HEAD~1')
  git('switch', '-q', 'add-shipping')
  clashes('rebase', 'main')
  check('a rebase begun while the file is open is taken up', await says('Conflicts left: 3'), await bar.innerText().catch(() => ''))
  await until(page, async () => (await shown()).includes('Incoming ('))
  check('in a rebase the sides carry the names of what they are', await reads('Current (main)') && await reads('Incoming (add-shipping)'), await shown())
  check('and so do the choices', await choices.first().getByRole('button', { name: 'Use current' }).getAttribute('title') === 'main' &&
    (await choices.first().getByRole('button', { name: 'Use incoming' }).getAttribute('title')) === 'add-shipping')
  await captureWindow(app, join(shotsDir, 'resolve-conflicts-rebase.png'))
  // From the last one around to the first.
  const cursorLine = () => editor.locator('.line-numbers.active-line-number').innerText()
  await bar.getByRole('button', { name: 'Previous conflict' }).click()
  // The file starts with one line before the first clash; each clash takes five, with five between.
  const last = await until(page, async () => await cursorLine() === '22')
  await bar.getByRole('button', { name: 'Next conflict' }).click()
  const around = await until(page, async () => await cursorLine() === '2')
  await bar.getByRole('button', { name: 'Next conflict' }).click()
  check('the arrows go from one to the next, and around', last && around && await until(page, async () => await cursorLine() === '12'), await cursorLine())
  for (let left = 3; left > 0; left--) {
    await pick('Use incoming')
    await says(left > 1 ? `Conflicts left: ${left - 1}` : 'All conflicts are resolved.')
  }
  await resolved.click()
  await until(page, () => git('ls-files', '--unmerged') === '')
  await page.getByRole('tab', { name: 'Changes', exact: true }).click()
  await side.getByRole('button', { name: 'Continue rebase' }).click()
  check('one’s own side is what the rebase keeps', await until(page, () => git('log', '-1', '--format=%s', 'add-shipping').trim() === 'Add shipping' && git('merge-base', 'main', 'add-shipping') === git('rev-parse', 'main')) &&
    git('show', 'add-shipping:price.ts') === text('a = "shipping"', 'b = "shipping"', 'c = "shipping"'), git('status'))

  // An agent stages the file of a worktree itself: there is nothing left to mark here.
  await page.locator('.workbench', { hasText: 'Tree' }).first().click()
  await compare.click()
  await until(page, async () => await choices.count() === 3)
  for (let left = 3; left > 0; left--) {
    await pick('Use current')
    await says(left > 1 ? `Conflicts left: ${left - 1}` : 'All conflicts are resolved.')
  }
  await until(page, () => !readFileSync(join(tree, 'price.ts'), 'utf8').includes('<<<<<<<'))
  // Past the telling of that save, so that only the staging is left to be heard of.
  await page.waitForTimeout(3000)
  const waited = await bar.count() === 1
  git('-C', tree, 'add', 'price.ts')
  check('staged by an agent in a worktree, it is not asked for any more', waited && await until(page, async () => await bar.count() === 0))

  await page.locator('.workbench', { hasText: 'Main' }).first().click()
  await page.getByRole('tab', { name: 'Changes', exact: true }).click()
  const group = (name) => side.getByRole('region', { name, exact: true })
  const staged = group('Staged changes').locator('.changes-file')
  const unstaged = group('Unstaged changes').locator('.changes-file').filter({ has: page.locator('.changes-name', { hasText: /^price\.ts$/ }) })
  const priced = (value) => writeFileSync(price, text(`a = "${value}"`, 'b = 0', 'c = 0'))
  const commitPrice = (value) => { priced(value); git('commit', '-q', '-a', '-m', value) }
  const operations = [
    { name: 'cherry-pick', begin: () => { git('switch', '-q', '-c', 'picked'); commitPrice('picked'); git('switch', '-q', '-'); commitPrice('here'); clashes('cherry-pick', 'picked') }, finish: ['cherry-pick', '--continue'] },
    { name: 'revert', begin: () => { commitPrice('middle'); commitPrice('last'); clashes('revert', '--no-edit', 'HEAD~1') }, finish: ['revert', '--continue'] },
    { name: 'stash pop', begin: () => { priced('stashed'); git('stash', 'push', '-q'); commitPrice('since'); clashes('stash', 'pop') } },
    { name: 'merge --squash', begin: () => { git('switch', '-q', '-c', 'squashed'); commitPrice('squashed'); git('switch', '-q', '-'); commitPrice('now'); clashes('merge', '--squash', 'squashed') } },
  ]
  git('switch', '-q', 'main')
  for (const { name, begin, finish } of operations) {
    git('reset', '-q', '--hard')
    await until(page, async () => await side.locator('.changes-file', { hasText: 'price.ts' }).count() === 0)
    begin()
    const offered = await until(page, async () => await unstaged.getByRole('button', { name: 'Compare and resolve price.ts' }).count() === 1, 20000)
    check(`a clash from a ${name} is unstaged, to be compared and resolved`, offered && await until(page, async () => await staged.count() === 0) &&
      await side.getByRole('button', { name: 'Unstage price.ts' }).count() === 0, await side.innerText())
    priced('both')
    await until(page, async () => (await unstaged.getByRole('button', { name: 'Compare and resolve price.ts' }).count()) === 0)
    await pressInRow(unstaged.getByRole('button', { name: 'Stage price.ts', exact: true }))
    check(`resolved and staged, it is staged after a ${name}`, await until(page, async () => await staged.count() === 1 && await unstaged.count() === 0) &&
      git('ls-files', '--unmerged') === '', await side.innerText())
    // The app has no button that finishes a cherry-pick or a revert; the others end with a commit.
    if (finish) git(...finish)
    else {
      await side.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
      await commit.getByRole('textbox', { name: 'Commit message' }).fill(name)
      await commit.getByRole('button', { name: 'Commit', exact: true }).click()
    }
    check(`and the ${name} can be finished`, await until(page, () => git('status', '--porcelain', '--untracked-files=no') === '') &&
      await until(page, async () => await staged.count() === 0), git('status'))
    if (await commit.getByRole('button', { name: 'Cancel' }).count()) await commit.getByRole('button', { name: 'Cancel' }).click()
  }
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
