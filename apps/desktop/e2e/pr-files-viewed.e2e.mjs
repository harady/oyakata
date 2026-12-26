// The files of a pull request are marked as viewed one after another: each folds, the next opens, the
// marks are there when the view is opened again, and only a file that changed since loses its own.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder()
const file = (name, value) => {
  writeFileSync(join(data, name), JSON.stringify(value))
  return join(data, name)
}
const repo = join(data, 'app')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'first')
const tree = join(data, 'loader')
git('worktree', 'add', '-q', '-b', 'feature/loader', tree)

const pulls = file('prs.json', [{ number: 7, title: 'Fix the loader', url: 'https://github.com/example/app/pull/7', state: 'OPEN', isDraft: false, headRefName: 'feature/loader', updatedAt: '2026-12-01T00:00:00Z' }])
const head = (c) => `https://api.github.com/repos/example/app/contents/x?ref=${c.repeat(40)}`
const source = (n, value) => ({ filename: `src/part${n}.ts`, status: 'modified', additions: 1, deletions: 1, sha: 'a'.repeat(40), contents_url: head('a'), patch: `@@ -1,3 +1,3 @@\n const a = 1\n-const b = ${n}\n+const b = ${value}\n export { a, b }` })
const picture = (c) => ({ filename: 'icon.png', status: 'modified', additions: 0, deletions: 0, sha: c.repeat(40), contents_url: head('a') })
const parts = file('parts.json', { commits: [], files: [picture('1'), source(1, 10), source(2, 20), source(3, 30), source(4, 40)] })
file('state.json', { version: 2,
  sessions: [{ id: 's_loader', vendor: 'shell', cwd: tree, title: 'Loader work', createdAt: 1, existingWorktree: { root: repo, path: tree, branch: 'feature/loader' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_loader', tabs: ['s_loader'] } }], activeWorkbenchId: 'wb' })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const env = { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: '',
  OYAKATA_E2E_PULL_REQUEST_VIEW: file('view.json', { 7: { comments: [], reviews: [] } }), OYAKATA_E2E_PULL_REQUEST_PARTS: parts }
const launch = async () => {
  const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  const row = page.locator('.sidebar .session', { hasText: 'Loader work' })
  await row.locator('.s-pr').waitFor({ timeout: 40_000 })
  const dialog = page.locator('.pr-activity')
  const open = async () => {
    await row.click({ button: 'right' })
    await page.getByText('Open pull request #7', { exact: true }).click()
    await dialog.getByRole('tab', { name: 'Files changed' }).click()
    await dialog.locator('.pr-files').waitFor()
  }
  await open()
  return { app, page, dialog, open }
}

let { app, page, dialog, open } = await launch()
const names = (locator) => locator.locator('.pr-file-path').allInnerTexts()
const opened = async () => (await names(dialog.locator('.pr-files li', { has: page.locator('[aria-expanded=true]') }))).join()
const viewed = async () => (await names(dialog.locator('.pr-files li.viewed'))).join()
const mark = (name) => dialog.getByRole('checkbox', { name: `Mark ${name} as viewed` })
const head1 = () => dialog.locator('.pr-view-panel:not([hidden]) > .hint').first().innerText()
try {
  check('nothing is marked at first, and no count shows', (await viewed()) === '' && !(await head1()).includes('viewed'), await head1())
  await mark('icon.png').click()
  check('one marked while folded opens none', (await viewed()) === 'icon.png' && (await opened()) === '', await opened())
  await dialog.locator('.pr-file-row', { hasText: 'part1.ts' }).click()
  await mark('src/part3.ts').click()
  await mark('src/part1.ts').click()
  check('one marked while open folds, and the next one opens', (await opened()) === 'src/part2.ts', await opened())
  await mark('src/part2.ts').click()
  check('one viewed already is passed over', (await opened()) === 'src/part4.ts', await opened())
  check('how far one is shows above them', (await head1()).includes('4 / 5 files viewed'), await head1())
  const [box, line] = await Promise.all([dialog.locator('.pr-files li').nth(2).getByRole('checkbox').boundingBox(), dialog.locator('.pr-files li').nth(2).locator('.pr-file-row').boundingBox()])
  check('the mark is on the line of its file', box.y >= line.y && box.y + box.height <= line.y + line.height + 1 && box.x >= line.x + line.width, JSON.stringify([box, line]))
  await captureWindow(app, join(shots, 'pr-files-viewed.png'))

  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await open()
  check('opened again, they are still marked', (await viewed()) === 'icon.png,src/part1.ts,src/part2.ts,src/part3.ts', await viewed())
  await dialog.getByRole('checkbox', { name: 'Remove the viewed mark from src/part3.ts' }).click()
  check('a mark can be taken back', (await viewed()) === 'icon.png,src/part1.ts,src/part2.ts', await viewed())
  await closeApp(app)

  // The author changed one line of a file and the picture: as many lines as before, and none.
  writeFileSync(parts, JSON.stringify({ commits: [], files: [picture('2'), source(1, 11), source(2, 20), source(3, 30), source(4, 40)] }))
  ;({ app, page, dialog, open } = await launch())
  check('after a restart, only what changed since has lost its mark', (await viewed()) === 'src/part2.ts', await viewed())

  // A comment being written stays when its file is folded by the mark.
  await dialog.locator('.pr-file-row', { hasText: 'part3.ts' }).click()
  await dialog.getByRole('button', { name: 'Comment on line 2' }).click()
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Half a thou')
  await mark('src/part3.ts').click()
  check('its file folds, with the comment out of sight', (await opened()) === 'src/part4.ts' && (await dialog.getByRole('textbox', { name: 'Comment', exact: true }).count()) === 0, await opened())
  await dialog.locator('.pr-file-row', { hasText: 'part3.ts' }).click()
  check('a comment being written is still there when it is opened again', (await dialog.getByRole('textbox', { name: 'Comment', exact: true }).inputValue()) === 'Half a thou')
  await closeApp(app)

  // Many long files, read to the end of each: the next one is in sight, from its name on.
  const long = (n) => ({ ...source(n, 0), additions: 60, deletions: 0, patch: `@@ -1,1 +1,61 @@\n const a = 1\n${Array.from({ length: 60 }, (_, i) => `+line ${n} ${i}`).join('\n')}` })
  writeFileSync(parts, JSON.stringify({ commits: [], files: Array.from({ length: 40 }, (_, i) => long(i + 101)) }))
  ;({ app, page, dialog, open } = await launch())
  await dialog.locator('.pr-file-row').first().click()
  const inSight = []
  for (let i = 0; i < 39; i++) {
    const row = dialog.locator('.pr-files li').nth(i)
    await row.getByRole('checkbox').click()
    inSight.push(await dialog.locator('.pr-files li').nth(i + 1).evaluate((li) => {
      const view = li.closest('dialog').getBoundingClientRect(), head = li.querySelector('.pr-file-row').getBoundingClientRect(), all = li.getBoundingClientRect()
      return li.querySelector('.pr-file-row').getAttribute('aria-expanded') === 'true' && head.top >= view.top && all.bottom <= view.bottom + 1
    }))
  }
  check('of 40 long files, each next one opens in sight, from its name to its end', inSight.length === 39 && inSight.every(Boolean), JSON.stringify(inSight.flatMap((ok, i) => (ok ? [] : [i + 1]))))
  // From far down, with several open above.
  for (const n of [2, 5, 9]) await dialog.locator('.pr-file-row').nth(n).click()
  await dialog.locator('.pr-files li').nth(9).getByRole('checkbox').click()
  await dialog.locator('.pr-files li').nth(10).getByRole('checkbox').click()
  await dialog.locator('.pr-files li').nth(5).getByRole('checkbox').click()
  await dialog.locator('.pr-files li').nth(5).getByRole('checkbox').click()
  const at = await dialog.locator('.pr-files li').nth(9).evaluate((li) => [li.querySelector('.pr-file-row').getBoundingClientRect().top, li.closest('dialog').getBoundingClientRect().top])
  check('and so does one above, unmarked before', (await dialog.locator('.pr-file-row').nth(9).getAttribute('aria-expanded')) === 'true' && at[0] >= at[1], JSON.stringify(at))
} finally {
  await closeApp(app).catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
