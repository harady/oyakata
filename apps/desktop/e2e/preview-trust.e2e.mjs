// End-to-end check of a project's preview (.claude/launch.json) in a folder not trusted yet: picked
// in Quick commands, it shows what it runs and asks for trust first, in the same menu; once the
// folder is trusted it starts, and is not asked about again. One that is only the address of a
// running server opens it, and one that cannot be used says why. One whose script has a taken port
// written in is not started, says so, and starts by Restart once the port is free. Hidden like
// layout.e2e.mjs.
//
// No real agent is started: the Claude Code command is a stand-in that waits.
//
//   pnpm build && node e2e/preview-trust.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
// By its real name: macOS keeps its temporary folder behind a link, and the project is known by where it is.
const userData = realpathSync(tempFolder())
const project = join(userData, 'project')
const claudeConfig = join(userData, 'claude-config')
for (const dir of [shotsDir, claudeConfig, join(project, '.claude')]) mkdirSync(dir, { recursive: true })
const launchFile = join(project, '.claude', 'launch.json')
const started = join(userData, 'started.txt')
const starts = () => (existsSync(started) ? readFileSync(started, 'utf8').trim().split('\n') : [])
writeFileSync(join(project, 'serve.cjs'), `require('node:fs').appendFileSync(${JSON.stringify(started)}, process.argv[2] + '\\n')\nsetInterval(() => {}, 1000)\n`)
let visits = 0
const running = createServer((_req, res) => {
  visits++
  res.setHeader('content-type', 'text/html')
  res.end('<title>Running server</title>')
})
await new Promise((done) => running.listen(0, '127.0.0.1', done))
const runningUrl = `http://127.0.0.1:${running.address().port}`
const configure = (word) => writeFileSync(launchFile, JSON.stringify({ configurations: [{ name: 'Site', program: 'serve.cjs', args: [word, 'two words', 'turned\u202eround'], env: { MODE: 'check' } }, { name: 'Running', url: runningUrl }, { name: 'Unfinished', port: 3000 }] }))
configure('first')
const chatStarted = join(userData, 'chat.txt')
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(fake, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth') process.exit(0)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args.includes('stream-json')) appendFileSync(${JSON.stringify(chatStarted)}, 'started\\n')
setInterval(() => {}, 1000)
`)
const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_chat', vendor: 'claude', cwd: project, title: 'Preview check', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${fake}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    if (await Promise.resolve().then(fn).catch(() => false)) return true
  }
  return false
}
// This check asks the question itself: the blanket answer other checks give is taken away.
const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-config') }
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
try {
  const page = await app.firstWindow()
  const card = page.locator('.composer-note.folder-trust')
  await card.waitFor({ timeout: 40_000 })
  const menu = page.getByRole('dialog', { name: 'Quick commands' })
  const site = menu.getByRole('button', { name: 'Start project preview Site' })
  const question = menu.getByRole('alertdialog', { name: 'Trust this folder?' })
  const open = async () => {
    const tab = page.locator('.pane .tab', { hasText: 'Preview check' })
    await ((await tab.count()) ? tab : page.locator('.pane-title')).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
    await page.getByText('Quick commands…', { exact: true }).click()
    await site.waitFor()
  }
  const trust = question.getByRole('button', { name: 'Trust this folder' })
  const command = (word) => `MODE=check node serve.cjs ${word} "two words" "turned\\u{202e}round"`

  await open()
  await site.click()
  check('a preview in a folder not trusted yet asks first', await until(() => question.isVisible()))
  check('it names the folder', (await question.innerText()).includes(project), await question.innerText())
  check('and shows all it runs, an unseen character spelled out', (await question.locator('.preview-trust-command').textContent()) === command('first'), await question.locator('.preview-trust-command').textContent())
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((done) => setTimeout(done, 250))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, 'preview-trust.png'), Buffer.from(png, 'base64'))
  await question.getByRole('button', { name: 'Cancel' }).click()
  check('Cancel goes back to the list', await until(async () => (await site.isVisible()) && !(await question.isVisible())))
  // Started past the question, it is refused all the same.
  const refused = await page.evaluate(async (cwd) => {
    const { entries } = await window.oyakata.projectPreviews(cwd)
    return window.oyakata.spawn({ sessionId: 's_past', vendor: 'shell', cwd, command: '', cols: 80, rows: 24, projectPreview: entries[0].id })
  }, project)
  check('nothing starts it without that answer', refused.ok === false && /not trusted yet/.test(refused.error), JSON.stringify(refused))
  check('nothing has run so far', starts().length === 0 && !existsSync(chatStarted), starts().join())

  check('one that cannot be used says why, and the others are listed', await menu.getByText('Project preview Unfinished is left out. It needs a command (runtimeExecutable or program) or a url.').isVisible())
  check('the address of a running server is shown and not visited yet', (await menu.innerText()).includes(runningUrl) && visits === 0, String(visits))
  await menu.getByRole('button', { name: 'Open project preview Running' }).click()
  check('choosing it opens that server in the browser', await until(() => visits > 0 && page.locator('.pane .tab', { hasText: 'Running server' }).first().isVisible()), String(visits))
  check('with no question, and nothing started', (await question.count()) === 0 && starts().length === 0, starts().join())
  await page.locator('.pane .tab', { hasText: 'Preview check' }).first().click()
  await open()

  // Written anew while the question is open: what was shown is not what would run, so it does not.
  await site.click()
  await question.waitFor()
  configure('second')
  await trust.click()
  check('one changed since it was shown does not start', await until(() => page.getByText('The preview configuration changed').first().isVisible()), (await page.locator('.pane').first().innerText()).slice(0, 400))
  check('and neither of the two ran', starts().length === 0, starts().join())
  check('the folder is kept as trusted', await until(() => JSON.parse(readFileSync(stateFile, 'utf8')).settings.trustedFolders?.includes(project)))
  check('and the chat that waited for the same answer starts', await until(() => existsSync(chatStarted), 40_000))

  await page.locator('.pane .tab', { hasText: 'Preview check' }).first().click()
  await open()
  await site.click()
  check('once trusted, it starts at once', await until(() => starts().join() === 'second'), starts().join())
  check('with no question', (await question.count()) === 0)

  // The server would listen at the port in its script, whatever it is given.
  const { port } = running.address()
  const served = join(userData, 'served.txt')
  writeFileSync(join(project, 'fixed.cjs'), `require('node:http').createServer((_q, r) => r.end('ok')).listen(Number(process.argv[2]), '127.0.0.1', () => require('node:fs').writeFileSync(${JSON.stringify(served)}, process.argv[2]))\n`)
  writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts: { dev: `node fixed.cjs ${port}` } }))
  writeFileSync(launchFile, JSON.stringify({ configurations: [{ name: 'Site', program: 'serve.cjs', args: ['third'] }, { name: 'Fixed', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'], port }] }))
  await page.locator('.pane .tab', { hasText: 'Preview check' }).first().click()
  await open()
  await menu.getByRole('button', { name: 'Start project preview Fixed' }).click()
  const said = async () => (await page.locator('.xterm-rows').allInnerTexts()).join(' ').replace(/\s+/g, ' ')
  check('one whose script has a taken port written in says which port, and why', await until(async () => {
    const words = await said()
    return words.includes(`Port ${port} is not free`) && words.includes('the script "dev" in package.json')
  }), await said())
  check('it is not started, and no address is offered', !existsSync(served) && (await page.getByRole('region', { name: 'Local previews' }).getByText(`localhost:${port}`).count()) === 0)
  running.closeAllConnections()
  await new Promise((done) => running.close(done))
  await page.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('Restart tries the preview again, at its own port', await until(() => readFileSync(served, 'utf8') === String(port), 40_000), await said())
  await page.locator('.pane .tab', { hasText: 'Preview check' }).first().click()
  check('and its address is that port', await until(() => page.getByRole('region', { name: 'Local previews' }).getByText(`http://localhost:${port}`, { exact: true }).isVisible()))
} finally {
  check('the app closes by itself', await closeApp(app))
  running.close()
}
console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
