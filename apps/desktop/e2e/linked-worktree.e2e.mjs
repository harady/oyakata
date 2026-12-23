// A worktree opened through a link (a junction on Windows, a symbolic link elsewhere) is in use like any
// other: the jump palette does not offer it as one nobody works in, and removing the session it was made
// for leaves it there. When the disk does not say where the folders are, the worktree stays too. Runs hidden like layout.e2e.mjs, on a repository made for the test.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = realpathSync.native(tempFolder())
const real = join(userData, 'real', 'shop')
const linked = join(userData, 'link', 'shop')
mkdirSync(real, { recursive: true })
symlinkSync(join(userData, 'real'), join(userData, 'link'), 'junction')
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: real, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'Initial commit')
const at = (root, name) => join(root, '.claude', 'worktrees', name)
for (const name of ['shared', 'lane', 'free', 'alone', 'unsure', 'later']) git('worktree', 'add', '-q', '-b', `worktree-${name}`, at(real, name))
const made = (name) => ({ cwd: at(real, name), worktree: { root: real, path: at(real, name), branch: `worktree-${name}` } })

const standIn = join(userData, 'shell.mjs')
writeFileSync(standIn, "process.stdout.write('Ready\\r\\n> ')\nprocess.stdin.resume()\n")
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_repo', cwd: linked, title: 'The project' },
    { id: 's_made', ...made('shared'), title: 'First one' },
    { id: 's_beside', cwd: at(linked, 'shared'), title: 'Second one' },
    { id: 's_lane', cwd: at(linked, 'lane'), title: 'Third one' },
    { id: 's_alone', ...made('alone'), title: 'Fourth one' },
    { id: 's_unsure', ...made('unsure'), title: 'Fifth one' },
    { id: 's_later', ...made('later'), title: 'Sixth one' },
  ].map((s, i) => ({ vendor: 'shell', createdAt: i + 1, lastActiveAt: Date.now() - 60_000 * (i + 1), ...s })),
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_repo' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [linked, real], defaultVendor: 'shell', shell: '"' + process.execPath + '" "' + standIn + '"' },
}))
const until = async (test, seconds = 20) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((done) => setTimeout(done, 200))) if (await test()) return true
  return false
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.keyboard.press(command('Control+j'))
  const jump = page.getByRole('dialog', { name: 'Jump to a session' })
  await jump.getByRole('textbox').fill('worktree-')
  await jump.getByText('Existing worktrees', { exact: true }).waitFor()
  // What follows that heading, up to the next one.
  const free = await jump.locator('li').evaluateAll((rows) => {
    const from = rows.findIndex((row) => row.textContent === 'Existing worktrees')
    const rest = rows.slice(from + 1)
    const end = rest.findIndex((row) => row.classList.contains('palette-section'))
    return rest.slice(0, end < 0 ? undefined : end).map((row) => row.textContent).filter((text) => text.includes('worktree-') && !text.startsWith('Create'))
  })
  assert.equal(free.length, 1, `Not only the one nobody works in is offered: ${JSON.stringify(free)}`)
  assert.match(free[0], /worktree-free/)
  console.log('PASS A worktree a session opened through a link is not offered as one nobody works in:', free)
  await page.keyboard.press('Escape')

  const questions = questionsOf(page)
  const remove = async (title) => {
    await questions.clear()
    const row = page.locator('.sidebar li', { has: page.locator('.s-title', { hasText: title }) })
    await row.hover()
    await row.locator('.s-remove').click()
    assert(await until(async () => (await row.count()) === 0), `${title} is still listed: ${await questions.asked()}`)
    return (await questions.asked()).join(' | ')
  }
  const said = await remove('First one')
  assert(existsSync(at(real, 'shared')) && /worktree-shared/.test(git('branch', '--list', 'worktree-shared')), `The worktree another session works in was deleted: ${said}`)
  assert.match(said, /Its worktree stays: another session works in it/)
  console.log('PASS Removing the session a worktree was made for leaves it to the one that opened it through a link')

  const alone = await remove('Fourth one')
  assert(await until(() => !existsSync(at(real, 'alone'))), `A worktree nobody else works in stayed: ${alone}`)
  console.log('PASS One nobody else works in goes with its session')

  // The disk stops answering: at once, and then only once the session has stopped.
  const answers = (times) => app.evaluate(({ ipcMain }, times) => {
    const tell = globalThis.tellPlaces ??= ipcMain._invokeHandlers.get('folder:tell-places')
    ipcMain.removeHandler('folder:tell-places')
    ipcMain.handle('folder:tell-places', (...args) => {
      if (times-- > 0) return tell(...args)
      throw new Error('No answer')
    })
  }, times)
  await answers(0)
  const unsure = await remove('Fifth one')
  assert(existsSync(at(real, 'unsure')) && /worktree-unsure/.test(git('branch', '--list', 'worktree-unsure')), `A worktree was deleted with no answer about who works in it: ${unsure}`)
  assert.match(unsure, /Its worktree stays, as Oyakata cannot tell whether another session works in it: .*unsure/)
  assert.doesNotMatch(unsure, /The session was removed/)
  console.log('PASS With no answer about where the folders are, the worktree stays and the question says why')

  // One answer for the question, one for the removal; none for the look once it has stopped.
  await answers(2)
  const later = await remove('Sixth one')
  assert(await until(async () => /The session was removed\..*so it was kept: .*later/.test((await questions.asked()).join(' | '))), `It is not said that the worktree was kept: ${later}`)
  assert(existsSync(at(real, 'later')) && /worktree-later/.test(git('branch', '--list', 'worktree-later')), `A worktree was deleted with no answer once its session stopped: ${later}`)
  console.log('PASS With no answer once the session has stopped, the worktree stays and that is said')

  await app.close()
  const cwds = Object.fromEntries(JSON.parse(readFileSync(stateFile, 'utf8')).sessions.map((s) => [s.id, s.cwd]))
  assert.deepEqual(cwds, { s_repo: linked, s_beside: at(linked, 'shared'), s_lane: at(linked, 'lane') })
  console.log('PASS The folders are saved by the paths they were opened by')
} finally {
  await app.close().catch(() => {})
}
