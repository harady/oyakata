// End-to-end check of a project with more folders than its own: added in the settings (each trusted
// once), named on the New session page, given to each agent the way its CLI takes them, and left out,
// with a word in the pane, when one is not there or the agent takes none. Drives a build of the app
// with Playwright, hidden like layout.e2e.mjs.
//
// No real agent is started: one small stand-in is the command of every agent. It writes down how it was
// started and what it was sent, and answers the first requests of Codex's app-server and of ACP.
//
//   pnpm build && pnpm e2e project-folders

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
// As git gives it: the Mac's temporary folder is reached through a link.
const userData = realpathSync(tempFolder())
const [web, api, docs] = ['web', 'my api', 'docs'].map((name) => join(userData, name))
for (const dir of [web, api, docs]) mkdirSync(dir)
for (const cwd of [web, api]) {
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd, windowsHide: true })
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'First'], { cwd, windowsHide: true })
}
writeFileSync(join(api, 'server.js'), 'listen(1)\n')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const log = join(userData, 'started.log')
const stateFile = join(userData, 'state.json')

const stand = join(userData, 'stand-in.mjs')
writeFileSync(stand, `import { appendFileSync } from 'node:fs'
const [as, ...args] = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.355 (Claude Code)'); process.exit(0) }
const note = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ as, ...o }) + '\\n')
note({ args, memory: process.env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    let m
    try { m = JSON.parse(rest.slice(0, i)) } catch { continue }
    if (!m.method) continue
    note({ method: m.method, params: m.params })
    if (m.id === undefined) continue
    const id = '0a0b0c0d-2222-7222-8333-944455566677'
    const result = m.method === 'initialize' ? { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: as === 'agy' ? { additionalDirectories: {} } : {} } }
      : m.method === 'config/read' ? { config: {}, layers: [{ name: { type: 'user' }, config: { sandbox_workspace_write: { writable_roots: ['/data'] } } }] }
      : m.method === 'thread/start' || m.method === 'thread/resume' ? { thread: { id, cwd: m.params.cwd } } : m.method === 'session/new' ? { sessionId: id } : {}
    out({ jsonrpc: '2.0', id: m.id, result })
  }
})
setInterval(() => {}, 1000)
`)

const commands = { claude: `node "${stand}" claude`, codex: `node "${stand}" codex`, antigravity: `node "${stand}" agy`, grok: `node "${stand}" grok` }
const session = (id, vendor, more) => ({ id, vendor, cwd: web, title: id, createdAt: 1, ...more })
const write = (sessions, settings) => {
  const pane = (s) => ({ kind: 'pane', id: `p_${s.id}`, sessionId: s.id })
  const split = (id, direction, children) => ({ kind: 'split', id, direction, sizes: [0.5, 0.5], children })
  const layout = sessions.length === 1 ? pane(sessions[0]) : split('sp', 'column', [0, 2].map((i) => split(`sp_${i}`, 'row', sessions.slice(i, i + 2).map(pane))))
  writeFileSync(stateFile, JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches: [{ id: 'wb_main', name: 'Main', layout }], activeWorkbenchId: 'wb_main', settings }))
}
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const started = (as) => lines().filter((l) => l.as === as && l.args)
const sent = (as, method) => lines().find((l) => l.as === as && l.method === method)?.params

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
const launch = async () => {
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  return { app, page }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Added in the settings, and given to a session started from the page.
write([session('s_shell', 'shell')], { commands })
let { app, page } = await launch()
try {
  const pick = (folder) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, folder)
  const project = () => saved().settings.repositoryPreferences?.find((p) => p.folder === web)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('.settings-nav').getByRole('button', { name: 'New sessions' }).click()
  const row = page.locator('.project-folders')
  await row.scrollIntoViewIfNeeded()
  await pick(web)
  await row.getByRole('button', { name: 'Add folder…' }).click()
  check('the project’s own folder is not added to it', await until(async () => /own folder/.test(await row.getByRole('alert').innerText())))
  await pick(api)
  await row.getByRole('button', { name: 'Add folder…' }).click()
  const ask = row.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('a folder not trusted yet is asked about, by its path', await until(async () => (await ask.innerText()).includes(api)))
  const inSight = () => ask.getByRole('button', { name: 'Trust and add' }).evaluate((button) => {
    const at = button.getBoundingClientRect()
    return document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2) === button
  })
  check('in sight', await until(inSight))
  await captureWindow(app, join(shotsDir, 'project-folders-trust.png'))
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await page.waitForTimeout(700)
  check('and is not added unless it is trusted', (await row.locator('.create-bot-folder').count()) === 0 && !project()?.folders)
  for (const folder of [api, docs]) {
    await pick(folder)
    await row.getByRole('button', { name: 'Add folder…' }).click()
    await ask.getByRole('button', { name: 'Trust and add' }).click()
  }
  check('trusted folders are kept with the project', await until(() => same(project()?.folders, [api, docs]) && same(saved().settings.trustedFolders, [api, docs])), JSON.stringify(saved().settings))
  await captureWindow(app, join(shotsDir, 'project-folders-settings.png'))
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.getByRole('radio', { name: /Claude/ }).first().click()
  await draft.locator(`[role=radio][title="${web.replace(/\\/g, '\\\\')}"], [role=radio]:has-text("web")`).first().click()
  const note = draft.locator('.new-other-folders')
  check('the New session page names them', await until(async () => (await note.innerText()).trim() === 'Also works in: my api, docs'), await note.innerText().catch(() => 'no note'))
  await draft.locator('.worktree-chip').click()
  await page.getByRole('menuitemradio', { name: /^New worktree/ }).click()
  check('and says which get a worktree', await until(async () => /Those in a repository of their own get a worktree/.test(await note.innerText())), await note.innerText())
  await page.getByRole('radio', { name: 'Existing branch' }).click()
  check('none of them on a branch that is there', await until(async () => /only the folder above gets a worktree/.test(await note.innerText())), await note.innerText())
  await page.getByRole('radio', { name: 'New branch' }).click()
  await captureWindow(app, join(shotsDir, 'project-folders-new.png'))
  await page.getByRole('menuitemradio', { name: /^None/ }).click()
  await draft.getByRole('radio', { name: /Grok/ }).first().click()
  check('a chat that can be given none says so', await until(async () => /Grok.*cannot be given/.test(await note.innerText())), await note.innerText())
  await draft.getByRole('radio', { name: /Claude/ }).first().click()
  await draft.locator('.start').click()
  check('the chat starts with both, and with their instructions', await until(() => started('claude').some((l) => l.args.includes(`--add-dir=${api}`) && l.args.includes(`--add-dir=${docs}`) && l.memory === '1')), JSON.stringify(started('claude')))
  check('the pane says how many', await until(async () => (await page.locator('.pane-location .loc-kind', { hasText: '+2' }).count()) === 1))

  // The side panel: the files and the changes of the folder chosen at its top.
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  const choice = side.getByRole('combobox', { name: 'Folder' })
  check('the side panel starts at the session’s own folder', await until(async () => (await choice.inputValue()) === web && same(await choice.locator('option').allInnerTexts(), ['web', 'my api', 'docs'])))
  await choice.selectOption(api)
  check('its files are those of the folder chosen', await until(async () => (await side.getByText('server.js').count()) === 1))
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('and so are its changes', await until(async () => (await side.locator('.changes-name', { hasText: 'server.js' }).count()) === 1), await side.innerText())
  await captureWindow(app, join(shotsDir, 'project-folders-changes.png'))
  await choice.selectOption(web)
  check('and back', await until(async () => (await side.locator('.changes-name').count()) === 0 && /No changes/.test(await side.innerText())), await side.innerText())
} finally {
  check('the app closes by itself', await closeApp(app, 'first run'))
}

// Every agent, started again as the app opens; one of the folders is not there any more.
const settings = saved().settings
renameSync(docs, `${docs}-moved`)
writeFileSync(log, '')
write([
  session('s_claude', 'claude', {}),
  session('s_codex', 'codex', { view: 'chat', chatOnly: true }),
  session('s_agy', 'antigravity', { view: 'chat', chatOnly: true }),
  session('s_grok', 'grok', { view: 'chat', chatOnly: true }),
], settings)
;({ app, page } = await launch())
try {
  check('Claude Code in a terminal is given the folder that is there, as one word', await until(() => started('claude').some((l) => same(l.args.filter((a) => a.startsWith('--add-dir')), [`--add-dir=${api}`])), 40000), JSON.stringify(started('claude')))
  check('Codex may write in it, and in the folders of the user’s own settings', await until(() => same(sent('codex', 'thread/start')?.config?.sandbox_workspace_write?.writable_roots, ['/data', api])), JSON.stringify(sent('codex', 'thread/start')))
  check('Antigravity is given it as its session opens', await until(() => same(sent('agy', 'session/new')?.additionalDirectories, [api])), JSON.stringify(sent('agy', 'session/new')))
  check('an agent that takes none is sent none', await until(() => !!sent('grok', 'session/new')) && sent('grok', 'session/new').additionalDirectories === undefined, JSON.stringify(sent('grok', 'session/new')))
  const chips = async () => (await page.locator('.pane-location .loc-kind', { hasText: '+' }).allInnerTexts()).sort()
  check('each pane says what was given and what was not', await until(async () => same(await chips(), ['+0 · 2 not given', '+1 · 1 not given', '+1 · 1 not given', '+1 · 1 not given'])), JSON.stringify(await chips()))
  await page.locator('.pane-location .loc-kind', { hasText: '+0' }).click()
  const menu = page.locator('.loc-menu')
  check('and why', await until(async () => /docs is not there/.test(await menu.innerText()) && /my api: this agent cannot/.test(await menu.innerText())), await menu.innerText().catch(() => 'no menu'))
  await captureWindow(app, join(shotsDir, 'project-folders-panes.png'))
  // One more folder, added to a session that has started: it is started again and given it.
  const extra = join(userData, 'extra')
  mkdirSync(extra)
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, extra)
  const codex = page.locator('.pane', { has: page.locator('.tab, .pane-title', { hasText: 's_codex' }) })
  await codex.locator('.plus-button').click()
  await codex.getByRole('menuitem', { name: 'Add working folder…' }).click()
  await codex.getByRole('alertdialog', { name: 'Trust this folder?' }).getByRole('button', { name: 'Trust and add' }).click()
  const roots = () => lines().filter((l) => l.as === 'codex' && l.method === 'thread/resume').at(-1)?.params.config?.sandbox_workspace_write?.writable_roots
  check('Codex resumes its conversation able to write in the folder added', await until(() => same(roots(), ['/data', api, extra])), JSON.stringify(roots()))
  const ofCodex = () => saved().sessions.find((s) => s.id === 's_codex')
  check('which is kept with that session, not with the project', await until(() => same(ofCodex().addedFolders, [extra]) && same(saved().settings.repositoryPreferences.find((p) => p.folder === web).folders, [api, docs])), JSON.stringify(ofCodex()))
  const resumed = () => lines().filter((l) => l.as === 'codex' && l.method === 'thread/resume').length
  const before = resumed()
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, api)
  await codex.locator('.plus-button').click()
  await codex.getByRole('menuitem', { name: 'Add working folder…' }).click()
  await page.waitForTimeout(2500)
  check('one it works in already changes nothing', resumed() === before && same(ofCodex().addedFolders, [extra]), JSON.stringify(ofCodex()))
  await codex.locator('.pane-location .loc-kind', { hasText: '+2' }).click()
  await page.locator('.loc-menu').getByRole('menuitemradio', { name: 'Remove extra' }).click()
  check('and can be taken away again', await until(() => !ofCodex().addedFolders && same(roots(), ['/data', api])), JSON.stringify(roots()))
  // One that is a link: asked about again once it leads elsewhere.
  const link = join(userData, 'link')
  const addLink = async (to) => {
    mkdirSync(join(userData, to))
    symlinkSync(join(userData, to), link, 'junction')
    await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, link)
    await codex.locator('.plus-button').click()
    await codex.getByRole('menuitem', { name: 'Add working folder…' }).click()
    await codex.getByRole('alertdialog', { name: 'Trust this folder?' }).getByRole('button', { name: 'Trust and add' }).click()
    return until(() => same(roots(), ['/data', api, link]) && saved().settings.trustedPlaces?.[link] === join(userData, to))
  }
  const kept = () => JSON.stringify([roots(), ofCodex(), saved().settings.trustedPlaces])
  check('a link can be added, kept with where it leads', await addLink('one'), kept())
  await codex.locator('.pane-location .loc-kind', { hasText: '+2' }).click()
  await page.locator('.loc-menu').getByRole('menuitemradio', { name: 'Remove link' }).click()
  await until(() => !ofCodex().addedFolders && same(roots(), ['/data', api]))
  ;(process.platform === 'win32' ? rmdirSync : unlinkSync)(link)
  check('led elsewhere, it is asked about again and given', await addLink('two'), kept())
} finally {
  check('the app closes by itself again', await closeApp(app, 'second run'))
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
