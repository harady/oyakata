// End-to-end check of more than one account of the same agent: an account (a name and a folder) is
// added in the settings, chosen on the New session page, and its sign-in and sessions run with that
// folder; each account's usage is on the bar on its own. Drives a build of the app with
// Playwright, with stand-ins for the agents: no real account is used.
//
//   pnpm build && node e2e/accounts.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const root = tempFolder()
const userData = join(root, 'data')
const work = join(root, 'work')
const hobby = join(root, 'hobby')
const shop = join(root, 'shop')
const clerk = join(root, 'clerk')
const claudeUsual = join(root, 'claude-usual')
const codexUsual = join(root, 'codex-usual')
const claudeSecond = join(root, 'claude-second')
const codexSecond = join(root, 'codex-second')
for (const dir of [userData, work, hobby, shop, clerk, claudeUsual, codexUsual]) mkdirSync(dir)
const log = join(root, 'ran.log')
appendFileSync(log, '')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  (${detail})`}`)
}
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await test()) return true
  return false
}

// Each says which folder it was run with. Signed in where its folder has a `signed-in` file, which
// its own sign-in writes. In a terminal, Claude Code's stand-in says the usage its folder names.
const standIn = (name, variable, usual) => {
  const file = join(root, `${name}.mjs`)
  writeFileSync(file, `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
const home = process.env.${variable} || ${JSON.stringify(usual)}
const told = args[0] === 'exec' ? 'asked' : args[0] === 'auth' || args[0] === 'login' ? args.join(' ') : args.includes('--version') ? 'version' : args[0] === 'debug' ? 'models' : args.includes('-p') || args[0] === 'app-server' ? 'chat' : 'terminal'
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ name: ${JSON.stringify(name)}, told, home, there: existsSync(home), url: process.env.OYAKATA_CLI_URL }) + '\\n')
const signedIn = join(home, 'signed-in')
if (told === 'version') { console.log(${JSON.stringify(name)} === 'claude' ? '2.1.333 (Claude Code)' : 'codex-cli 0.200.0'); process.exit(0) }
if (told === 'models') process.exit(0)
if (told === 'asked') { console.log('answered'); process.exit(0) }
if (told === 'auth status') { console.log(JSON.stringify({ loggedIn: existsSync(signedIn) })); process.exit(0) }
if (told === 'login status') { console.log(existsSync(signedIn) ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(0) }
if (told.startsWith('auth') || told === 'login') { writeFileSync(signedIn, ''); console.log('signed in'); process.exit(0) }
if (args[0] === 'app-server') {
  // Codex's usage, as its folder's account has it.
  const { createInterface } = await import('node:readline')
  const used = existsSync(join(home, 'used')) ? Number(readFileSync(join(home, 'used'), 'utf8')) : 0
  const results = existsSync(signedIn) ? { 1: {}, 2: { account: { type: 'chatgpt', planType: 'plus' } }, 3: { rateLimits: { primary: { usedPercent: used, windowDurationMins: 10080 } } } } : { 1: {}, 2: { account: null, requiresOpenaiAuth: true } }
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id } = JSON.parse(line)
    if (id) console.log(JSON.stringify(results[id] ? { id, result: results[id] } : { id, error: { code: -1, message: 'sign in' } }))
  }).on('close', () => process.exit(0))
  await new Promise(() => {})
}
if (told === 'terminal' && ${JSON.stringify(name)} === 'claude') {
  const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
  const script = /'([^']+)'/.exec(settings.statusLine?.command ?? '')?.[1]
  const endpoint = script ? /["'](http:[^"']+)["']/.exec((readFileSync(script, 'utf8') + (existsSync(script.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(script.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
  const used = existsSync(join(home, 'used')) ? Number(readFileSync(join(home, 'used'), 'utf8')) : 0
  const resets = Math.floor(Date.now() / 1000) + 3600
  if (endpoint) await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: 'x', model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, rate_limits: { five_hour: { used_percentage: used, resets_at: resets }, seven_day: { used_percentage: used, resets_at: resets } } }) })
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ name: 'claude', told: 'usage', home, endpoint: !!endpoint }) + '\\n')
}
console.log('stand-in ready')
setInterval(() => {}, 1000)
`)
  return `node "${file}"`
}
const ran = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const ranWith = (name, told, home) => ran().some((r) => r.name === name && r.told === told && r.home === home)
const commands = { claude: standIn('claude', 'CLAUDE_CONFIG_DIR', claudeUsual), codex: standIn('codex', 'CODEX_HOME', codexUsual) }
// By its own name on PATH, as `oyakata ask` runs it.
const bin = join(root, 'bin')
mkdirSync(bin)
if (process.platform === 'win32') writeFileSync(join(bin, 'codex.cmd'), `@${commands.codex} %*\r\n`)
else writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec ${commands.codex} "$@"\n`, { mode: 0o755 })
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
writeFileSync(join(claudeUsual, 'signed-in'), '')
writeFileSync(join(codexUsual, 'signed-in'), '')
writeFileSync(join(claudeUsual, 'used'), '21')
writeFileSync(join(codexUsual, 'used'), '12')

// A conversation had with the second account before, outside the app.
const past = '22222222-2222-4222-8222-222222222222'
const project = join(claudeSecond, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(project, { recursive: true })
writeFileSync(join(project, `${past}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u1', sessionId: past, cwd: work, gitBranch: 'main', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Asked with the second account' } }) + '\n')
writeFileSync(join(claudeSecond, 'used'), '87')

const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: shop, windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'First')

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_usual', vendor: 'claude', cwd: work, title: 'Usual', createdAt: 3 },
    { id: 's_hobby', vendor: 'shell', cwd: hobby, title: 'Hobby', createdAt: 1, archived: true },
    { id: 's_shop', vendor: 'shell', cwd: shop, title: 'Shop', createdAt: 2, archived: true },
    { id: 's_box', vendor: 'shell', cwd: 'ssh://box/srv/app', title: 'Box', createdAt: 0, archived: true },
    { id: 's_clerk', vendor: 'claude', cwd: clerk, title: 'Clerk', view: 'chat', chatOnly: true, createdAt: 0 },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_usual' } }],
  activeWorkbenchId: 'wb',
  settings: { commands, defaultSessionView: 'terminal' },
}))
writeFileSync(join(userData, 'bots.json'), JSON.stringify({ bots: [{ id: 'bot_clerk', name: 'Clerk', role: 'Keep notes.', folder: clerk, projects: [], vendor: 'claude', workbenchId: 'wb', homeSessionId: 's_clerk', limits: {}, createdAt: 1 }] }))
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const usage = () => (existsSync(join(userData, 'usage.json')) ? readFileSync(join(userData, 'usage.json'), 'utf8') : '')

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeUsual, CODEX_HOME: codexUsual, [pathKey]: `${bin}${delimiter}${process.env[pathKey] ?? ''}` },
})
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.waitForSelector('.pane .xterm')
  check('a session with no account runs with the usual folder', await until(() => ranWith('claude', 'usage', claudeUsual), 40_000), JSON.stringify(ran()))
  check('and the usage it says is kept', await until(() => /"(?:used|usedPercent|percent)[^"]*":\s*21\b/.test(usage())), usage())

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const newPage = page.locator('.new-page')
  await newPage.waitFor()
  check('with no account added, the page offers no choice of one', (await newPage.locator('.account-chip').count()) === 0)

  // Nor does the note of a message for several say one.
  await newPage.getByRole('radiogroup', { name: 'Folder' }).getByRole('radio', { name: /^shop/ }).click()
  await newPage.getByRole('button', { name: 'Also send to Codex', exact: true }).click()
  const several = newPage.locator('.composer-note', { hasText: 'Sends the same message to 2 agents.' })
  await several.waitFor()
  check('nor does sending to several name one', !/account|Claude:|Codex:/.test(await several.innerText()), await several.innerText())
  await newPage.getByRole('button', { name: 'Also send to Codex', exact: true }).click()
  await newPage.getByRole('radiogroup', { name: 'Folder' }).getByRole('radio', { name: /^work/ }).click()

  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  const addAccount = async (agent, name, folder) => {
    const row = modal.locator(`[data-setting="agent-${agent}"]`)
    const accounts = row.locator('.agent-accounts')
    if (!(await accounts.evaluate((d) => d.open))) await accounts.locator('summary').click()
    await accounts.getByLabel('Account name').fill(name)
    await accounts.getByLabel('Account folder').fill(folder)
    await accounts.getByRole('button', { name: 'Add account' }).click()
    return accounts
  }
  const claudeAccounts = await addAccount('claude', 'Second', 'not-a-full-path')
  check('a folder that is not a full path is refused, and said so', await until(async () => (await claudeAccounts.getByRole('alert').count()) === 1))
  await addAccount('claude', 'Second', '~/.claude')
  check("so is the usual account's own folder", await until(async () => (await claudeAccounts.getByRole('alert').count()) === 1) && (await claudeAccounts.locator('li').count()) === 0)
  await addAccount('claude', 'Second', claudeSecond)
  check('an account is listed with whether it is signed in', await until(async () => /Second[\s\S]*Not signed in/.test(await claudeAccounts.locator('li').innerText().catch(() => ''))), await claudeAccounts.innerText())
  const codexAccounts = await addAccount('codex', 'Other', codexSecond)
  check('its folder is made, as Codex needs', await until(() => existsSync(codexSecond)))
  check("and each agent's is listed with its own", await until(async () => /Other[\s\S]*Not signed in/.test(await codexAccounts.locator('li').innerText().catch(() => ''))), await codexAccounts.innerText())
  await claudeAccounts.scrollIntoViewIfNeeded()
  await captureWindow(app, join(shots, 'accounts-settings.png'))
  await page.keyboard.press('Escape')

  await newPage.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /Claude/ }).click()
  const chip = newPage.locator('.account-chip')
  check('the page now shows the usual account', await until(async () => (await chip.innerText().catch(() => '')).trim() === 'Default account'))
  await chip.click()
  await captureWindow(app, join(shots, 'accounts-menu.png'))
  await page.getByRole('menuitemradio', { name: /Second/ }).or(page.locator('.menu-item', { hasText: 'Second' })).first().click()
  const signIn = newPage.locator('.agent-next').getByRole('button', { name: 'Sign in', exact: true })
  check('choosing the other account asks for its sign-in', await until(async () => (await chip.innerText()).trim() === 'Second' && (await signIn.count()) === 1))
  const next = await newPage.locator('.agent-next').innerText()
  check('which names the account, and points to the button', /Sign in to Claude Code with the account Second\./.test(next) && !/auth login/.test(next), next)
  await signIn.click()
  const setupNote = page.locator('.setup-next:visible')
  check('the sign-in terminal names the account, on its tab and over it', await until(async () => (await page.locator('.pane [role="tab"]', { hasText: 'Sign in to Claude (Second)' }).count()) === 1 && /with the account Second/.test(await setupNote.innerText().catch(() => ''))), await setupNote.innerText().catch(() => 'no note'))
  const screen = async () => (await page.locator('.pane .xterm-rows:visible').first().innerText().catch(() => '')).replace(/\n/g, '').trimEnd()
  check('the sign-in is typed in a terminal, and Enter left to the person', await until(async () => (await screen()).endsWith('login')), await screen())
  await page.locator('.pane .xterm:visible').first().click()
  await page.keyboard.press('Enter')
  check("it signs in to that account's folder", await until(() => existsSync(join(claudeSecond, 'signed-in'))), JSON.stringify(ran().slice(-4)))

  await page.locator('.pane [role="tab"]', { hasText: 'New session' }).click()
  await newPage.locator('textarea').first().press('Enter')
  check("the session runs with that account's folder", await until(() => ranWith('claude', 'usage', claudeSecond), 40_000), JSON.stringify(ran().slice(-4)))
  const started = () => saved().sessions.find((s) => s.id !== 's_usual' && s.vendor === 'claude' && s.cwd === work)
  check('and keeps it', await until(() => started()?.account?.folder === claudeSecond), JSON.stringify(started()))
  check('its name is at the foot of its pane', await until(async () => (await page.locator('.pane-account:visible').innerText().catch(() => '')) === 'Second'))
  const bar = page.locator('footer.usage-bar')
  const part = async (vendor, account) => (await bar.locator(`.usage-vendor[data-vendor="${vendor}"]${account ? `[data-account="${account}"]` : ':not([data-account])'}`).innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  check('its usage is on the bar, with its name', await until(async () => /^Claude Second .*87%/.test(await part('claude', 'Second'))), await bar.innerText())
  check("beside the usual account's", /^Claude 5h 21% Week 21%$/.test(await part('claude')), await bar.innerText())
  const kept = () => JSON.parse(usage()).map((r) => `${r.vendor} ${r.account ?? ''} ${r.windows[0]?.usedPercent ?? r.state}`)
  check('and each is kept on its own, the usual first', kept().indexOf('claude  21') >= 0 && kept().indexOf(`claude ${claudeSecond} 87`) > kept().indexOf('claude  21'), usage())
  check("Codex's other account says it is not signed in, and the usual one its usage", await until(async () => /^Codex Other Not signed in$/.test(await part('codex', 'Other')) && /^Codex Week 12%$/.test(await part('codex'))), await bar.innerText())
  await captureWindow(app, join(shots, 'accounts-session.png'))

  const history = await page.evaluate(() => window.oyakata.pastConversations(50, true, ['claude']))
  check("the other account's past conversations are listed, as its own", history.conversations.some((c) => c.id === past && c.accountFolder === claudeSecond), JSON.stringify(history))

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  await newPage.waitFor()
  check('the next new session starts with the account last used', await until(async () => (await chip.innerText().catch(() => '')).trim() === 'Second'))
  await newPage.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name: /Codex/ }).click()
  check('another agent with its own', await until(async () => (await chip.innerText().catch(() => '')).trim() === 'Default account'))
  await chip.click()
  await page.locator('.menu-item', { hasText: 'Other' }).click()
  await newPage.locator('textarea').first().press('Enter')
  // Signed in by its own CLI, as a person does in a terminal.
  writeFileSync(join(codexSecond, 'signed-in'), '')
  writeFileSync(join(codexSecond, 'used'), '43')
  await new Promise((r) => setTimeout(r, 10_000))
  await bar.locator('.usage-summary').click()
  const panel = page.getByRole('dialog', { name: 'Usage' })
  await panel.getByRole('button', { name: 'Refresh' }).click()
  check('once signed in, a refresh reads its usage', await until(async () => /^Codex Other Week 43%$/.test(await part('codex', 'Other'))), await bar.innerText())
  check('the list has a card for each account', (await panel.locator('.usage-card-head').allInnerTexts()).filter((text) => /Second|Other/.test(text)).length === 2)
  await captureWindow(app, join(shots, 'accounts-usage.png'))
  await page.keyboard.press('Escape')
  check("a Codex session runs with its account's folder", await until(() => ranWith('codex', 'terminal', codexSecond), 40_000), JSON.stringify(ran().slice(-4)))

  // A question to another agent goes to the account last chosen for it in the project.
  const ask = (url, cwd) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ args: ['ask', '--agent', 'codex', 'How is it?'], cwd }) }).then((r) => r.json())
  const urlOf = (name, home) => ran().find((r) => r.name === name && r.told === 'terminal' && r.home === home)?.url
  const askedWith = () => ran().filter((r) => r.told === 'asked').map((r) => r.home)
  const fromClaude = await ask(urlOf('claude', claudeSecond), work)
  check("a question to Codex is asked with its account in the project", fromClaude.ok && fromClaude.message === 'answered' && askedWith().join() === codexSecond, `${JSON.stringify(fromClaude)} ${askedWith()}`)

  // Each project has the account last chosen there.
  const newIn = async (folder) => {
    await page.getByRole('button', { name: 'New session', exact: true }).click()
    await newPage.waitFor()
    await inFolder(folder)
  }
  const inFolder = (folder) => newPage.getByRole('radiogroup', { name: 'Folder' }).getByRole('radio', { name: new RegExp(`^${folder}`) }).click()
  const agent = (name) => newPage.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio', { name }).click()
  const says = (name) => until(async () => (await chip.innerText().catch(() => '')).trim() === name, 10_000)
  const seen = async () => (await chip.innerText().catch(() => 'no choice of one'))
  await newIn('hobby')
  await agent(/Claude/)
  check('a project with none chosen offers the one last used', await says('Second'), await seen())
  await chip.click()
  await page.locator('.menu-item', { hasText: 'Default account' }).click()
  await newPage.locator('textarea').first().press('Enter')
  // Started: the page's own draft is in that folder with no account too, and choosing another folder then takes it there.
  const inHobby = () => saved().sessions.find((s) => s.vendor === 'claude' && s.cwd === hobby && !s.draft)
  check('a session there runs with the one chosen', await until(() => inHobby() && !inHobby().account), JSON.stringify(inHobby()))
  await newIn('work')
  await agent(/Claude/)
  check('the first project still offers its own', await says('Second'), await seen())
  await inFolder('hobby')
  check('and the page follows the folder', await says('Default account'), await seen())
  await inFolder('work')
  check('both ways', await says('Second'), await seen())
  await inFolder('app')
  check('on another machine, which has its own, there is none to choose', await until(async () => (await chip.count()) === 0, 10_000), await seen())
  await inFolder('work')
  check('and back here it is offered again', await says('Second'), await seen())
  await inFolder('shop')
  await newPage.getByRole('button', { name: 'Also send to Codex', exact: true }).click()
  const note = newPage.locator('.composer-note', { hasText: 'Sends the same message to 2 agents.' })
  check('sent to several, the page says the account of each', await until(async () => /Claude: Default account · Codex: Other/.test(await note.innerText())), await note.innerText().catch(() => 'no note'))
  await captureWindow(app, join(shots, 'accounts-several.png'))
  // Left chosen, the page would still send to several later, with no account chip of its own.
  await newPage.getByRole('button', { name: 'Also send to Codex', exact: true, pressed: true }).click()
  check('left out again, the page has its choice of account back', await says('Default account'), await seen())

  // A scheduled task has its own, chosen before it is saved.
  await page.locator('.sidebar').getByRole('button', { name: 'Scheduled', exact: true }).click()
  await page.getByRole('button', { name: 'New task' }).click()
  const task = page.locator('.scheduled-edit')
  const taskAccount = task.getByRole('combobox', { name: 'Account', exact: true })
  const taskSays = (name) => until(async () => (await taskAccount.locator('option:checked').innerText()) === name, 10_000)
  const taskFolder = (folder) => task.getByRole('combobox', { name: 'Folder', exact: true }).selectOption(folder)
  await taskFolder(work)
  check("a new task has its project's account", await taskSays('Second'))
  await taskFolder(hobby)
  check('and follows its folder', await taskSays('Default account'))
  await taskFolder(work)
  await taskSays('Second')
  await task.getByLabel('Name', { exact: true }).fill('Nightly')
  await task.getByLabel('What to do').fill('Look at it')
  await task.getByRole('combobox', { name: 'How often' }).selectOption('manual')
  await captureWindow(app, join(shots, 'accounts-task.png'))
  await task.getByRole('button', { name: 'Save', exact: true }).click()
  const tasks = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).tasks
  check('it is saved with it', await until(() => tasks()[0]?.account?.folder === claudeSecond))
  await task.getByRole('button', { name: 'Run now' }).click()
  const nightly = () => saved().sessions.find((s) => s.title === 'Nightly')
  check('and its run uses it', await until(() => nightly()?.account?.folder === claudeSecond, 40_000), JSON.stringify(nightly()))
  await taskFolder(hobby)
  check('a saved task keeps its account in another folder', await taskSays('Second'))
  const taskAgent = task.getByRole('combobox', { name: 'Agent', exact: true })
  await taskAgent.selectOption({ label: 'Codex' })
  check("another agent brings its project's", await taskSays('Default account'))
  await taskAgent.selectOption({ label: 'Claude' })
  check('back at its own agent, a saved task has its account again', await taskSays('Second'))
  await taskAgent.selectOption({ label: 'Clerk' })
  check('a bot has its own, so there is none to choose', await until(async () => (await taskAccount.count()) === 0))
  await taskAgent.selectOption({ label: 'Claude' })
  check("and from a bot back to the bot's own agent the account is there again", await taskSays('Second'))

  // A bot has no choice of one, so its conversation says which it has; History says one that is not the usual.
  await page.locator('.sidebar').getByRole('button', { name: /^Clerk/ }).first().click()
  check("a bot's conversation says it has the usual account", await until(async () => (await page.locator('.pane-account:visible').allInnerTexts()).includes('Default account')))
  if (!(await page.locator('.right-side').count())) await page.locator('.side-toggle').click()
  await page.locator('.right-side').getByRole('tab', { name: 'History' }).click()
  await page.locator('.right-side').getByRole('radio', { name: 'All', exact: true }).click()
  const pastRow = page.locator('.history-row', { hasText: 'Asked with the second account' })
  check('a past conversation of the other account names it', await until(async () => /^work · main · Second/.test(await pastRow.locator('.history-meta').innerText().catch(() => ''))), await page.locator('.right-side').innerText())

  // Taken off the list, it leaves the bar; what it said is kept while a session still has it.
  await page.getByRole('button', { name: 'Settings' }).click()
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  for (const name of ['Second', 'Other']) await modal.getByRole('button', { name: `Remove ${name}` }).click()
  await page.keyboard.press('Escape')
  check('an account taken off the list leaves the bar', await until(async () => (await bar.locator('.usage-vendor[data-account]').count()) === 0 && /21%/.test(await part('claude'))), await bar.innerText())

  // An account's own row in the settings signs in to it, in a terminal run with its folder.
  // A letter that turns the text around it is shown by its code on the tab.
  for (const [agent, label, told, folder, name, shown] of [['claude', 'Claude', 'auth login', join(root, 'claude-spare'), 'Spa\u202Ere', 'Spa<U+202E>re'], ['codex', 'Codex', 'login', join(root, 'codex-spare'), 'Spare', 'Spare']]) {
    await page.getByRole('button', { name: 'Settings' }).click()
    await modal.getByRole('button', { name: 'Agents', exact: true }).click()
    await addAccount(agent, name, folder)
    if (agent === 'codex') {
      await page.keyboard.press('Escape')
      await newPage.locator('textarea').first().fill('Words for the other one')
      await page.getByRole('button', { name: 'Settings' }).click()
      await modal.getByRole('button', { name: 'Agents', exact: true }).click()
    }
    await modal.locator(`[data-setting="agent-${agent}"]`).getByRole('button', { name: /^Sign in: / }).click()
    const terminal = page.locator('.pane', { has: page.locator('.setup-next') }).locator('.xterm-rows:visible').first()
    const typed = async () => (await terminal.innerText().catch(() => '')).replace(/\n/g, '').trimEnd()
    check(`${label}: the row's Sign in closes the settings and types the sign-in`, await until(async () => (await modal.count()) === 0 && (await typed()).endsWith('login')), await typed())
    check(`${label}: its terminal names the account`, (await page.locator('.pane [role="tab"]', { hasText: `Sign in to ${label} (${shown})` }).count()) === 1)
    await page.locator('.pane', { has: page.locator('.setup-next') }).locator('.xterm:visible').first().click()
    await page.keyboard.press('Enter')
    check(`${label}: it signs in to that account's folder`, await until(() => ranWith(agent, told, folder)), JSON.stringify(ran().slice(-4)))
    await page.locator('.setup-next:visible').getByRole('button', { name: 'Back to New session' }).click()
    check(`${label}: back on the New session page with that account`, await until(async () => (await chip.innerText().catch(() => '')).trim() === name), await chip.innerText().catch(() => 'no chip'))
    const shell = () => saved().sessions.find((s) => s.agentAccount?.account.folder === folder)
    check(`${label}: the terminal is saved with its account`, await until(() => shell()?.agentAccount.vendor === agent), JSON.stringify(shell()))
    if (agent === 'codex') {
      const pages = () => saved().sessions.filter((s) => s.draft).map((s) => `${s.vendor} ${s.account?.folder ?? ''}`)
      check('a page with words on it keeps its agent and account, and another is opened', await until(() => pages().includes(`claude ${join(root, 'claude-spare')}`) && pages().includes(`codex ${folder}`)), pages().join(', '))
      check('and its words', await until(async () => Object.values(await page.evaluate(() => JSON.parse(localStorage.getItem('oyakata.newSessionTexts') ?? '{}'))).includes('Words for the other one')))
    }
  }
} catch (error) {
  failed++
  console.error(error)
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
