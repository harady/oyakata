// End-to-end check that a terminal of an agent Oyakata asks about the folder for starts only once the
// person says they trust it: from the New session page, from a command, and when a session is started
// again. Other agents, and a shell, start as before. On Windows, a scheduled task that
// runs a command unseen is saved only then too. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e terminal-trust

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = realpathSync(tempFolder())
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const [paged, before, typed, another, tasked, home, treed, told, added] = ['paged', 'before', 'typed', 'another', 'tasked', 'home', 'treed', 'told', 'added'].map(folder)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: treed, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'First')
const trees = () => git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length
const log = join(userData, 'agents.log')
const where = join(userData, 'where.json')
const standIn = join(userData, 'agent.mjs')
writeFileSync(standIn, `import { appendFileSync, writeFileSync } from 'node:fs'
if (process.argv[3] === 'auth') process.exit(1)
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const note = (what) => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ agent: process.argv[2], cwd: process.cwd(), trust: process.env.JUNIE_TRUST_PROJECT, ...what }) + '\\n')
note({ started: true })
if (process.argv[2] === 'after') process.exit(0)
// Where the app's command answers this session, for the test to ask there as it.
if (process.argv[2] === 'claude' && process.env.OYAKATA_CLI_URL) writeFileSync(${JSON.stringify(where)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdout.write('Ready\\r\\n> ')
let said = ''
process.stdin.setRawMode?.(true)
process.stdin.on('data', (data) => {
  said += data
  if (/[\\r\\n]/.test(said)) { note({ said }); if (said.includes('that is all')) process.exit(0); said = '' }
})
`)
const heard = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const starts = (cwd) => heard().filter((h) => h.started && h.cwd === cwd).length
const stateFile = join(userData, 'state.json')
const tasksFile = join(userData, 'scheduled-tasks.json')
const old = { id: 'old', name: 'From before', enabled: true, schedule: { kind: 'manual' }, vendor: 'shell', background: true, cwd: tasked, prompt: 'echo from-before', createdAt: 1 }
writeFileSync(tasksFile, JSON.stringify({ tasks: [old], runs: {} }))
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_shell', vendor: 'shell', cwd: home, title: 'Shell', createdAt: 1 },
    { id: 's_paged', vendor: 'shell', cwd: paged, title: 'Paged', createdAt: 2 },
    { id: 's_another', vendor: 'shell', cwd: another, title: 'Another', createdAt: 3 },
    { id: 's_told', vendor: 'shell', cwd: told, title: 'Told', createdAt: 7 },
    { id: 's_added', vendor: 'shell', cwd: added, title: 'Added', createdAt: 8 },
    { id: 's_treed', vendor: 'shell', cwd: treed, title: 'Treed', createdAt: 5 },
    { id: 's_never', vendor: 'claude', cwd: home, title: 'Never asks', createdAt: 6, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' },
    { id: 's_before', vendor: 'goose', cwd: before, title: 'Before', createdAt: 4 },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb',
  settings: {
    customAgents: [{ id: 'custom-mine', label: 'Mine', command: `node "${standIn}" mine` }],
    commands: Object.fromEntries(['opencode', 'goose', 'gemini', 'claude', 'junie'].map((v) => [v, `node "${standIn}" ${v}`])),
    sessionViews: { opencode: 'terminal', goose: 'terminal', gemini: 'terminal', claude: 'terminal', junie: 'terminal' },
  },
}))
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const tasks = () => JSON.parse(readFileSync(tasksFile, 'utf8'))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}

// This check asks the question itself: the blanket answer other checks give is taken away.
const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home') }
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  const trust = card.getByRole('button', { name: 'Trust this folder' })
  const row = (title) => page.locator('.sidebar .session', { hasText: title }).first()
  const open = async (project, agent) => {
    await page.locator('.sidebar .project-head', { hasText: project }).hover()
    await page.getByRole('button', { name: `New session in ${project}`, exact: true }).click()
    const choice = page.locator('.new-page').getByRole('radio', { name: agent }).first()
    const more = page.locator('.new-page').getByRole('button', { name: /More agents|Show all/ }).first()
    // One of them is there once the page is drawn.
    await choice.or(more).first().waitFor()
    if (!(await choice.isVisible())) await more.click()
    await choice.click()
  }

  // From the New session page.
  await open('paged', /OpenCode/)
  const words = page.locator('.new-page textarea').first()
  await words.fill('look around')
  await page.locator('.new-page .start').click()
  check('the page asks first, naming the folder', await until(async () => (await card.innerText()).includes(paged)), await page.locator('.new-page').innerText().catch(() => 'no page'))
  await page.waitForTimeout(1500)
  check('nothing starts while it asks, and what was written stays', starts(paged) === 0 && (await words.inputValue()) === 'look around')
  await captureWindow(app, join(shotsDir, 'terminal-trust.png'))
  await page.locator('.new-page').getByRole('radio', { name: /Gemini/ }).first().click()
  check('it is not asked for another agent', await until(async () => (await card.count()) === 0))
  await page.locator('.new-page').getByRole('radio', { name: /OpenCode/ }).first().click()
  await trust.click()
  check('trusted, it starts there, once', await until(() => starts(paged) === 1, 40_000), JSON.stringify(heard()))
  check('with what was written', await until(() => heard().some((h) => h.cwd === paged && h.said?.includes('look around')), 40_000), JSON.stringify(heard()))
  check('it is kept as trusted', await until(() => saved().settings.trustedFolders?.includes(paged)), JSON.stringify(saved().settings.trustedFolders))
  await open('paged', /OpenCode/)
  await page.locator('.new-page .start').click()
  check('the next one in that folder is not asked about', await until(() => starts(paged) === 2, 40_000) && (await card.count()) === 0, JSON.stringify(heard()))
  await open('another', /Gemini/)
  await page.locator('.new-page .start').click()
  check('another agent starts as before', await until(() => starts(another) === 1, 40_000) && (await card.count()) === 0, JSON.stringify(heard()))

  // In a new worktree: its repository is asked about once, before the worktree is made.
  await open('treed', /OpenCode/)
  await page.locator('.new-page .worktree-chip').click()
  await page.getByRole('menu', { name: 'Worktree', exact: true }).getByRole('menuitemradio', { name: /^New worktree/ }).click()
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  check('with a new worktree, it asks about the repository before making one', await until(async () => (await card.innerText()).includes(treed)) && trees() === 1, await page.locator('.new-page').innerText().catch(() => 'no page'))
  await trust.click()
  check('and asks nothing more', await until(() => trees() === 2 && heard().some((h) => h.started && h.agent === 'opencode' && ![paged, treed].includes(h.cwd)), 40_000) && (await card.count()) === 0, JSON.stringify(heard()))

  // A session there already, and one started by a command: their panes ask.
  await row('Before').click()
  check('a session started again asks in its pane', await until(async () => (await card.innerText()).includes(before)), await page.locator('.pane').first().innerText())
  await captureWindow(app, join(shotsDir, 'terminal-trust-pane.png'))
  check('and has not started', starts(before) === 0)
  await trust.click()
  check('until the folder is trusted', await until(() => starts(before) === 1, 40_000) && await until(async () => (await card.count()) === 0), JSON.stringify(heard()))
  await row('Shell').click()
  await page.locator('.pane').first().locator('.xterm').click()
  await page.waitForTimeout(2000)
  await page.keyboard.type(`oyakata session new --agent opencode --cwd "${typed}" --name "By command"`)
  await page.keyboard.press('Enter')
  check('one started by a command is listed', await until(() => row('By command').isVisible(), 40_000), await page.locator('.pane').first().innerText())
  await row('By command').click()
  check('and asks in its pane too', await until(async () => (await card.innerText()).includes(typed)) && starts(typed) === 0, await page.locator('.pane').first().innerText())
  await trust.click()
  check('then starts', await until(() => starts(typed) === 1, 40_000), JSON.stringify(heard()))

  // One the person added: asked about as well.
  await open('added', /Mine/)
  await page.locator('.new-page .start').click()
  check('an agent the person added is asked about', await until(async () => (await card.innerText()).includes(added)) && starts(added) === 0, await page.locator('.new-page').innerText().catch(() => 'no page'))
  await trust.click()
  check('and starts once the folder is trusted', await until(() => starts(added) === 1, 40_000), JSON.stringify(heard()))

  // Junie asks about the folder itself: answered here, it is told so, and nothing else is.
  await open('told', /Junie/)
  await page.locator('.new-page .start').click()
  check('Junie is asked about with all it reads there', await until(async () => (await card.innerText()).includes('read the instructions in this folder')) && starts(told) === 0, await card.innerText().catch(() => 'no question'))
  await trust.click()
  check('trusted, Junie is told so', await until(() => heard().some((h) => h.started && h.cwd === told && h.trust === 'true'), 40_000), JSON.stringify(heard()))
  const pane = page.locator('.pane').first()
  await until(async () => (await pane.innerText()).includes('Ready'))
  await pane.locator('.xterm').click()
  await page.keyboard.type('that is all')
  await page.keyboard.press('Enter')
  await until(() => heard().some((h) => h.cwd === told && h.said))
  await page.waitForTimeout(3000)
  await page.keyboard.type(`node "${standIn}" after`)
  await page.keyboard.press('Enter')
  check('the shell left after it is not', await until(() => heard().some((h) => h.agent === 'after')) && heard().every((h) => h.agent === 'junie' || h.trust === undefined), JSON.stringify(heard()))

  // A task that runs a command unseen. Asked about on Windows only.
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('old'))
  check('a task from before runs as it did', await until(() => tasks().runs.old?.at(-1)?.status === 'completed'), JSON.stringify(tasks().runs))
  const task = (over) => ({ id: 'x', name: 'X', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: tasked, prompt: 'echo x', createdAt: 1, ...over })
  const asks = (over) => page.evaluate((t) => window.oyakata.scheduledTaskTrust(t), task(over))
  const said = [await asks({ background: true }), await asks({ precheck: 'exit 0' }), await asks({}), await asks({ background: true, cwd: paged })]
  const there = process.platform === 'win32' ? tasked : null
  check('a command in the background or a check is asked about, and nothing else', JSON.stringify(said) === JSON.stringify([there, there, null, null]), JSON.stringify(said))
  if (process.platform === 'win32') {
    await row('Never asks').click()
    check('the session giving the command runs', await until(() => existsSync(where), 40_000))
    const { url, session } = JSON.parse(readFileSync(where, 'utf8'))
    const add = async (name, ...more) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, cwd: home, args: ['schedule', 'add', '--name', name, '--agent', 'shell', '--hourly', '0', '--prompt', 'echo x', ...more] }) })).json()
    const refused = await add('Added', '--cwd', tasked, '--precheck', 'exit 0')
    check('a command does not add one with a check there, and says why', !refused.ok && refused.message.includes(`${tasked} is not trusted yet`) && tasks().tasks.length === 1, JSON.stringify(refused))
    const added = await add('Added', '--cwd', paged, '--precheck', 'exit 0')
    check('in a trusted folder it does', added.ok && tasks().tasks.length === 2, JSON.stringify(added))

    await page.getByRole('button', { name: 'Scheduled', exact: true }).first().click()
    const form = page.locator('.scheduled-edit')
    await page.locator('.scheduled-list').getByText('From before').first().click()
    await form.getByLabel('Name', { exact: true }).fill('Renamed')
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    check('saving one on the page asks first', await until(async () => (await card.innerText()).includes(tasked)) && tasks().tasks[0].name === 'From before', await form.innerText())
    await captureWindow(app, join(shotsDir, 'terminal-trust-task.png'))
    await card.getByRole('button', { name: 'Cancel' }).click()
    check('Cancel saves nothing', await until(async () => (await card.count()) === 0) && tasks().tasks[0].name === 'From before')
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    await card.getByRole('button', { name: 'Trust and save' }).click()
    check('trusted, it is saved', await until(() => tasks().tasks[0].name === 'Renamed') && await until(() => saved().settings.trustedFolders?.includes(tasked)), JSON.stringify(tasks().tasks))
    await form.getByLabel('Name', { exact: true }).fill('Again')
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    check('and is not asked about again', await until(() => tasks().tasks[0].name === 'Again') && (await card.count()) === 0)
  }
} finally {
  if (!(await closeApp(app, 'the terminals'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)
