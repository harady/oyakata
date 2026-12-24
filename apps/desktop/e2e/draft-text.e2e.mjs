// "Generate with AI" in the commit dialog asks the session's own agent, Claude Code or Codex, for the
// message. Both are stand-ins here: each answers the way its CLI does (Claude Code on its output,
// Codex in the file it is told to write its last message to) and notes how it was asked.
import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const codex = args[0] === 'exec'
if (!codex && !args.includes('-p')) setInterval(() => {}, 1000)
else {
  const input = readFileSync(0, 'utf8')
  appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ args, input }) + '\\n')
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
    { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Claude work', createdAt: 2 },
    { id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell work', createdAt: 3 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex', tabs: ['s_codex', 's_claude', 's_shell'] } }],
  activeWorkbenchId: 'wb_main',
  // Double quotes: on Windows a draft's command line goes through cmd.exe.
  settings: { commands: { claude: `node "${agent}"`, codex: `node "${agent}"` } },
}))

// Nobody trusted the folder yet: this check answers for itself what the others are given for all folders.
const { OYAKATA_TRUST_ALL_FOLDERS: _, ...environment } = process.env
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...environment, CODEX_HOME: userData, CLAUDE_CONFIG_DIR: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData,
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
    await sidebar.getByRole('button', { name: 'Commit…', exact: true }).click()
    await dialog.getByText('notes.txt', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Generate with AI' }).click()
    const said = await dialog.getByRole('alert').first().innerText({ timeout: 15_000 }).catch(() => '')
    check(`in a folder not trusted yet, ${agentName} is not run for a draft, and why is said`,
      said.includes('This folder is not trusted yet.') && askedFor().length === asksBefore, `${said} ${askedFor().length}`)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
  const draft = async () => {
    await sidebar.getByRole('button', { name: 'Commit…', exact: true }).click()
    await dialog.getByText('notes.txt', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Generate with AI' }).click()
    for (const end = Date.now() + 30_000; Date.now() < end && !(await message.inputValue()).startsWith('Draft by'); ) await page.waitForTimeout(50)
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
  check('the staged change is given as its input, not on its command line', !!codexRun && codexRun.input.includes('the staged change') &&
    !codexRun.args.some((a) => a.includes('the staged change')))
  const leftOver = existsSync(codexRun?.args[codexRun.args.indexOf('--output-last-message') + 1] ?? '')
  check('the file Codex wrote its answer to is removed', !leftOver)

  await page.locator('.pane .tab-title', { hasText: /^Claude work$/ }).click()
  asksBefore = askedFor().length
  await refused('Claude Code')
  writeFileSync(join(userData, '.claude.json'), JSON.stringify({ projects: { [repo.split('\\').join('/')]: { hasTrustDialogAccepted: true } } }))
  const fromClaude = await draft()
  check('in a Claude Code session, the draft is Claude Code\'s answer', fromClaude === 'Draft by Claude Code\n\nWritten from the staged change.', JSON.stringify(fromClaude))
  const claudeRun = askedFor().find((r) => r.args.includes('-p'))
  check('Claude Code is asked with no tools', !!claudeRun && claudeRun.args.includes('--tools'), JSON.stringify(claudeRun?.args))

  await page.locator('.pane .tab-title', { hasText: /^Shell work$/ }).click()
  await sidebar.getByRole('button', { name: 'Commit…', exact: true }).click()
  await dialog.getByText('notes.txt', { exact: true }).waitFor()
  check('a session of another kind offers no draft', await dialog.getByRole('button', { name: 'Generate with AI' }).count() === 0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  check('nothing was committed', git(['rev-list', '--count', 'HEAD']) === '1')
} catch (error) {
  failures++
  console.log('FAIL ' + (error instanceof Error ? error.message : String(error)))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
