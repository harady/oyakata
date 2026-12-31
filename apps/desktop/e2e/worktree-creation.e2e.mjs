// A worktree creation failure stays reachable after switching tabs, and can be retried.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// As git gives it: the Mac's temporary folder is reached through a link.
const userData = realpathSync(tempFolder())
const repo = join(userData, 'project')
const secondary = join(userData, 'secondary')
mkdirSync(repo)
mkdirSync(secondary)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
const branch = 'worktree-try-once-more'
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'Initial commit')
git('branch', branch, 'main')

const standIn = join(userData, 'shell.mjs')
// Each start is written down with its folder.
const startsFile = join(userData, 'starts.txt')
writeFileSync(standIn, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(startsFile)}, process.cwd() + '\\n')\nprocess.stdout.write('Ready\\r\\n> ')\nprocess.stdin.resume()\n`)
// A Claude Code that writes down where it runs, whether as a chat, and what reaches it.
const agentFile = join(userData, 'agent.txt')
const agent = join(userData, 'agent.mjs')
writeFileSync(agent, `import { appendFileSync } from 'node:fs'
if (process.argv.includes('--version')) console.log('2.1.333 (Claude Code)')
// Only a session is given settings: the app also asks the command about itself.
if (!process.argv.includes('--settings')) process.exit(0)
const note = (what) => appendFileSync(${JSON.stringify(agentFile)}, JSON.stringify(what) + '\\n')
const chat = process.argv.includes('stream-json')
note({ folder: process.cwd(), chat })
if (!chat) process.stdout.write('Ready\\r\\n> ')
process.stdin.setEncoding('utf8').on('data', (text) => note({ got: text }))
`)
const statePath = join(userData, 'state.json')
writeFileSync(statePath, JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_repo', vendor: 'shell', cwd: repo, title: 'Repository shell', createdAt: 1 },
    { id: 's_secondary', vendor: 'shell', cwd: secondary, title: 'Secondary shell', createdAt: 2 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_repo' } }],
  activeWorkbenchId: 'wb_main',
  settings: { defaultVendor: 'shell', shell: '"' + process.execPath + '" "' + standIn + '"', commands: { claude: '"' + process.execPath + '" "' + agent + '"' } },
}))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})

try {
  const page = await app.firstWindow()
  await page.locator('.sidebar .project-head', { hasText: 'project' }).hover()
  await page.getByRole('button', { name: 'New session in project', exact: true }).click()
  await page.locator('.new-page .worktree-chip').click()
  const menu = page.getByRole('menu', { name: 'Worktree', exact: true })
  await menu.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  await menu.getByRole('textbox', { name: 'Worktree name' }).fill('Try once more')
  await page.keyboard.press('Escape')
  const command = page.getByRole('textbox', { name: 'Command to run' })
  await command.fill('echo retry-ready')
  // The start gets its row above the sessions while one of them is being pressed.
  const pressed = page.locator('.sidebar .session', { hasText: 'Repository shell' })
  await pressed.hover()
  const placed = await pressed.boundingBox()
  await page.mouse.down()
  // This worktree cannot be made, and git may say so at once: the page is watched for the moment it is
  // being made, which can be over before a look from here comes.
  const whileMade = page.evaluate(() => new Promise((done) => {
    const look = () => {
      if (!document.querySelector('.new-page.worktree-creating')) return
      observer.disconnect()
      const row = [...document.querySelectorAll('.sidebar .session')].find((el) => el.textContent.includes('Repository shell'))
      const { x, y, width, height } = row.getBoundingClientRect()
      done({ x, y, width, height })
    }
    const observer = new MutationObserver(look)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
    look()
  }))
  await page.locator('.new-page .start').evaluate((button) => button.click())
  const atThen = await Promise.race([whileMade, new Promise((_, fail) => setTimeout(() => fail(new Error('the worktree was never shown as being made')), 30_000))])
  assert.deepEqual(atThen, placed)
  await page.mouse.up()
  await page.locator('.new-page').waitFor({ state: 'hidden' })
  console.log('PASS A session pressed as a worktree is being made is shown')

  const drafts = page.getByRole('list', { name: 'New worktrees' })
  const failedDraft = drafts.getByRole('button', { name: /Try once more.*Worktree creation failed/ })
  await failedDraft.waitFor({ timeout: 30_000 })
  assert.equal(await page.locator('.new-page').count(), 0)
  console.log('PASS The failure leaves the session picked meanwhile on screen')
  const selectedFolder = page.getByRole('radiogroup', { name: 'Folder', exact: true }).getByRole('radio', { checked: true })
  await page.locator('.sidebar .project-head', { hasText: 'secondary' }).hover()
  await page.getByRole('button', { name: 'New session in secondary', exact: true }).click()
  assert.equal(await selectedFolder.getAttribute('title'), secondary)
  assert.equal(await command.inputValue(), '')
  assert.equal(await page.locator('.new-page').getByRole('alert').count(), 0)
  console.log('PASS Another project opens a fresh draft without the failed attempt')

  await failedDraft.click()
  assert.equal(await selectedFolder.getAttribute('title'), repo)
  assert.equal(await command.inputValue(), 'echo retry-ready')
  assert.match(await page.getByRole('alert').innerText(), /try-once-more is taken/i)
  console.log('PASS A failed worktree is reachable from the sidebar with its original input')
  assert.deepEqual(readFileSync(startsFile, 'utf8').split('\n').filter(Boolean).map((folder) => resolve(folder)), [resolve(repo)])
  console.log('PASS Nothing was started for it in the project folder: only the shell that was there runs')
  const shot = async (name) => {
    const image = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.invalidate()
      await new Promise((done) => setTimeout(done, 400))
      return (await contents.capturePage()).toPNG().toString('base64')
    })
    const shots = join(appDir, '../..', '.scratch', 'e2e')
    mkdirSync(shots, { recursive: true })
    writeFileSync(join(shots, name), Buffer.from(image, 'base64'))
  }
  await shot('worktree-7a-retry.png')

  git('branch', '-d', branch)
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await page.getByRole('tab', { name: /echo retry-ready/ }).waitFor({ timeout: 40_000 })
  await drafts.waitFor({ state: 'hidden' })
  assert.match(git('worktree', 'list', '--porcelain'), /branch refs\/heads\/worktree-try-once-more/)
  console.log('PASS Retry creates the chosen worktree and removes the draft row')
  // The panel stays open on the changes while the next worktree is made.
  const panel = page.locator('.right-side')
  await page.locator('.side-toggle').first().click()
  await panel.getByRole('tab', { name: 'Changes' }).click()

  // A remote that cannot be reached, with its main branch fetched earlier: said where the session runs.
  // So is a submodule the main folder uses, whose address cannot be reached either.
  const library = join(userData, 'no-such-library.git')
  writeFileSync(join(repo, '.gitmodules'), '[submodule "library"]\n\tpath = libs/library\n\turl = https://example.com/library.git\n')
  git('add', '.gitmodules')
  git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'main').trim()},libs/library`)
  git('commit', '-q', '-m', 'Use a library')
  git('config', 'submodule.library.url', library)
  git('remote', 'add', 'origin', join(userData, 'no-such-remote.git'))
  git('update-ref', 'refs/remotes/origin/main', 'main')
  await page.locator('.sidebar .project-head', { hasText: 'project' }).hover()
  await page.getByRole('button', { name: 'New session in project', exact: true }).click()
  await page.locator('.new-page .worktree-chip').click()
  await menu.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  await page.keyboard.press('Escape')
  await command.fill('echo older-base')
  await page.locator('.new-page .start').click()
  const older = page.getByRole('status').filter({ hasText: 'Could not fetch origin/main' })
  await older.waitFor({ timeout: 60_000 })
  const empty = page.getByRole('status').filter({ hasText: 'Submodules left empty in this worktree: libs/library.' })
  await empty.waitFor({ timeout: 10_000 })
  await shot('worktree-7b-submodule.png')
  await empty.getByRole('button', { name: 'Close', exact: true }).click()
  await empty.waitFor({ state: 'hidden' })
  console.log('PASS A submodule that could not be fetched is named, until closed')
  await older.getByRole('button', { name: 'Close', exact: true }).click()
  await older.waitFor({ state: 'hidden' })
  console.log('PASS A worktree made from the copy fetched earlier says so, until closed')
  // Nothing has run in the terminal, so nothing makes the panel look a second time.
  await panel.getByRole('combobox', { name: 'Compare committed changes with' }).waitFor({ timeout: 15_000 })
  assert.equal(await panel.getByText('no base branch to compare with was found').count(), 0)
  console.log('PASS The panel beside a session in a new folder tells its changes at once')

  // What the page draws comes late, as on a busy computer: the lookup of the repository's setup command
  // is answered before the session is listed as started.
  await page.addInitScript(() => {
    const post = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (...args) {
      if (args.length === 1 && args[0] === null) setTimeout(() => post.apply(this, args), 150)
      else post.apply(this, args)
    }
  })
  await page.reload()
  await page.locator('.sidebar .project-head', { hasText: 'project' }).hover()
  await page.getByRole('button', { name: 'New session in project', exact: true }).click()
  await page.locator('.new-page .worktree-chip').click()
  await menu.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  await menu.getByRole('textbox', { name: 'Worktree name' }).fill('Drawn late')
  await page.keyboard.press('Escape')
  await command.fill('echo drawn-late')
  const before = existsSync(startsFile) ? readFileSync(startsFile, 'utf8').length : 0
  await page.locator('.new-page .start').click()
  await page.getByRole('tab', { name: /echo drawn-late/ }).waitFor({ timeout: 60_000 })
  const madeAt = /^worktree (.*drawn-late.*)$/m.exec(git('worktree', 'list', '--porcelain'))?.[1]
  assert.ok(madeAt)
  let started = []
  for (const end = Date.now() + 20_000; Date.now() < end && !started.length; await new Promise((done) => setTimeout(done, 200)))
    started = readFileSync(startsFile, 'utf8').slice(before).split('\n').filter(Boolean)
  assert.deepEqual(started.map((folder) => resolve(folder)), [resolve(madeAt)])
  console.log('PASS A session in a new worktree starts there, however late the page draws it')

  await page.locator('.sidebar .project-head', { hasText: 'project' }).hover()
  await page.getByRole('button', { name: 'New session in project', exact: true }).click()
  await page.locator('.new-page .agent[data-vendor="claude"]').click()
  await page.locator('.new-page .worktree-chip').click()
  await menu.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  await menu.getByRole('textbox', { name: 'Worktree name' }).fill('Late chat')
  await page.keyboard.press('Escape')
  await page.locator('.new-page textarea').fill('Paint the fence')
  await page.locator('.new-page .start').click()
  const told = () => (existsSync(agentFile) ? readFileSync(agentFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
  for (const end = Date.now() + 60_000; Date.now() < end && !told().some((one) => one.got?.includes('Paint the fence')); await new Promise((done) => setTimeout(done, 200)));
  const chatAt = /^worktree (.*late-chat.*)$/m.exec(git('worktree', 'list', '--porcelain'))?.[1]
  assert.ok(chatAt)
  assert.deepEqual(told().filter((one) => one.folder).map((one) => [resolve(one.folder), one.chat]), [[resolve(chatAt), true]])
  assert.equal(told().filter((one) => one.got?.includes('Paint the fence')).length, 1, JSON.stringify(told()))
  console.log('PASS A chat started so runs in its worktree, as a chat, and gets its first message once')

  // Two windows can start a session with the same worktree name at the same time.
  git('branch', 'topic', 'main')
  for (const options of [{ name: 'parallel', from: 'main' }, { name: 'parallel-topic', branch: 'topic' }]) {
    const starts = await page.evaluate(({ folder, options }) => {
      const start = () => window.oyakata.createWorktree(folder, options)
      return Promise.all([start(), start()])
    }, { folder: repo, options })
    assert.equal(starts.filter((s) => s.ok).length, 1, JSON.stringify(starts))
    const created = starts.find((s) => s.ok)
    assert.ok(git('worktree', 'list', '--porcelain').split(/\r?\n/).includes('branch refs/heads/' + created.branch))
    assert.ok(readFileSync(join(created.path, '.git'), 'utf8').startsWith('gitdir:'))
    console.log('PASS Concurrent starts keep the successful worktree on ' + created.branch)
  }
} finally {
  await app.close().catch(() => {})
}
