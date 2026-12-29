// End-to-end check of a new worktree for a project of several repositories: one of the same name in
// each, side by side as the repositories are, given to the agent, shown in the side panel, and deleted with the session after its changes
// were asked about. Real git in temporary folders; the agent is a small stand-in that writes down how
// it was started. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e project-worktrees

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { questionsOf } from './dialogs.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const [web, api, docs] = ['web', 'api', 'docs'].map((name) => join(userData, name))
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
for (const dir of [web, api, docs]) mkdirSync(dir)
for (const root of [web, api]) {
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'server.js'), 'listen(1)\n')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'First')
}
const branches = (root) => git(root, 'branch', '--format=%(refname:short)').trim().split(/\r?\n/)
const log = join(userData, 'started.log')
const stand = join(userData, 'stand-in.mjs')
writeFileSync(stand, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.355 (Claude Code)'); process.exit(0) }
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n')
process.stdin.resume()
setInterval(() => {}, 1000)
`)
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: web, title: 'Shell', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
  settings: {
    commands: { claude: `node "${stand}"` },
    trustedFolders: [web, api, docs],
    repositoryPreferences: [{ folder: web, folders: [api, docs] }],
  },
}))
// What GitHub would list: a pull request of the branch in one of the two repositories.
const pullRequests = join(userData, 'pull-requests.json')
const pullRequestChecks = join(userData, 'pull-request-checks.json')
writeFileSync(pullRequests, JSON.stringify({ web: [{ headRefName: 'worktree-both-sides', number: 12, state: 'OPEN', isDraft: false, url: 'https://github.com/example/web/pull/12', updatedAt: '2026-01-02T00:00:00Z' }] }))
writeFileSync(pullRequestChecks, '{}')
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const session = () => saved().sessions.find((s) => s.vendor === 'claude' && !s.draft)
const started = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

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

const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_PULL_REQUESTS: pullRequests, OYAKATA_E2E_PULL_REQUEST_CHECKS: pullRequestChecks } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  const questions = questionsOf(page)
  const start = async () => {
    await page.locator('.sidebar .project-head', { hasText: 'web' }).hover()
    await page.getByRole('button', { name: 'New session in web', exact: true }).click()
    const draft = page.locator('.new-page')
    await draft.getByRole('radio', { name: /Claude/ }).first().click()
    await draft.locator('.worktree-chip').click()
    await page.getByRole('menuitemradio', { name: /^New worktree/ }).click()
    return { draft, name: page.getByRole('textbox', { name: 'Worktree name' }) }
  }

  // A name the other repository has already: refused, with nothing made.
  git(api, 'branch', 'worktree-taken')
  let { draft, name } = await start()
  // The repositories are in one folder: the page says where their worktrees go, and what ../ does not reach.
  const note = draft.locator('.new-other-folders')
  const trees = join(userData, '.worktrees')
  check('the page says the worktrees go side by side, and where', await until(async () => (await note.innerText()).includes(`side by side in a folder of its name in ${trees}`)), await note.innerText().catch(() => 'no note'))
  check('and that ../ does not reach the folder in no repository', /does not reach docs: they get no worktree/.test(await note.innerText()), await note.innerText())
  await name.fill('taken')
  await page.keyboard.press('Escape')
  await draft.locator('.start').click()
  const alert = page.locator('.new-page').getByRole('alert')
  check('a name taken in the other repository is refused, and it is named', await until(async () => /taken is taken in api/.test(await alert.innerText())), await alert.innerText().catch(() => 'no word'))
  check('nothing was made for it', branches(web).join() === 'main' && branches(api).join() === 'main,worktree-taken', JSON.stringify([branches(web), branches(api)]))
  await page.locator('.new-page .worktree-chip').click()
  await name.fill('both sides')
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()

  const tree = (root) => join(trees, 'both-sides', basename(root))
  check('each repository gets a worktree of the name', await until(() => session()?.worktree?.others?.length === 1 && [web, api].every((root) => existsSync(join(tree(root), 'server.js')) && branches(root).includes('worktree-both-sides'))), JSON.stringify(session()))
  check('from inside one, ../api is the other', existsSync(join(tree(web), '..', 'api', 'server.js')) && git(web, 'status', '--porcelain') === '')
  check('the agent starts in one and is given the other, and the folder in no repository as it is', await until(() => started().some((l) => l.cwd.endsWith(join('.worktrees', 'both-sides', 'web')) && l.args.includes(`--add-dir=${tree(api)}`) && l.args.includes(`--add-dir=${docs}`) && !l.args.includes(`--add-dir=${api}`))), JSON.stringify(started()))

  writeFileSync(join(tree(api), 'server.js'), 'listen(2)\n')
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  const choice = side.getByRole('combobox', { name: 'Folder' })
  check('the folders to choose from are named by their repositories', await until(async () => (await choice.locator('option').allInnerTexts()).join() === 'web,api,docs'), JSON.stringify(await choice.locator('option').allInnerTexts()))
  await choice.selectOption(tree(api))
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('the side panel shows what changed in the other worktree', await until(async () => (await side.locator('.changes-name', { hasText: 'server.js' }).count()) === 1), await side.innerText())
  await captureWindow(app, join(shotsDir, 'project-worktrees-changes.png'))

  await choice.selectOption({ label: 'All folders' })
  const places = side.locator('.changes-place')
  check('all of them at once, each under its name', await until(async () => (await places.locator('h2').allInnerTexts()).join() === 'web,api,docs' &&
    (await places.nth(1).locator('.changes-name', { hasText: 'server.js' }).count()) === 1 && /No changes/.test(await places.nth(0).innerText())), await side.innerText())
  await places.nth(1).locator('.changes-name', { hasText: 'server.js' }).click()
  check('a file there opens its diff', await until(async () => /listen\(2\)/.test(await places.nth(1).innerText())), await places.nth(1).innerText())
  await captureWindow(app, join(shotsDir, 'project-worktrees-all.png'))
  await side.getByRole('tab', { name: 'Files' }).click()
  check('files are one folder’s: the session’s own', await until(async () => (await choice.inputValue()) === tree(web) && !(await choice.locator('option').allInnerTexts()).includes('All folders')))
  await side.getByRole('tab', { name: 'Changes' }).click()
  await places.nth(1).getByRole('button', { name: 'api', exact: true }).click()
  check('a heading shows that folder alone, to commit there', await until(async () => (await choice.inputValue()) === tree(api) && (await side.getByRole('button', { name: 'Commit', exact: true }).count()) === 1), await side.innerText())

  // A second session in the worktree there already: its agent works in the other one of the set too.
  const first = session().id
  const before = started().length
  ;({ draft } = await start())
  await page.getByRole('menuitemradio', { name: /^both-sides/ }).click()
  await draft.locator('.start').click()
  check('a second session in the worktree is given the one made with it, not the main folder', await until(() => started().slice(before).some((l) => l.cwd.endsWith(join('.worktrees', 'both-sides', 'web')) && l.args.includes(`--add-dir=${tree(api)}`) && !l.args.includes(`--add-dir=${api}`))), JSON.stringify(started().slice(before)))
  const other = () => saved().sessions.find((s) => s.vendor === 'claude' && !s.draft && s.id !== first)?.id
  await until(() => !!other())
  const second = other()
  await page.locator(`.sidebar .session[data-session-id="${second}"]`).click({ button: 'right' })
  const removeItem = page.locator('.session-menu .menu-item', { hasText: 'Remove…' })
  check('its menu does not say a worktree goes while another session works in it', !/worktree/.test(await removeItem.innerText()), await removeItem.innerText())
  await removeItem.click()
  check('removing it leaves the worktrees to the first', await until(() => !!second && !saved().sessions.some((s) => s.id === second)) && !!session() && [web, api].every((root) => existsSync(tree(root))))

  const row = page.locator(`.sidebar .session[data-session-id="${session().id}"]`)
  check('the row says in how many of its repositories there is a pull request', await until(async () => (await row.locator('.s-pr').innerText()).trim() === '1/2' && /web: #12 Open for review\napi: No pull request/.test(await row.locator('.s-pr').getAttribute('title'))), await row.innerText())
  const remove = async () => {
    await questions.clear()
    await row.click({ button: 'right' })
    await page.locator('.session-menu .menu-item', { hasText: 'Remove…' }).click()
  }
  await questions.sayNoTo('not committed')
  await remove()
  check('removing says the others go too, and names the changes with their repository', await until(async () => {
    const asked = (await questions.asked()).join('\n')
    return /The worktrees made with it are deleted too: api/.test(asked) && /not committed \(api\/server\.js\)/.test(asked)
  }), JSON.stringify(await questions.asked()))
  await page.waitForTimeout(500)
  check('a no keeps all of it', !!session() && [web, api].every((root) => existsSync(tree(root))))

  git(tree(api), 'commit', '-qam', 'Listen elsewhere')
  await questions.sayNoTo(null)
  await remove()
  check('a commit in no other branch is asked about, by repository', await until(async () => /worktree-both-sides has commits that are in no other branch in api\./.test((await questions.asked()).join('\n'))), JSON.stringify(await questions.asked()))
  check('a yes takes both worktrees and both branches', await until(() => !session() && [web, api].every((root) => !existsSync(tree(root)) && !branches(root).includes('worktree-both-sides'))), JSON.stringify([session(), branches(web), branches(api)]))
  check('and the folder of its name, and only that', await until(() => !existsSync(join(trees, 'both-sides')) && existsSync(trees)))
  check('the repositories themselves are as they were', readFileSync(join(api, 'server.js'), 'utf8') === 'listen(1)\n' && existsSync(docs) && git(api, 'status', '--porcelain') === '')
} finally {
  check('the app closes by itself', await closeApp(app, 'run'))
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
