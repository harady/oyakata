// Repositories that are not on GitHub, for someone not signed in to its CLI: none is told to sign in, and no pull
// request is offered. One that may be on GitHub (a second remote there, or a company's own server) is as before.
// Hidden like layout.e2e.mjs; nothing goes out, and `gh` is a stand-in.
//
//   pnpm build && node e2e/not-on-github.e2e.mjs
//
// Linux and macOS only: on Windows a script cannot stand in for `gh`. The addresses are looked at in unit tests there too.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

if (process.platform === 'win32') {
  console.log('skipped: on Windows a script cannot stand in for gh')
  process.exit(0)
}
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder()
const bin = join(data, 'bin')
mkdirSync(bin)
// What gh says to someone who has not signed in, whatever is asked.
writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho 'To get started with GitHub CLI, please run:  gh auth login' >&2\nexit 4\n`, { mode: 0o755 })
// Opened on a Mac, the app takes its PATH from the person's shell, whose startup files put the system's own first.
const home = join(data, 'home')
mkdirSync(home)
for (const file of ['.bash_profile', '.zprofile']) writeFileSync(join(home, file), `PATH='${bin}':$PATH\n`)
const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH }
delete env.GH_TOKEN
delete env.GITHUB_TOKEN

const REPOSITORIES = {
  'On GitLab': { remotes: { origin: 'git@gitlab.example.com:team/app.git' }, elsewhere: true, create: false },
  'No remote': { remotes: {}, elsewhere: true, create: false },
  'Two remotes': { remotes: { origin: 'https://gitlab.example.com/team/app.git', mirror: 'https://github.com/example/app.git' }, elsewhere: false, create: false },
  'Company server': { remotes: { origin: 'git@code.example.com:team/app.git' }, elsewhere: false, create: true },
  'On GitHub': { remotes: { origin: 'https://github.com/example/app.git' }, elsewhere: false, create: true },
}
const sessions = Object.entries(REPOSITORIES).map(([title, { remotes }], i) => {
  const cwd = join(data, `repository-${i}`)
  mkdirSync(cwd)
  const git = (...args) => execFileSync('git', args, { cwd, env })
  git('init', '-q', '-b', 'main')
  for (const [name, address] of Object.entries(remotes)) git('remote', 'add', name, address)
  writeFileSync(join(cwd, 'README.md'), 'start\n')
  git('add', 'README.md')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'First')
  git('switch', '-qc', 'feature/next')
  writeFileSync(join(cwd, 'README.md'), 'changed\n')
  return { id: `s_${i}`, vendor: 'shell', cwd, title, createdAt: i + 1 }
})
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, sessions,
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_0', tabs: sessions.map((s) => s.id) } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.waitForSelector('.sidebar')
  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.getByRole('complementary', { name: 'Files, changes and history' })
  for (const [title, { elsewhere, create }] of Object.entries(REPOSITORIES)) {
    const row = page.locator('.sidebar .session', { hasText: title })
    await row.click()
    // Its own answer, not the one of the repository before it: only this one has the button to commit, once read.
    await side.locator('.changes-publish-actions:not(.asking) [data-publish-next="commit"]').waitFor()
    const offers = side.locator('[data-publish-action="pr"]')
    for (const end = Date.now() + 5000; Date.now() < end && (await offers.count()) !== (create ? 1 : 0);) await new Promise((r) => setTimeout(r, 100))
    check(`${title}: a pull request is ${create ? '' : 'not '}offered`, (await offers.count()) === (create ? 1 : 0), await side.innerText())
    if (title === 'On GitLab') await page.screenshot({ path: join(shots, 'not-on-github-changes.png'), timeout: 10_000 }).catch(() => {})
    for (const item of ['List of pull requests…', 'List of issues…']) {
      await row.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
      await page.getByText(item, { exact: true }).click()
      // Pull requests are listed on the items' page, issues in a dialog of their own.
      const pulls = item.endsWith('requests…')
      const dialog = page.locator(pulls ? '.items-page' : 'dialog[open]')
      const says = dialog.getByText(elsewhere ? 'This repository is not on GitHub.' : /^First sign in to GitHub/).first()
      check(`${title}: ${item} says ${elsewhere ? 'that it is not on GitHub' : 'to sign in'}`, await says.waitFor().then(() => true, () => false), await dialog.innerText().catch(String))
      if (title === 'On GitLab') await page.screenshot({ path: join(shots, `not-on-github-${item.endsWith('requests…') ? 'pulls' : 'issues'}.png`), timeout: 10_000 }).catch(() => {})
      if (pulls) await page.locator('.tab.items-tab').click({ button: 'middle' })
      else await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
    }
  }
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)
