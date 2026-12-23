// End-to-end check of the archive command: what a project runs in a worktree before it is deleted
// (typed in the settings, or carried in the repository's oyakata.yaml and then shown first). One
// that fails or does not end keeps the worktree until the person says otherwise; the clean-up of
// archived worktrees goes through the same. Hidden, like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e archive-command

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = realpathSync(tempFolder())
const now = Date.now()
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
// Says where it ran and with what; then does as the worktree's name says.
const script = `import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const name = process.env.OYAKATA_WORKTREE_NAME
const out = join(process.env.OYAKATA_ROOT_PATH, '..')
appendFileSync(join(out, 'ran.log'), name + (process.cwd().endsWith(name) && process.env.OYAKATA_WORKTREE_PATH.endsWith(name) ? '' : ' elsewhere') + '\\n')
if (name === 'leaves') writeFileSync('left-behind.txt', 'from the command')
if (name === 'slow') setInterval(() => {}, 1000)
if (name.startsWith('fails') && !existsSync(join(out, 'fixed'))) {
  console.log('the database did not answer')
  process.exitCode = 3
}
`
const repository = (name, files) => {
  const repo = join(userData, name)
  const remote = join(userData, `${name}-remote`)
  for (const folder of [repo, remote]) mkdirSync(folder)
  git(repo, 'init', '-q', '-b', 'main')
  for (const [file, text] of Object.entries({ 'archive.mjs': script, ...files })) writeFileSync(join(repo, file), text)
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  git(remote, 'init', '-q', '--bare')
  git(repo, 'remote', 'add', 'origin', remote)
  git(repo, 'push', '-q', '-u', 'origin', 'main')
  return repo
}
const typed = repository('typed', {})
const carried = repository('carried', { 'oyakata.yaml': 'scripts:\n  archive: node archive.mjs carried\n' })
const paths = {}
const inTree = (repo, name, more = {}, tree = {}) => {
  const path = (paths[name] = join(repo, '.claude', 'worktrees', name))
  git(repo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, path, 'main')
  return { id: `s_${name}`, vendor: 'shell', cwd: path, title: `In ${name}`, createdAt: now, worktree: { root: repo, path, branch: `worktree-${name}`, ...tree }, ...more }
}
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_a', vendor: 'shell', cwd: typed, title: 'Alpha', createdAt: now },
    ...['plain', 'leaves', 'fails', 'slow'].map((name) => inTree(typed, name)),
    inTree(typed, 'there', {}, { existing: true }),
    inTree(typed, 'fails-old', { archived: true, archivedAt: now - 40 * 24 * 60 * 60 * 1000, createdAt: 1 }),
    ...['asked', 'allowed', 'skipped'].map((name) => inTree(carried, name)),
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_a' } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const has = (name) => saved().sessions.some((s) => s.id === `s_${name}`)
const ran = () => (existsSync(join(userData, 'ran.log')) ? readFileSync(join(userData, 'ran.log'), 'utf8').trim().split('\n') : [])

let failed = 0
const check = (name, ok, detail = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? ` (${detail})` : ''))
  if (!ok) failed++
}
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
  }
  return false
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  // No repository here is trusted: the repository's own command must be shown first all the same.
  env: { ...process.env, OYAKATA_TRUST_ALL_FOLDERS: '', OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData, OYAKATA_E2E_ARCHIVE_TIMEOUT_MS: '15000' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 40_000 })
  const questions = questionsOf(page)
  const shot = async (name) => {
    const b64 = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 400))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
  }
  const remove = async (name) => {
    await page.locator('.sidebar .session', { hasText: `In ${name}` }).first().hover()
    await page.getByRole('button', { name: `Remove In ${name}`, exact: true }).first().click()
  }
  const gate = page.locator('dialog.archive-command')
  const press = (name) => gate.getByRole('button', { name, exact: true }).click()
  const says = (text) => until(async () => (await gate.innerText({ timeout: 1000 })).includes(text))
  const goneWithIt = (name) => until(() => !has(name) && !existsSync(paths[name]))

  // Typed in the settings.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('.settings-nav').getByRole('button', { name: 'New sessions' }).click()
  const field = page.getByRole('textbox', { name: 'Archive command for typed' })
  await field.fill('node archive.mjs')
  await field.press('Enter')
  check('the command typed in the settings is kept', await until(() => Object.values(saved().settings.worktreeArchives ?? {})[0]?.command === 'node archive.mjs'), JSON.stringify(saved().settings))
  await field.scrollIntoViewIfNeeded()
  await shot('archive-command-1-settings.png')
  await page.keyboard.press('Escape')

  await remove('plain')
  check('the command runs in the worktree, and then it is deleted', (await goneWithIt('plain')) && ran().join() === 'plain', ran().join())
  check('with nothing left on the screen', (await gate.count()) === 0)

  await remove('leaves')
  check('what the command leaves is asked about like any change', (await goneWithIt('leaves')) &&
    (await questions.asked()).some((q) => q.includes('left-behind.txt')), JSON.stringify(await questions.asked()))

  await remove('fails')
  check('a failure is shown with its output', (await says('failed (exit code')) && (await says('the database did not answer')))
  await shot('archive-command-2-failed.png')
  await press('Keep the worktree')
  check('and the worktree is kept, with its session', (await until(async () => (await gate.count()) === 0)) && has('fails') && existsSync(paths.fails))
  await remove('fails')
  await says('failed (exit code')
  check('nothing is deleted before the answer', has('fails') && existsSync(paths.fails))
  await press('Delete anyway')
  check('it is deleted anyway when asked to', await goneWithIt('fails'))

  await remove('slow')
  check('it says that it runs', await says('Running before the worktree'))
  check('one that does not end is stopped, and the worktree kept', (await says('took too long')) && existsSync(paths.slow))
  // Not the words for one that took too long, which was stopped as well.
  const stoppedByHand = () => says('The archive command was stopped. The worktree was not deleted.')
  const kept = () => has('slow') && existsSync(join(paths.slow, 'archive.mjs')) && git(paths.slow, 'status', '--porcelain') === ''
  const runs = () => ran().filter((name) => name === 'slow').length
  const once = runs()
  await press('Run it again')
  await until(() => runs() > once)
  await press('Stop')
  check('it can be stopped by hand', await stoppedByHand())
  check('and the worktree is kept, with what is in it', kept())
  // As soon as the button is there, before the command has started.
  const twice = runs()
  await gate.evaluate((dialog) => new Promise((done) => {
    const button = (name) => [...document.querySelectorAll('dialog.archive-command button')].find((b) => b.textContent === name)
    button('Run it again').click()
    const look = () => { if (button('Stop')) { button('Stop').click(); done() } else setTimeout(look) }
    look()
  }))
  check('stopped as soon as it is run, it does not go on', await stoppedByHand())
  check('nor has it started, and the worktree is kept', runs() === twice && kept())
  await press('Delete anyway')
  check('and deleted after that', await goneWithIt('slow'))

  const before = ran().length
  await remove('there')
  check('it does not run in a worktree the app did not make', (await until(() => !has('there'))) && ran().length === before && existsSync(paths.there))

  // The repository's own.
  await remove('asked')
  check('the repository’s command is shown before it runs', (await says('node archive.mjs carried')) && !ran().includes('asked') && existsSync(paths.asked))
  await shot('archive-command-3-asking.png')
  await press('Cancel')
  check('cancelled, the session stays', (await until(async () => (await gate.count()) === 0)) && has('asked') && existsSync(paths.asked) && !ran().includes('asked'))
  await remove('asked')
  await says('node archive.mjs carried')
  await press('Run it')
  check('allowed, it runs and the worktree goes', (await goneWithIt('asked')) && ran().includes('asked'))
  await remove('allowed')
  check('the same command is not asked about again', (await goneWithIt('allowed')) && ran().includes('allowed'))
  writeFileSync(join(carried, 'oyakata.yaml'), 'scripts:\n  archive: node archive.mjs changed\n')
  await remove('skipped')
  check('a changed one is', await says('node archive.mjs changed'))
  await press('Delete without running it')
  check('the worktree can go without it', (await goneWithIt('skipped')) && !ran().includes('skipped'))

  // Archived worktrees cleaned up together.
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Clean up archived worktrees…' }).click()
  const cleanup = page.getByRole('dialog', { name: 'Clean up archived worktrees' })
  const clean = async () => {
    await cleanup.getByRole('checkbox', { name: /^In fails-old/ }).check()
    await cleanup.getByRole('button', { name: 'Remove selected worktrees' }).click()
  }
  await clean()
  check('the clean-up runs it too, and shows a failure', await says('the database did not answer'))
  await press('Keep the worktree')
  await cleanup.getByText('Removed: 0. Kept: 1.', { exact: true }).waitFor()
  check('and keeps the worktree', existsSync(paths['fails-old']))
  writeFileSync(join(userData, 'fixed'), '')
  await clean()
  await cleanup.getByText('Removed: 1. Kept: 0.', { exact: true }).waitFor()
  check('and removes it once the command succeeds', !existsSync(paths['fails-old']) && has('fails-old') && !ran().some((line) => line.includes('elsewhere')), ran().join())
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
