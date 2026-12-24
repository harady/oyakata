// End-to-end check that a new worktree in a repository nobody trusted yet is made only once the person
// says they trust it. The page asks as
// a chat does; the command, with nobody to ask, makes none and says why. Nothing is asked twice, nor in
// a repository the app has a session's worktree of already. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e worktree-trust
//
// The repository is made for the test, and its hooks and filters only write a line to a file.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = realpathSync(tempFolder())

/** A repository whose hooks and filters write to a file, which says what has run in it. */
const repository = (name) => {
  const root = join(userData, name)
  const log = join(userData, `${name}.log`)
  mkdirSync(root)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(root, '.gitattributes'), '*.txt filter=mark\n')
  writeFileSync(join(root, 'a.txt'), 'a\n')
  git('add', '.')
  git('commit', '-q', '-m', 'First')
  git('branch', 'topic')
  const to = log.replace(/\\/g, '/')
  mkdirSync(join(root, '.git', 'hooks'), { recursive: true })
  writeFileSync(join(root, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\necho hook >> "${to}"\n`, { mode: 0o755 })
  git('config', 'filter.mark.smudge', `echo filter >> '${to}'; cat`)
  return { root, git, ran: () => (existsSync(log) ? readFileSync(log, 'utf8') : ''), trees: () => git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length }
}
const asked = repository('asked')
const typed = repository('typed')
const known = repository('known')
// A project's other folder: one folder of this repository is trusted, the repository is not.
const partly = repository('partly')
const inner = join(partly.root, 'inner')
mkdirSync(inner)
const [byClaude, byCodex, refused] = ['by-claude', 'by-codex', 'refused'].map(repository)
const shell = join(userData, 'shell.mjs')
writeFileSync(shell, "process.stdout.write('Ready\\r\\n> ')\nprocess.stdin.resume()\n")
// Stands in for Claude Code, which can be given a project's other folders.
const agent = join(userData, 'agent.mjs')
writeFileSync(agent, "if (process.argv.includes('--version')) { console.log('2.1.355 (Claude Code)'); process.exit(0) }\nprocess.stdin.resume()\nsetInterval(() => {}, 1000)\n")
const stateFile = join(userData, 'state.json')
const old = join(known.root, '.claude', 'worktrees', 'old')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_asked', vendor: 'shell', cwd: asked.root, title: 'Asked', createdAt: 1 },
    { id: 's_typed', vendor: 'shell', cwd: typed.root, title: 'Typed', createdAt: 2 },
    // In a worktree that came with the repository: the app did not make it, so it does not count as trust.
    { id: 's_came', vendor: 'shell', cwd: join(typed.root, 'came'), title: 'Came with it', createdAt: 4, existingWorktree: { root: typed.root, path: join(typed.root, 'came'), branch: 'worktree-came' } },
    { id: 's_known', vendor: 'shell', cwd: old, title: 'Known', createdAt: 3, worktree: { root: known.root, path: old, branch: 'worktree-old' } },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_typed' } }],
  activeWorkbenchId: 'wb',
  settings: { defaultVendor: 'shell', trustedFolders: [inner], commands: { claude: `node "${agent}"` }, repositoryPreferences: [{ folder: asked.root, folders: [inner] }] },
}))
const saved = () => JSON.parse(readFileSync(stateFile, 'utf8'))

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

  // From the command, typed in a session's own shell.
  const pane = page.locator('.pane').first()
  await pane.locator('.xterm').click()
  await page.waitForTimeout(3000)
  await page.keyboard.type('oyakata session new --agent shell --worktree new --name "Typed one"')
  await page.keyboard.press('Enter')
  check('the command makes none, and says which repository to trust', await until(async () => /typed:Thisfolderisnottrustedyet/.test((await pane.locator('.xterm-rows').innerText()).replace(/\s/g, '')), 40_000), (await pane.locator('.xterm-rows').innerText()).slice(-300))
  check('and nothing of the repository ran', typed.ran() === '' && typed.trees() === 1 && !saved().sessions.some((s) => s.title === 'Typed one'), typed.ran())

  // From the New session page, by its buttons.
  const open = async () => {
    await page.locator('.sidebar .project-head', { hasText: 'asked' }).hover()
    await page.getByRole('button', { name: 'New session in asked', exact: true }).click()
    await page.locator('.new-page .worktree-chip').click()
    await page.getByRole('menu', { name: 'Worktree', exact: true }).getByRole('menuitemradio', { name: /^New worktree/ }).click()
    await page.keyboard.press('Escape')
  }
  await open()
  const words = page.getByRole('textbox', { name: 'Command to run' })
  await words.fill('echo made-it')
  await page.locator('.new-page .start').click()
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('the page asks first, naming the repository', await until(async () => (await card.innerText()).includes(asked.root)), await page.locator('.new-page').innerText().catch(() => 'no page'))
  await page.waitForTimeout(1000)
  check('nothing is made or run while it asks', asked.ran() === '' && asked.trees() === 1, asked.ran())
  check('what was written stays, and it is not called a failure', (await words.inputValue()) === 'echo made-it' && !(await page.locator('body').innerText()).includes('Worktree creation failed') && (await page.locator('.new-page').getByRole('alert').count()) === 0)
  await captureWindow(app, join(shotsDir, 'worktree-trust.png'))
  await card.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted, the worktree is made and the session starts in it', await until(() => asked.trees() === 2 && saved().sessions.some((s) => s.worktree?.root === asked.root), 40_000), JSON.stringify(saved().sessions))
  check('the repository’s own hooks and filters run as git runs them', /hook/.test(asked.ran()) && /filter/.test(asked.ran()), asked.ran())
  check('it is kept as trusted', await until(() => saved().settings.trustedFolders?.includes(asked.root)), JSON.stringify(saved().settings.trustedFolders))

  // Each kind of start goes through the same question, and a repository known already through none.
  const make = (folder, options) => page.evaluate(({ folder, options }) => window.oyakata.createWorktree(folder, options), { folder, options })
  const onBranch = await make(typed.root, { branch: 'topic' })
  const pullRequest = await make(typed.root, { pullRequest: '#1' })
  check('on a branch that is there, or a pull request’s, it is asked too', [onBranch, pullRequest].every((r) => !r.ok && r.trust === typed.root) && typed.ran() === '', JSON.stringify([onBranch, pullRequest]))
  const other = await make(typed.root, { trusted: asked.root })
  check('trusting one repository is not trusting another', !other.ok && other.trust === typed.root, JSON.stringify(other))
  const again = await make(asked.root, {})
  const had = await make(known.root, {})
  check('one trusted, or with a session’s worktree already, is not asked about', again.ok && had.ok, JSON.stringify([again, had]))

  // Trusted in an agent's own terminal before: a task that ran there goes on.
  for (const home of ['claude-home', 'codex-home']) mkdirSync(join(userData, home), { recursive: true })
  const claudeRecord = join(userData, 'claude-home', '.claude.json')
  const kept = existsSync(claudeRecord) ? JSON.parse(readFileSync(claudeRecord, 'utf8')) : {}
  writeFileSync(claudeRecord, JSON.stringify({ ...kept, projects: { ...kept.projects, [byClaude.root.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }))
  writeFileSync(join(userData, 'codex-home', 'config.toml'), `[projects.'${byCodex.root}']\ntrust_level = "trusted"\n[projects.'${refused.root}']\ntrust_level = "untrusted"\n`)
  const inAgents = [await make(byClaude.root, {}), await make(byCodex.root, {})]
  check('one trusted in Claude Code or Codex is not asked about', inAgents.every((r) => r.ok), JSON.stringify(inAgents))
  const notTrusted = await make(refused.root, {})
  check('one Codex was told not to trust is', !notTrusted.ok && notTrusted.trust === refused.root && refused.ran() === '' && refused.trees() === 1, JSON.stringify(notTrusted))

  // Another folder of the project: its repository has to be trusted as a whole.
  const together = await page.evaluate(({ folder, others }) => window.oyakata.worktreesTogether(folder, others), { folder: asked.root, others: [inner] })
  const withOther = await make(asked.root, { others: [inner] })
  check('with only a folder in it trusted, a project’s other repository gets no worktree', withOther.ok && !withOther.others?.length && partly.trees() === 1 && partly.ran() === '', JSON.stringify(withOther) + partly.ran())
  check('and it is said which, before and after', together.untrusted.join() === partly.root && withOther.untrusted?.join() === partly.root, JSON.stringify([together, withOther]))
  await pane.locator('.xterm').click()
  await page.keyboard.type(`oyakata session new --agent claude --cwd "${asked.root}" --worktree new --view terminal --name "With other"`)
  await page.keyboard.press('Enter')
  const spaceless = (text) => text.replace(/\s/g, '')
  check('the command says it too', await until(async () => spaceless(await pane.locator('.xterm-rows').innerText()).includes(spaceless(`no worktree in ${partly.root}, which the person has not trusted yet`)), 40_000), (await pane.locator('.xterm-rows').innerText()).slice(-600))
  await page.locator('.sidebar .session', { hasText: 'With other' }).first().click()
  const told = page.getByRole('status').filter({ hasText: `Not trusted yet, so no worktree: ${partly.root}.` })
  check('and the session it started', await until(() => told.first().isVisible()), await page.locator('.pane').first().innerText())
  await captureWindow(app, join(shotsDir, 'worktree-trust-other.png'))
  await told.first().getByRole('button', { name: 'Close' }).click()
  check('until it is closed', await until(async () => (await told.count()) === 0))
  await page.locator('.sidebar .project-head', { hasText: 'asked' }).hover()
  await page.getByRole('button', { name: 'New session in asked', exact: true }).click()
  await page.locator('.new-page').getByRole('radio', { name: /Claude/ }).first().click()
  if ((await page.locator('.new-other-folders').innerText()).includes('These are changed where they are')) {
    await page.locator('.new-page .worktree-chip').click()
    await page.getByRole('menu', { name: 'Worktree', exact: true }).getByRole('menuitemradio', { name: /^New worktree/ }).click()
    await page.keyboard.press('Escape')
  }
  check('the New session page says it before the start', await until(async () => (await page.locator('.new-other-folders').innerText()).includes(`Not trusted yet, so no worktree: ${partly.root}.`)), await page.locator('.new-page').innerText())
  await captureWindow(app, join(shotsDir, 'worktree-trust-other-page.png'))
  check('still nothing of that repository ran', partly.trees() === 1 && partly.ran() === '', partly.ran())
} finally {
  if (!(await closeApp(app, 'the worktrees'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)
