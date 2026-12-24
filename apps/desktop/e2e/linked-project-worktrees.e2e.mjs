// End-to-end check of a new worktree for a project opened through a link (a junction on Windows, else a
// symbolic link), with another repository that was added through it too: each gets a worktree, the agent
// starts in the one and is given the other, not the main folder, and both go with the session. Real git
// in temporary folders; the agent is a small stand-in that writes down how it was started. Hidden like
// layout.e2e.mjs.
//
//   pnpm build && pnpm e2e linked-project-worktrees

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = realpathSync.native(tempFolder())
const real = join(userData, 'real')
const link = join(userData, 'link')
mkdirSync(real)
symlinkSync(real, link, 'junction')
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
for (const name of ['web', 'api']) {
  const root = join(real, name)
  mkdirSync(join(root, 'src'), { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'src', 'server.js'), 'listen(1)\n')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'First')
}
const branches = (name) => git(join(real, name), 'branch', '--format=%(refname:short)').trim().split(/\r?\n/)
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
// Opened by the link: the project, and a folder of the other repository.
const web = join(link, 'web')
const added = join(link, 'api', 'src')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: web, title: 'Shell', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
  settings: {
    commands: { claude: `node "${stand}"` },
    // As the person was asked: a folder by the path it was opened at, a repository by its own place.
    trustedFolders: [web, join(link, 'api'), join(real, 'web'), join(real, 'api')],
    repositoryPreferences: [{ folder: web, folders: [added] }],
  },
}))
const agents = () => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.filter((s) => s.vendor === 'claude' && !s.draft)
// The sessions' own starts, not those that ask who is signed in or what was used.
const started = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.args.includes('--settings')) : [])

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

const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '0' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  const start = async () => {
    await page.locator('.sidebar .project-head', { hasText: 'web' }).hover()
    await page.getByRole('button', { name: 'New session in web', exact: true }).click()
    const draft = page.locator('.new-page')
    await draft.getByRole('radio', { name: /Claude/ }).first().click()
    await draft.locator('.worktree-chip').click()
    return draft
  }
  const trees = join(real, '.worktrees')
  const tree = (name) => join(trees, 'both-sides', name)
  const given = `--add-dir=${join(tree('api'), 'src')}`

  let draft = await start()
  await page.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  const note = draft.locator('.new-other-folders')
  check('the page says the other repository gets a worktree beside this one', await until(async () => (await note.innerText()).includes(`side by side in a folder of its name in ${trees}`)) && !/they get no worktree/.test(await note.innerText()), await note.innerText().catch(() => 'no note'))
  await page.getByRole('textbox', { name: 'Worktree name' }).fill('both sides')
  await page.keyboard.press('Escape')
  await draft.locator('.start').click()
  check('each repository gets one', await until(() => agents()[0]?.worktree?.others?.length === 1 && ['web', 'api'].every((name) => existsSync(join(tree(name), 'src', 'server.js')))), JSON.stringify([agents(), branches('api')]))
  check('the agent starts in one and is given that folder of the other, not the main one', await until(() => started().length === 1) && started()[0].cwd === tree('web') && started()[0].args.includes(given) && !started()[0].args.some((a) => a.includes(added)), JSON.stringify(started()))

  // A second session in the worktree there already.
  draft = await start()
  await page.getByRole('menuitemradio', { name: /^both-sides/ }).click()
  await draft.locator('.start').click()
  check('a second session in it is given the same', await until(() => started().length === 2) && started()[1].cwd === tree('web') && started()[1].args.includes(given), JSON.stringify(started()))
  await until(() => agents().length === 2)
  for (const { id } of agents().reverse()) {
    await page.locator(`.sidebar .session[data-session-id="${id}"]`).click({ button: 'right' })
    await page.locator('.session-menu .menu-item', { hasText: 'Remove…' }).click()
    await until(() => !agents().some((s) => s.id === id))
  }
  check('both worktrees and their branches go with the last session', await until(() => ['web', 'api'].every((name) => !existsSync(tree(name)) && branches(name).join() === 'main')), JSON.stringify([agents(), branches('web'), branches('api')]))
  check('the repositories are as they were', ['web', 'api'].every((name) => git(join(real, name), 'status', '--porcelain') === '' && existsSync(join(link, name, 'src', 'server.js'))))
} finally {
  check('the app closes by itself', await closeApp(app, 'run'))
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
