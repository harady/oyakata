// Quitting the app while a push waits for a long pre-push hook: neither git nor the hook goes on with
// no one to see them. The repository, its origin and the app's data are temporary. Runs hidden.
//
//   pnpm build && pnpm e2e push-quit

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const repo = join(userData, 'work')
const origin = join(userData, 'origin.git')
const started = join(userData, 'hook-started')
const goOn = join(userData, 'hook-go-on')
const ended = join(userData, 'hook-ended')
const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_ALLOW_PROTOCOL: 'file' } })
  if (result.status !== 0) throw new Error(result.stderr || String(result.error))
  return result.stdout.trim()
}
mkdirSync(repo)
git(repo, ['init', '-qb', 'main'])
git(repo, ['config', 'user.name', 'Test Developer'])
git(repo, ['config', 'user.email', 'test@example.com'])
git(repo, ['config', 'commit.gpgsign', 'false'])
writeFileSync(join(repo, 'a.txt'), 'a\n')
git(repo, ['add', 'a.txt'])
git(repo, ['commit', '-qm', 'First'])
git(repo, ['switch', '-qc', 'feature/slow-checks'])
git(repo, ['commit', '--allow-empty', '-qm', 'Second'])
git(userData, ['init', '-q', '--bare', origin])
git(repo, ['remote', 'add', 'origin', origin])
const hooks = join(repo, '.git', 'hooks')
mkdirSync(hooks, { recursive: true })
const slash = (path) => path.replace(/\\/g, '/')
const prePush = join(hooks, 'pre-push')
// The long part is a script of its own, as hook managers run it.
const script = join(userData, 'hook-script.sh')
writeFileSync(prePush, `#!/bin/sh\nsh -e "${slash(script)}"\nexit $?\n`)
writeFileSync(script, `echo started > "${slash(started)}"\nwhile [ ! -f "${slash(goOn)}" ]; do sleep 1; done\necho ended > "${slash(ended)}"\nexit 0\n`)
chmodSync(prePush, 0o755)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_work', vendor: 'shell', cwd: repo, title: 'Work checkout', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_work' } }],
  activeWorkbenchId: 'wb_main',
}))

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true
    await new Promise((done) => setTimeout(done, 150))
  }
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USER_DATA: userData, GIT_ALLOW_PROTOCOL: 'file',
} })
let closed = false
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor()
  await page.keyboard.press(command('Control+Shift+D'))
  const sidebar = page.getByRole('complementary', { name: 'Files, changes and history' })
  await sidebar.getByRole('button', { name: 'Push…', exact: true }).click()
  const push = page.getByRole('dialog', { name: 'Push branch to origin' })
  await push.getByRole('button', { name: 'Push to origin' }).click()
  check('the push waits for its long hook', await until(async () => existsSync(started) && await push.getByRole('button', { name: 'Stop push' }).isVisible()))
  await app.close()
  closed = true
  writeFileSync(goOn, '')
  await new Promise((done) => setTimeout(done, 4000))
  check('quit while it waits, its hook does not go on', !existsSync(ended))
  check('and nothing reached origin', !git(origin, ['for-each-ref', '--format=%(refname)']))
} catch (error) {
  failures++
  console.log(`FAIL the check ran to its end (${error instanceof Error ? error.message : String(error)})`)
} finally {
  if (!closed) await app.close().catch(() => {})
}
if (failures) {
  console.log(`${failures} failed`)
  process.exit(1)
}
console.log('all passed')
