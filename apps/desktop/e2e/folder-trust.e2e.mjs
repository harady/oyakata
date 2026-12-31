// End-to-end check of the question asked before a chat starts in a folder nobody trusted yet.
// Claude Code run as `claude -p` asks nothing before the folder's hooks and MCP servers run, so
// the app asks first: a folder Claude Code's own record trusts starts at once, any other shows
// one card and starts once the user trusts it. Drives a build of the app with Playwright, hidden
// like layout.e2e.mjs.
//
// No real agent is started: the Claude Code command is a small stand-in that writes the
// arguments it was started with and waits.
//
//   pnpm build && node e2e/folder-trust.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = realpathSync(tempFolder())
const claudeConfig = join(userData, 'claude-config')
// Its name holds a mark that turns the text around: the question spells it out.
const strange = join(userData, 'str\u202eange')
const strangeSeen = join(userData, 'str') + '\\u{202e}ange'
const known = join(userData, 'known')
for (const dir of [claudeConfig, strange, known, join(userData, 'tmp')]) mkdirSync(dir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const inputLog = join(userData, 'input.log')
const firstTime = join(userData, 'first-time')
mkdirSync(firstTime)

const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
// Asked who is signed in: answered with nothing, so no stand-in is left waiting.
if (args[0] === 'auth') process.exit(0)
if (args.length === 1 && args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (args.includes('-p')) appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify({ cwd: process.cwd(), args }) + '\\n')
if (args.includes('-p')) process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(inputLog)}, d))
setInterval(() => {}, 1000)
`,
)

const seed = (cwd) => writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd, title: 'Trust check', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${fake}"` }, ...(saved().settings?.trustedFolders ? { trustedFolders: saved().settings.trustedFolders } : {}) },
  }),
)
const saved = () => (existsSync(join(userData, 'state.json')) ? JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')) : {})

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const launches = () => (existsSync(argsLog) ? readFileSync(argsLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
// A chat the app starts on its own as it opens waits for the session host to start too, which the
// app gives 10 seconds (sessionHost.ts): on a busy computer the whole start can take longer than
// the 15 seconds the other waits here allow.
const START_ON_OPEN_MS = 40000
const startedOnOpen = async (fn) => {
  const since = Date.now()
  const ok = await until(fn, START_ON_OPEN_MS)
  if (ok) return { ok, detail: '' }
  // Slow, or refused: what the pane says tells which.
  const pane = await page.locator('.pane').first().innerText().catch(() => '')
  return { ok, detail: `after ${((Date.now() - since) / 1000).toFixed(1)} s; the pane says ${JSON.stringify(pane.slice(0, 400))}; started ${JSON.stringify(launches())}` }
}
const launch = async () => {
  // This check asks the question itself: the blanket answer other checks give is taken away.
  const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, TMP: join(userData, 'tmp'), TEMP: join(userData, 'tmp') }
  delete env.OYAKATA_TRUST_ALL_FOLDERS
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env })
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  return { app, page }
}
// With a limit: this check once waited here until the runner ended it, with nothing to tell why.
const closed = async (start) => check(`the app closes by itself (${start})`, await closeApp(app, start))
const shot = async (app, name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 250))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}

// A folder nobody trusted: one card, nothing started, and trusting starts it.
seed(strange)
let { app, page } = await launch()
try {
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('an untrusted folder asks before the chat starts', await until(() => card.isVisible()))
  check('the card names the folder', (await card.innerText()).includes(strangeSeen), await card.innerText())
  await shot(app, 'chat-folder-trust.png')
  await page.waitForTimeout(1500)
  check('nothing is started while it waits', launches().length === 0, JSON.stringify(launches()))
  // Not started yet, rather than ended: the card is the way on.
  check('while it waits nothing says it ended', (await page.locator('.st-exited, .ts-exited').count()) === 0, await page.locator('.sidebar').innerText())
  check('and nothing offers a Restart', (await page.getByRole('button', { name: 'Restart', exact: true }).count()) === 0)
  // Every word the pane shows from here on, however short.
  await page.evaluate(() => {
    window.said = ''
    const pane = document.querySelector('.pane')
    new MutationObserver(() => { window.said += pane.innerText }).observe(pane, { childList: true, subtree: true, characterData: true })
  })
  await card.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusting starts the chat in that folder', await until(() => launches().some((l) => l.args.includes('stream-json'))), JSON.stringify(launches()))
  const first = launches().find((l) => l.args.includes('stream-json'))
  check('a chat that never started begins a new conversation, not a resume of one nobody made', !!first && first.args.includes('--session-id') && !first.args.includes('--resume'), JSON.stringify(first))
  check('the card goes away', await until(async () => !(await card.isVisible())))
  await page.waitForTimeout(1000)
  check('and nothing says an approval is waited for once it is trusted', !(await page.evaluate(() => window.said)).includes('waiting for approval'))
  check('the folder is kept as trusted', await until(() => saved().settings?.trustedFolders?.includes(strange)), JSON.stringify(saved().settings))
  check('Claude Code’s own record is left alone', !existsSync(join(claudeConfig, '.claude.json')))
} finally {
  await closed('asked and trusted')
}

// The same folder on the next start: kept, so no question.
const before = launches().length
;({ app, page } = await launch())
try {
  const started = await startedOnOpen(() => launches().length > before)
  check('a trusted folder starts without asking', started.ok, started.detail)
  check('and shows no card', (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 0)
} finally {
  await closed('trusted before')
}

// A folder Claude Code's own record trusts (or one it is inside): no question either.
writeFileSync(join(claudeConfig, '.claude.json'), JSON.stringify({ projects: { [userData.split('\\').join('/')]: { hasTrustDialogAccepted: true } } }))
writeFileSync(join(userData, 'state.json'), JSON.stringify({ ...saved(), settings: { commands: { claude: `node "${fake}"` } }, sessions: [{ id: 's_chat', vendor: 'claude', cwd: known, title: 'Trust check', createdAt: 1, view: 'chat', chatOnly: true }] }))
const again = launches().length
;({ app, page } = await launch())
try {
  const started = await startedOnOpen(() => launches().length > again && launches().at(-1).cwd.toLowerCase().endsWith('known'))
  check('a folder Claude Code trusts starts without asking', started.ok, started.detail)
  check('and shows no card', (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 0)
} finally {
  await closed('trusted by Claude Code')
}

// A first message typed on the New session page waits while the folder's question is open, and
// reaches the agent once the folder is trusted.
rmSync(join(claudeConfig, '.claude.json'))
;({ app, page } = await launch())
try {
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, firstTime)
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const form = page.locator('.new-page')
  await form.getByText('Choose a folder…').click()
  await form.locator('textarea').fill('the first words')
  await form.locator('textarea').press('Enter')
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('a new chat in an untrusted folder asks first', await until(() => card.isVisible()))
  // Answered at leisure: the message is still there to go.
  await page.waitForTimeout(3000)
  check('a new chat waiting for it does not say it ended', (await page.locator('.st-exited, .ts-exited').count()) === 0, await page.locator('.sidebar').innerText())
  await card.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted, the first message reaches the agent', await until(() => existsSync(inputLog) && readFileSync(inputLog, 'utf8').includes('the first words')))
} finally {
  await closed('a first message')
}

// The program is present at the start check but disappears while the trust card is open.
const noAgent = join(userData, 'no-agent')
mkdirSync(noAgent)
const windows = process.platform === 'win32'
const removable = join(userData, windows ? 'temporary-agent.cmd' : 'temporary-agent')
writeFileSync(removable, windows ? `@node "${fake}" %*\r\n` : `#!/bin/sh\nexec node "${fake}" "$@"\n`, { mode: 0o755 })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  ...saved(),
  settings: { commands: { claude: `"${removable}"` } },
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
}))
;({ app, page } = await launch())
try {
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, noAgent)
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const form = page.locator('.new-page')
  await form.getByText('Choose a folder…').click()
  const message = 'words with nobody to hear'
  await form.getByRole('radio', { name: /^Claude/ }).click()
  await form.locator('textarea').fill(message)
  await form.locator('textarea').press('Enter')
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  await card.getByText(noAgent, { exact: true }).waitFor()
  rmSync(removable)
  await page.clock.install()
  await card.getByRole('button', { name: 'Trust this folder' }).click()
  const setup = page.locator('.setup-ask', { hasText: 'is not installed here' })
  const error = page.locator('.composer-error')
  const toldWhy = await until(async () =>
    await setup.getByRole('link', { name: 'Setup guide' }).isVisible() || (await error.isVisible() && !!(await error.innerText()).trim()))
  // If not: what the pane showed instead, and how its tab stood.
  check('the failed start shows setup guidance or a reason', toldWhy, toldWhy ? '' : JSON.stringify(await page.evaluate(() => ({
    tab: document.querySelector('.pane .tab.on .tab-status')?.getAttribute('title'),
    pane: document.querySelector('.pane .pane-body, .pane')?.innerText.slice(0, 600),
    error: document.querySelector('.composer-error')?.innerText,
    setup: document.querySelector('.setup-ask')?.innerText,
  }))))
  // A first message is given 30 s before it counts as not delivered.
  const lost = page.locator('.chat-sent-card', { hasText: 'Not delivered?' })
  const early = await lost.isVisible()
  for (let passed = 0; passed < 45 && !(await lost.isVisible()); passed += 5) {
    await page.clock.fastForward(5_000)
    await page.waitForTimeout(100)
  }
  check('the undelivered card keeps the first message after trusting', !early && await lost.isVisible() && await lost.locator('.chat-sent-text').innerText() === message)
  await shot(app, 'chat-folder-trust-missing-agent.png')
} finally {
  await closed('no agent')
}

// A Codex chat asks in the same way: a folder neither the user here nor Codex's own record knows
// starts nothing until trusted, and one Codex's record knows starts at once.
const codexHome = join(userData, 'codex-config')
const codexNew = join(userData, 'codex-new')
const codexKnown = join(userData, 'codex-known')
for (const dir of [codexHome, codexNew, codexKnown]) mkdirSync(dir, { recursive: true })
const codexLog = join(userData, 'codex.log')
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(
  fakeCodex,
  `import { appendFileSync } from 'node:fs'
if (process.argv.includes('--version')) {
  console.log('codex-cli 0.177.3')
  process.exit(0)
}
if (!process.argv.includes('app-server')) process.exit(0)
appendFileSync(${JSON.stringify(codexLog)}, process.cwd() + '\\n')
setInterval(() => {}, 1000)
`,
)
const codexStarts = () => (existsSync(codexLog) ? readFileSync(codexLog, 'utf8').trim().split('\n').filter(Boolean) : [])
const startsIn = (name) => codexStarts().some((cwd) => cwd.toLowerCase().endsWith(name))
const seedCodex = (cwd) => writeFileSync(join(userData, 'state.json'), JSON.stringify({
  ...saved(),
  settings: { commands: { codex: `node "${fakeCodex}"` } },
  sessions: [{ id: 's_codex', vendor: 'codex', cwd, title: 'Codex trust check', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
}))
process.env.CODEX_HOME = codexHome

seedCodex(codexNew)
;({ app, page } = await launch())
try {
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('a Codex chat in an unknown folder asks before it starts', await until(() => card.isVisible()))
  await page.waitForTimeout(1500)
  // The app's own lookups (the models it offers) may run Codex from its own folder.
  check('no Codex is started in the folder while it waits', !startsIn('codex-new'), JSON.stringify(codexStarts()))
  await card.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusting starts Codex in that folder', await until(() => startsIn('codex-new')), JSON.stringify(codexStarts()))
} finally {
  await closed('Codex asked and trusted')
}

writeFileSync(join(codexHome, 'config.toml'), `[projects.'${codexKnown}']\ntrust_level = "trusted"\n`)
seedCodex(codexKnown)
;({ app, page } = await launch())
try {
  const started = await startedOnOpen(() => startsIn('codex-known'))
  check('a folder Codex’s own record knows starts without asking', started.ok, started.detail)
  check('and shows no card', (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 0)
} finally {
  await closed('known to Codex')
}

// The other agents' chats ask too. One answer is for the folder, not for the agent: two of them
// waiting for the same folder start together. A worktree is trusted as its repository is.
const copilotRepo = join(userData, 'copilot-repo')
const copilotTree = join(userData, 'copilot-tree')
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { stdio: 'pipe' })
git('init', '-q', copilotRepo)
git('-C', copilotRepo, 'commit', '-q', '--allow-empty', '-m', 'start')
git('-C', copilotRepo, 'worktree', 'add', '-q', copilotTree)
const copilotLog = join(userData, 'copilot.log')
const fakeCopilot = join(userData, 'fake-copilot.mjs')
writeFileSync(
  fakeCopilot,
  `import { appendFileSync } from 'node:fs'
if (!process.argv.includes('--acp') && process.argv.at(-1) !== 'acp') process.exit(0)
appendFileSync(${JSON.stringify(copilotLog)}, (process.argv.includes('--acp') ? 'copilot ' : 'goose ') + process.cwd() + '\\n')
setInterval(() => {}, 1000)
`,
)
const startedAs = (agent, name) => existsSync(copilotLog) && readFileSync(copilotLog, 'utf8').trim().split('\n').some((line) => line.startsWith(agent) && line.toLowerCase().endsWith(name))
const copilotIn = (name) => startedAs('copilot', name)
const seedCopilot = (cwd, trustedFolders) => writeFileSync(join(userData, 'state.json'), JSON.stringify({
  ...saved(),
  settings: { commands: { copilot: `node "${fakeCopilot}"`, goose: `node "${fakeCopilot}"` }, ...(trustedFolders ? { trustedFolders } : {}) },
  sessions: [['s_copilot', 'copilot'], ['s_goose', 'goose']].map(([id, vendor]) => ({ id, vendor, cwd, title: `${vendor} trust check`, createdAt: 1, view: 'chat', chatOnly: true })),
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_copilot' }, { kind: 'pane', id: 'p_2', sessionId: 's_goose' }] } }],
  activeWorkbenchId: 'wb_main',
}))

seedCopilot(copilotRepo)
;({ app, page } = await launch())
try {
  const cards = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('the chats of two other agents in a new folder ask before they start', await until(async () => (await cards.count()) === 2), String(await cards.count()))
  check('the sidebar shows both as needing the person', await until(async () => (await page.locator('.sidebar .st-needs-approval').count()) >= 2), await page.locator('.sidebar').innerHTML())
  await shot(app, 'chat-folder-trust-two-agents.png')
  await page.waitForTimeout(1500)
  check('neither is started in the folder while it waits', !copilotIn('copilot-repo') && !startedAs('goose', 'copilot-repo'))
  await cards.first().getByRole('button', { name: 'Trust this folder' }).click()
  check('trusting it once starts both', await until(() => copilotIn('copilot-repo') && startedAs('goose', 'copilot-repo')), existsSync(copilotLog) ? readFileSync(copilotLog, 'utf8') : 'none started')
  check('and both cards go away', await until(async () => (await cards.count()) === 0))
  check('and nothing is left needing the person', await until(async () => (await page.locator('.sidebar .st-needs-approval').count()) === 0))
} finally {
  await closed('two agents asked and trusted')
}

seedCopilot(copilotTree, [copilotRepo])
;({ app, page } = await launch())
try {
  const started = await startedOnOpen(() => copilotIn('copilot-tree'))
  check('a worktree of a trusted repository starts without asking', started.ok, started.detail)
  check('and shows no card', (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 0)
} finally {
  await closed('a worktree')
}

// Claude Code asks in the same way: that worktree is trusted as its repository is.
const seedClaude = (cwd) => writeFileSync(join(userData, 'state.json'), JSON.stringify({
  ...saved(),
  settings: { commands: { claude: `node "${fake}"`, copilot: `node "${fakeCopilot}"` }, trustedFolders: [copilotRepo] },
  sessions: [['s_claude', 'claude'], ['s_copilot', 'copilot']].map(([id, vendor]) => ({ id, vendor, cwd, title: `${vendor} trust check`, createdAt: 1, view: 'chat', chatOnly: true })),
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_claude' }, { kind: 'pane', id: 'p_2', sessionId: 's_copilot' }] } }],
  activeWorkbenchId: 'wb_main',
}))
seedClaude(copilotTree)
;({ app, page } = await launch())
try {
  const started = await startedOnOpen(() => launches().some((l) => l.cwd.toLowerCase().endsWith('copilot-tree')))
  check('a Claude Code chat in a worktree of a trusted repository starts without asking', started.ok, started.detail)
} finally {
  await closed('a worktree, Claude Code')
}

// A folder its repository does not list as a worktree: asked about.
const unlisted = join(userData, 'unlisted')
mkdirSync(unlisted)
writeFileSync(join(unlisted, '.git'), readFileSync(join(copilotTree, '.git'), 'utf8'))
seedClaude(unlisted)
;({ app, page } = await launch())
try {
  const cards = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('a folder its repository does not list as a worktree is asked about', await until(async () => (await cards.count()) === 2, START_ON_OPEN_MS), String(await cards.count()))
  await page.waitForTimeout(1500)
  check('and nothing is started in it', !copilotIn('unlisted') && !launches().some((l) => l.cwd.toLowerCase().endsWith('unlisted')))
} finally {
  await closed('a folder not listed')
}

// The changes of a folder waiting for that answer are listed without the filters its own repository
// sets, and read again as git reads them once it is trusted. Also when the list is open at the start.
const filtered = join(userData, 'filtered')
const filterLog = join(userData, 'filter.log')
mkdirSync(filtered)
const gitFiltered = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: filtered, encoding: 'utf8', windowsHide: true })
gitFiltered('init', '-q')
writeFileSync(join(filtered, '.gitattributes'), '*.txt filter=own\n')
writeFileSync(join(filtered, 'edited.txt'), 'one\n')
gitFiltered('add', '.')
gitFiltered('commit', '-qm', 'First')
gitFiltered('config', 'filter.own.clean', `echo ran >> '${filterLog.replaceAll('\\', '/')}'; cat`)
writeFileSync(join(filtered, 'edited.txt'), 'two\n')
rmSync(filterLog, { force: true })
const listed = () => page.getByRole('complementary', { name: 'Files, changes and history' }).getByText('edited.txt').first()
seedClaude(filtered)
;({ app, page } = await launch())
try {
  check('a chat in a folder with changes asks before it starts', await until(async () => (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 2, START_ON_OPEN_MS))
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+D' : 'Control+Shift+D')
  check('its changes are listed while it waits', await until(() => listed().isVisible()))
  await page.waitForTimeout(1500)
  check('without a filter of its own', !existsSync(filterLog))
  const refused = await page.evaluate((folder) => window.oyakata.changesPublishState(folder), filtered)
  check('and what can be done next is still told', refused?.dirty === true, JSON.stringify(refused))
} finally {
  await closed('changes before trust')
}
;({ app, page } = await launch())
try {
  const cards = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('with the list open at the start it asks the same', await until(async () => (await cards.count()) === 2, START_ON_OPEN_MS))
  check('and lists them the same', await until(() => listed().isVisible()))
  await page.waitForTimeout(1500)
  check('again without the filter', !existsSync(filterLog))
  await cards.first().getByRole('button', { name: 'Trust this folder' }).click()
  check('once trusted they are read again, with the filter', await until(() => existsSync(filterLog)))
  check('and are still listed', await listed().isVisible())
} finally {
  await closed('changes after trust')
}

// No project: the app makes an empty folder for the session, so nobody is asked about it, then or
// when the app is started again. Another folder in its place is asked about.
const scratchRoot = join(userData, 'Oyakata', 'scratch')
process.env.OYAKATA_SCRATCH_ROOT = scratchRoot
seed(known)
writeFileSync(join(userData, 'state.json'), JSON.stringify({ ...saved(), sessions: [], workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }] }))
rmSync(argsLog, { force: true })
rmSync(inputLog, { force: true })
const startsInMade = () => launches().filter((l) => l.args.includes('stream-json') && l.cwd.toLowerCase().includes('scratch')).length
let made
;({ app, page } = await launch())
try {
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const form = page.locator('.new-page')
  await form.getByRole('radio', { name: /^No project/ }).click()
  await until(() => readdirSync(scratchRoot).length === 1)
  made = join(scratchRoot, readdirSync(scratchRoot)[0])
  await form.locator('textarea').fill('a short talk')
  await form.locator('textarea').press('Enter')
  check('with no project the first message reaches the agent', await until(() => readFileSync(inputLog, 'utf8').includes('a short talk')), JSON.stringify(launches()))
  check('and nobody is asked about the folder made for it', (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 0 && startsInMade() === 1)
  await shot(app, 'chat-no-project-no-question.png')
  check('no folder is added to those trusted', !(saved().settings?.trustedFolders ?? []).some((f) => f.includes('scratch')), JSON.stringify(saved().settings))
} finally {
  await closed('no project')
}
writeFileSync(join(made, 'made-by-the-agent.txt'), 'x')
;({ app, page } = await launch())
try {
  const started = await startedOnOpen(() => startsInMade() === 2)
  check('nor when the app is started again, with files made there', started.ok, started.detail)
} finally {
  await closed('no project again')
}
rmSync(made, { recursive: true })
mkdirSync(made)
;({ app, page } = await launch())
try {
  check('another folder in its place is asked about', await until(() => page.getByRole('alertdialog', { name: 'Trust this folder?' }).isVisible(), START_ON_OPEN_MS))
  check('and nothing is started in it meanwhile', startsInMade() === 2, JSON.stringify(launches()))
} finally {
  await closed('another folder in its place')
}

// A bot: the app makes its folder and writes the files in it, so nobody is asked about it either.
// Another folder in its place is asked about, though it holds the same files.
seed(known)
writeFileSync(join(userData, 'state.json'), JSON.stringify({ ...saved(), sessions: [], workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }] }))
rmSync(argsLog, { force: true })
const botFolder = join(userData, 'bots', 'news')
const startsInBot = () => launches().filter((l) => l.args.includes('stream-json') && l.cwd.toLowerCase() === botFolder.toLowerCase()).length
;({ app, page } = await launch())
try {
  await page.locator('.side-section.bots .bots-new').click()
  const dialog = page.locator('dialog.create-bot')
  await dialog.getByLabel('Name').fill('News')
  await dialog.locator('footer button.primary').click()
  const started = await startedOnOpen(() => startsInBot() === 1)
  check('a new bot starts in the folder made for it', started.ok, started.detail)
  check('and nobody is asked about that folder', (await page.getByRole('alertdialog', { name: 'Trust this folder?' }).count()) === 0)
  await shot(app, 'bot-no-question.png')
} finally {
  await closed('a bot')
}
cpSync(botFolder, join(userData, 'copied'), { recursive: true })
rmSync(botFolder, { recursive: true })
cpSync(join(userData, 'copied'), botFolder, { recursive: true })
;({ app, page } = await launch())
try {
  check('a copy of it in its place is asked about', await until(() => page.getByRole('alertdialog', { name: 'Trust this folder?' }).first().isVisible(), START_ON_OPEN_MS))
  check('and the bot is not started in it meanwhile', startsInBot() === 1, JSON.stringify(launches()))
} finally {
  await closed('a copy in the place of a bot’s folder')
}

// A trusted link and a trusted folder: where each is is kept, and it is asked about once something
// else is in its place.
const led = join(userData, 'led')
const plain = join(userData, 'plain')
for (const dir of [plain, join(userData, 'led-to'), join(userData, 'led-now')]) mkdirSync(dir)
symlinkSync(join(userData, 'led-to'), led, 'junction')
for (const [folder, place, name] of [[led, join(userData, 'led-to'), 'a link'], [plain, plain, 'a folder']]) {
  rmSync(argsLog, { force: true })
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ ...saved(), settings: { commands: { claude: `node "${fake}"` }, trustedFolders: [led, plain] } }))
  seed(folder)
  ;({ app, page } = await launch())
  try {
    const started = await startedOnOpen(() => launches().length === 1)
    check(`${name} that is trusted starts without asking`, started.ok, started.detail)
    check('and where it is is kept', await until(() => JSON.stringify(saved().settings.trustedPlaces) === JSON.stringify({ [folder]: place })), JSON.stringify(saved().settings))
  } finally {
    await closed(`${name} trusted`)
  }
  ;(process.platform === 'win32' || folder === plain ? rmdirSync : unlinkSync)(folder)
  symlinkSync(join(userData, 'led-now'), folder, 'junction')
  ;({ app, page } = await launch())
  try {
    check('something else in its place is asked about', await until(() => page.getByRole('alertdialog', { name: 'Trust this folder?' }).isVisible(), START_ON_OPEN_MS))
    check('and nothing is started in it meanwhile', launches().length === 1, JSON.stringify(launches()))
  } finally {
    await closed(`${name} led elsewhere`)
  }
}

console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
