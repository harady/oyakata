// "Generate with AI" in the commit dialog asks the session's own agent, Claude Code or Codex, for the
// message. Both are stand-ins here: each answers the way its CLI does (Claude Code on its output,
// Codex in the file it is told to write its last message to) and notes how it was asked, and with the
// folder of which account.
import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const repo = join(userData, 'work')
const asked = join(userData, 'asked.jsonl')
const agent = join(userData, 'agent.mjs')
const second = join(userData, 'second')
mkdirSync(second)
const git = (args) => {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(result.stderr || String(result.error))
  return result.stdout.trim()
}
mkdirSync(repo)
git(['init', '-qb', 'main'])
git(['config', 'user.name', 'Test Developer'])
git(['config', 'user.email', 'test@example.com'])
git(['config', 'commit.gpgsign', 'false'])
writeFileSync(join(repo, 'notes.txt'), 'before\n')
git(['add', 'notes.txt'])
git(['commit', '-qm', 'Base'])
writeFileSync(join(repo, 'notes.txt'), 'the staged change\n')
git(['add', 'notes.txt'])

// Asked for a draft, it answers and ends; started as a session, it waits.
writeFileSync(agent, `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const codex = args[0] === 'exec'
if (!codex && !args.includes('-p')) setInterval(() => {}, 1000)
else {
  const input = readFileSync(0, 'utf8')
  appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ args, input, home: codex ? process.env.CODEX_HOME : process.env.CLAUDE_CONFIG_DIR }) + '\\n')
  if (existsSync(${JSON.stringify(join(second, 'signed-out'))})) {
    console.log('Not logged in · Please run /login')
    process.exit(1)
  }
  const text = (codex ? 'Draft by Codex' : 'Draft by Claude Code') + '\\n\\nWritten from the staged change.'
  if (codex) {
    process.stderr.write('codex: working on it\\n')
    process.stdout.write('progress that is not the answer\\n')
    writeFileSync(args[args.indexOf('--output-last-message') + 1], text)
  } else process.stdout.write(text + '\\n')
}
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: repo, title: 'Codex work', createdAt: 1 },
    { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Claude work', createdAt: 2, account: { name: 'Second', folder: second } },
    { id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell work', createdAt: 3 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex', tabs: ['s_codex', 's_claude', 's_shell'] } }],
  activeWorkbenchId: 'wb_main',
  // Double quotes: on Windows a draft's command line goes through cmd.exe.
  settings: { accounts: { claude: [{ name: 'Second', folder: second }] }, commands: { claude: `node "${agent}"`, codex: `node "${agent}"` } },
}))

// GitHub is a stand-in, for the draft of a pull request.
const pulls = join(userData, 'pulls.json')
const github = join(userData, 'create.json')
writeFileSync(pulls, '[]')
writeFileSync(github, '{}')

// Nobody trusted the folder yet: this check answers for itself what the others are given for all folders.
const { OYAKATA_TRUST_ALL_FOLDERS: _, ...environment } = process.env
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...environment, CODEX_HOME: userData, CLAUDE_CONFIG_DIR: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData,
  OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_CREATE_PR: github,
} })
let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : ` (${detail})`))
}
const askedFor = () => existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []

try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor()
  await page.keyboard.press(command('Control+Shift+D'))
  const sidebar = page.getByRole('complementary', { name: 'Files, changes and history' })
  const dialog = page.getByRole('dialog', { name: 'Commit staged changes' })
  const message = dialog.getByRole('textbox', { name: 'Commit message' })
  const refused = async (agentName) => {
    await sidebar.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
    await dialog.getByText('notes.txt', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Generate with AI' }).click()
    const said = await dialog.getByRole('alert').first().innerText({ timeout: 15_000 }).catch(() => '')
    check(`in a folder not trusted yet, ${agentName} is not run for a draft, and why is said`,
      said.includes('This folder is not trusted yet.') && askedFor().length === asksBefore, `${said} ${askedFor().length}`)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
  const draft = async () => {
    await sidebar.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
    await dialog.getByText('notes.txt', { exact: true }).waitFor()
    // The box keeps the words it had when the dialog was closed: the draft is the words that take their place.
    const before = await message.inputValue()
    await dialog.getByRole('button', { name: 'Generate with AI' }).click()
    for (const end = Date.now() + 30_000; Date.now() < end; await page.waitForTimeout(50)) {
      const now = await message.inputValue()
      if (now !== before && now.startsWith('Draft by')) break
    }
    const value = await message.inputValue()
    const alert = dialog.getByRole('alert')
    if (!value.startsWith('Draft by') && await alert.count()) console.log('the dialog said: ' + await alert.first().innerText())
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    return value
  }

  let asksBefore = 0
  await refused('Codex')
  // Each agent's own record says it is trusted from here on.
  writeFileSync(join(userData, 'config.toml'), `[projects.'${repo}']\ntrust_level = "trusted"\n`)
  const fromCodex = await draft()
  check('in a Codex session, the draft is Codex\'s last message, not what it printed on the way', fromCodex === 'Draft by Codex\n\nWritten from the staged change.', JSON.stringify(fromCodex))
  const codexRun = askedFor().find((r) => r.args[0] === 'exec')
  check('Codex is asked once, in its read-only sandbox, keeping no session', !!codexRun &&
    ['--ephemeral', '--sandbox', 'read-only', '--output-last-message', '-'].every((a) => codexRun.args.includes(a)), JSON.stringify(codexRun?.args))
  check('a session with no account chosen has the usual one asked', codexRun?.home === userData, codexRun?.home)
  check('the staged change is given as its input, not on its command line', !!codexRun && codexRun.input.includes('the staged change') &&
    !codexRun.args.some((a) => a.includes('the staged change')))
  const leftOver = existsSync(codexRun?.args[codexRun.args.indexOf('--output-last-message') + 1] ?? '')
  check('the file Codex wrote its answer to is removed', !leftOver)

  await page.locator('.pane .tab-title', { hasText: /^Claude work$/ }).click()
  asksBefore = askedFor().length
  await refused('Claude Code')
  writeFileSync(join(second, '.claude.json'), JSON.stringify({ projects: { [repo.split('\\').join('/')]: { hasTrustDialogAccepted: true } } }))
  const fromClaude = await draft()
  check('in a Claude Code session, the draft is Claude Code\'s answer', fromClaude === 'Draft by Claude Code\n\nWritten from the staged change.', JSON.stringify(fromClaude))
  const claudeRun = askedFor().find((r) => r.args.includes('-p'))
  check("a session's own account is asked for its draft", claudeRun?.home === second, claudeRun?.home)
  check('Claude Code is asked with no tools', !!claudeRun && claudeRun.args.includes('--tools'), JSON.stringify(claudeRun?.args))
  // The words of the last draft were still in the box, kept while the dialog was closed: written over only once the person says so.
  const asks = () => page.evaluate(() => globalThis.oyakataTestDialogs ?? [])
  check('a draft over words in the box asks first', (await asks()).some((q) => q.startsWith('Replace the message you wrote')), JSON.stringify(await asks()))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Replace the message you wrote' })
  const beforeNo = askedFor().length
  await sidebar.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
  await dialog.getByText('notes.txt', { exact: true }).waitFor()
  await message.fill('My own words')
  await dialog.getByRole('button', { name: 'Generate with AI' }).click()
  await page.waitForTimeout(1000)
  check('and said no to, the words stay and no agent is asked', await message.inputValue() === 'My own words' && askedFor().length === beforeNo)
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  const refusedFor = async (why) => {
    const before = askedFor().length
    await sidebar.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
    await dialog.getByText('notes.txt', { exact: true }).waitFor()
    const typed = await message.inputValue()
    await dialog.getByRole('button', { name: 'Generate with AI' }).click()
    const said = await dialog.getByRole('alert').first().innerText({ timeout: 15_000 }).catch(() => '')
    check(`${why}, it says so, the words in the box stay and no other account is asked`, said.includes('Claude Code is not signed in.') && await message.inputValue() === typed &&
      askedFor().slice(before).every((r) => r.home === second), `${said} ${JSON.stringify(askedFor().slice(before).map((r) => r.home))}`)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
  writeFileSync(join(second, 'signed-out'), '')
  await refusedFor("signed out of the session's account")
  rmSync(join(second, 'signed-out'))
  renameSync(second, second + '-away')
  await refusedFor("with the folder of the session's account gone")
  renameSync(second + '-away', second)

  await page.locator('.pane .tab-title', { hasText: /^Shell work$/ }).click()
  await sidebar.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
  await dialog.getByText('notes.txt', { exact: true }).waitFor()
  check('a session of another kind offers no draft', await dialog.getByRole('button', { name: 'Generate with AI' }).count() === 0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  check('nothing was committed', git(['rev-list', '--count', 'HEAD']) === '1')

  // A pushed branch with no pull request yet.
  git(['switch', '-qc', 'feature/notes'])
  git(['commit', '-qm', 'Change the notes'])
  git(['remote', 'add', 'origin', 'https://github.com/example/web.git'])
  git(['update-ref', 'refs/remotes/origin/main', 'main'])
  git(['update-ref', 'refs/remotes/origin/feature/notes', 'HEAD'])
  git(['branch', '-q', '--set-upstream-to', 'origin/feature/notes'])
  writeFileSync(github, JSON.stringify({ login: 'dana', repo: 'example/web', base: 'main', published: git(['rev-parse', 'HEAD']), url: 'https://github.com/example/web/pull/12' }))
  await page.locator('.pane .tab-title', { hasText: /^Claude work$/ }).click()
  await sidebar.getByRole('button', { name: /^Create pull request…?$/ }).click()
  const pull = page.getByRole('dialog', { name: 'Create pull request' })
  await pull.getByRole('button', { name: 'Generate with AI' }).click()
  const title = pull.getByRole('textbox', { name: 'Pull request title' })
  for (const end = Date.now() + 30_000; Date.now() < end && !(await title.inputValue()).startsWith('Draft by'); ) await page.waitForTimeout(50)
  check("so are a pull request's words written by the session's account", (await title.inputValue()) === 'Draft by Claude Code' && askedFor().at(-1).home === second, `${await title.inputValue()} ${askedFor().at(-1).home}`)
} catch (error) {
  failures++
  console.log('FAIL ' + (error instanceof Error ? error.message : String(error)))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
