// End-to-end check of folders named as people's often are: with spaces, Japanese, accented letters
// and the typographic quote Windows PowerShell reads as a quote. The app's data folder, the
// project, its files and its worktree all live under such a name, and the app starts, runs a shell
// and an agent there, shows the files and their changes, makes a worktree and starts the session
// host again.
//
//   pnpm build && node e2e/odd-folder-names.e2e.mjs
//
// Runs hidden like the other checks, with a stand-in for the agent.

import { _electron as electron } from 'playwright-core'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
// O’Brien (U+2019), a Japanese name with a space, and an accented one.
const base = join(tempFolder(), 'O’Brien 山田 太郎 José')
const userData = join(base, 'data folder')
const repo = join(base, 'プロジェクト app')
const FILE = 'メモ été.txt'
mkdirSync(userData, { recursive: true })
mkdirSync(repo, { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, FILE), 'one\n')
git('add', '.')
git('commit', '-q', '-m', 'first')
writeFileSync(join(repo, FILE), 'two\n')

// The stand-in writes down the folder it runs in and whether the files the app passed it are there.
const standIn = join(base, 'stand in.mjs')
const seen = join(base, 'seen.json')
writeFileSync(standIn, [
  "import { existsSync, writeFileSync } from 'node:fs'",
  'const args = process.argv.slice(2)',
  // The app also asks it for its version, usage and sign-in: those are not a start of a session, so they leave no trace.
  "if (args[0] === '--version' || args[0] === 'auth' || args[0] === 'login' || args.includes('-p')) process.exit(0)",
  "const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : '')",
  `writeFileSync(new URL('./seen.json', import.meta.url), JSON.stringify({ cwd: process.cwd(), settings: existsSync(after('--settings')), plugin: existsSync(after('--plugin-dir')), args }))`,
  "process.stdout.write('stand-in ready\\r\\n> ')",
  'process.stdin.resume()',
].join('\n'))
// As a person writes a command with such a path in it: double quotes.
const command = `node "${standIn}"`

const RECENT = Date.now() - 3_600_000
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell here', createdAt: 1, lastActiveAt: RECENT + 2 },
      { id: 's_agent', vendor: 'claude', cwd: repo, title: 'Agent here', createdAt: 2, lastActiveAt: RECENT + 1 },
    ],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_shell', tabs: ['s_shell', 's_agent'] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: command } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await test()) return true
  return false
}
const json = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(base, 'claude home'), CODEX_HOME: join(base, 'codex home') },
})
try {
  const page = await app.firstWindow({ timeout: 30_000 })
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const run = async (line) => {
    await page.locator('.pane .xterm').click()
    await page.keyboard.insertText(line)
    await page.keyboard.press('Enter')
  }

  check('the app starts with its data under such a name', await until(() => existsSync(join(userData, 'logs', 'main.log'))))
  await until(async () => /\S/.test(await text()))
  await page.waitForTimeout(1500)
  // The file is read by its name from where the shell is: the shell is in the right folder.
  await run(process.platform === 'win32' ? `Write-Output ("READ=" + (Get-Content -Encoding UTF8 '${FILE}') + "=END")` : `echo "READ=$(cat '${FILE}')=END"`)
  check('a shell starts in the project and reads its file', await until(async () => /READ=two=END/.test(await text())), (await text()).slice(-300))

  await page.locator('.pane .tab', { hasText: 'Agent here' }).click()
  check('an agent starts', await until(() => json(seen) !== null), (await text()).slice(-400))
  const got = json(seen)
  check('in the project folder', got?.cwd === repo, got?.cwd)
  check('with its settings file where the app said', got?.settings === true, JSON.stringify(got?.args))
  check('and the app’s guide', got?.plugin === true, JSON.stringify(got?.args))

  await page.locator('.topbar .side-toggle').click()
  const side = page.locator('.right-side')
  await side.locator(`.file-row[data-path="${FILE}"]`).waitFor({ timeout: 15_000 }).catch(() => {})
  check('the Files tab lists the file, marked as changed', await until(async () => (await side.locator(`.file-row[data-path="${FILE}"] .file-mark`).textContent().catch(() => '')) === 'M'), (await side.locator('.file-name').allTextContents()).join(','))
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('the Changes tab names it', await until(async () => (await side.innerText()).includes(FILE)), (await side.innerText()).slice(0, 300))

  // A worktree, made by the app beside the project.
  const made = await page.evaluate((folder) => window.oyakata.createWorktree?.(folder) ?? null, repo).catch((err) => String(err))
  const path = typeof made === 'object' && made ? made.path : ''
  check('a worktree is made under it, with the file', !!path && existsSync(join(path, FILE)), JSON.stringify(made))

  // A repository with no commit yet has nothing to start a worktree from, and says so.
  const fresh = join(base, 'まだ空の repo')
  mkdirSync(fresh, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: fresh })
  const none = await page.evaluate((folder) => window.oyakata.createWorktree(folder), fresh).catch((err) => ({ ok: false, error: String(err) }))
  check('a repository with no commit says so', none.ok === false && /no commits yet/.test(none.error), JSON.stringify(none))

  // The session host stops and is started again from the same data folder.
  const info = join(userData, 'session-host.json')
  const first = json(info)?.pid
  check('the session host runs', !!first && alive(first), String(first))
  if (first) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(first), '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(first, 'SIGKILL')
    await page.locator('.pane .tab', { hasText: 'Shell here' }).click()
    await page.getByRole('button', { name: 'Restart', exact: true }).click({ timeout: 20_000 })
    check('and is started again for the next session', await until(() => json(info)?.pid > 0 && json(info).pid !== first), String(json(info)?.pid))
    await until(async () => /\S/.test(await text()))
    await page.waitForTimeout(1500)
    await run('echo AGAIN-$(1+1)')
    check('whose shell runs', await until(async () => (process.platform === 'win32' ? /AGAIN-2/ : /AGAIN-/).test(await text())), (await text()).slice(-200))
  }
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
