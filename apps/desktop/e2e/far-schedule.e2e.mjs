// End-to-end check of a scheduled task whose folder is on another machine: due while that machine is
// out of reach, its run waits, and its page says so with a way to connect; once the machine is
// reached, it starts there, once, and its agent is told its permission mode. Then a new task is given
// another folder there, and one with news of its pull request waits and starts in the same way. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` (as for
// far-folder.e2e.mjs), so it is checked on Linux only. Node is downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-schedule

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

if (process.platform !== 'linux') {
  console.log('skipped: it needs Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-schedule-'))
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
const api = join(there, 'api')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const tools = join(there, 'tools')
const down = join(root, 'down')
for (const folder of [join(home, '.ssh'), bin, join(there, 'bin'), api, tools]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(there, '.bashrc'), 'PATH=$HOME/bin:$PATH\n')
writeFileSync(join(there, '.bash_profile'), '. ~/.bashrc\n')
writeFileSync(join(there, 'bin', 'claude'), `#!/bin/sh
if [ "$1" = auth ]; then echo '{"loggedIn": true}'; exit; fi
echo "$PWD $*" >> "$HOME/started.txt"
exec cat
`, { mode: 0o755 })
writeFileSync(join(bin, 'ssh'), `#!/bin/sh
if [ -e '${down}' ]; then echo "ssh: connect to host dev-box port 22: Network is unreachable" >&2; exit 255; fi
for last; do :; done
export HOME='${there}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })
const place = `ssh://dev-box${api}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))), HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '', OYAKATA_SCHEDULED_APART_TRY_MS: '3600000' }
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })

let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 40_000 })
  const connected = await page.evaluate(() => window.oyakata.connectMachine({ kind: 'ssh', name: 'dev-box' }, true))
  check('the person connects to that machine', connected.ok, JSON.stringify(connected))
  check('the app closes by itself', await closeApp(app, 'first'))

  // A task that was due five minutes ago (so its next time does not come during the check), and a machine that does not answer.
  const hourly = `${new Date(Date.now() - 5 * 60_000).getMinutes()} * * * *`
  const created = Date.now() - 2 * 60 * 60_000
  writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks: [{ id: 'far', name: 'Look there', enabled: true, schedule: { kind: 'cron', expression: hourly }, vendor: 'claude', cwd: place, prompt: 'Look around', createdAt: created }], runs: {}, checkedAt: { far: created } }))
  writeFileSync(down, '')
  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  const runs = async () => ((await page.evaluate(() => window.oyakata.scheduledTasks())).runs.far ?? []).filter((r) => r.status !== 'skipped-missed')
  const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
  const startedThere = () => (existsSync(join(there, 'started.txt')) ? readFileSync(join(there, 'started.txt'), 'utf8').trim().split('\n') : [])
  await page.waitForTimeout(12_000)
  check('out of reach, no run counts as started', (await runs()).length === 0, JSON.stringify(await runs()))
  check('nor is a session made for it', sessions().length === 0, JSON.stringify(sessions()))

  await page.locator('.sidebar').getByRole('button', { name: 'Scheduled', exact: true }).click()
  await page.locator('.scheduled-item', { hasText: 'Look there' }).click()
  const note = page.locator('.scheduled-apart')
  check('its page says that it waits, and for which machine', await until(async () => /^Could not connect to dev-box, so the .+ run is waiting\. It starts once connected\./.test(await note.innerText())))
  check('and so does its history', (await page.locator('.scheduled-runs li').first().innerText()).includes('Waiting: could not connect to dev-box'))
  await note.getByRole('button', { name: 'Connect' }).click()
  check('still out of reach, it says why', await until(async () => /Network is unreachable/.test(await page.locator('.scheduled-problem').innerText())))
  await captureWindow(app, join(shotsDir, 'far-schedule-waits.png')).catch(() => {})

  rmSync(down)
  await note.getByRole('button', { name: 'Connect' }).click()
  check('reached, it starts there', await until(() => startedThere().length > 0, 60_000), JSON.stringify(await runs()))
  check('in its folder, told its permission mode', startedThere()[0]?.startsWith(`${api} `) && / --permission-mode manual\b/.test(startedThere()[0]), startedThere()[0])
  await page.waitForTimeout(6_000)
  check('and its page says no more of a wait', (await note.count()) === 0)
  check('once', startedThere().length === 1 && (await runs()).map((r) => r.status).join() === 'started', JSON.stringify([startedThere(), await runs()]))

  // A new task, in a folder there that no session was in yet.
  await page.getByRole('button', { name: 'New task' }).click()
  const form = page.locator('.scheduled-edit')
  await form.getByLabel('Name').fill('Look at the tools')
  await form.getByLabel('What to do').fill('Look around')
  const folder = form.locator('select', { has: page.locator('option[value="?"]') })
  check('a folder there is offered under its machine', (await folder.locator('optgroup[label="dev-box (SSH)"] option').allTextContents()).join() === 'api', await folder.innerHTML())
  check('here, a check before each run is offered', (await form.getByText('Check before each run').count()) === 1)
  await folder.selectOption('?')
  const far = page.locator('.far-folder')
  await far.getByRole('radio', { name: /dev-box/ }).click()
  await far.getByRole('button', { name: 'Connect', exact: true }).click()
  await far.getByLabel('Folder on dev-box').fill(tools)
  await far.getByLabel('Folder on dev-box').press('Enter')
  await until(() => far.getByRole('button', { name: 'Use this folder' }).isEnabled())
  await far.getByRole('button', { name: 'Use this folder' }).click()
  check('the one picked is the task’s, its machine named with it', await until(async () => (await folder.locator('option:checked').innerText()) === 'tools — dev-box'))
  const mode = await form.getByLabel('Permissions').locator('option').first().innerText()
  check('and the mode its agent is told there is named', /^Default \((?!as configured)/.test(mode), mode)
  check('a check before each run is not offered there', (await form.getByText('Check before each run').count()) === 0)
  await captureWindow(app, join(shotsDir, 'far-schedule-new.png')).catch(() => {})
  const saved = async () => (await page.evaluate(() => window.oyakata.scheduledTasks())).tasks.find((x) => x.name === 'Look at the tools')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  const asks = form.getByRole('alertdialog')
  check('the folder is asked about before it is saved', await until(async () => (await asks.innerText()).includes(`ssh://dev-box${tools}`)) && !(await saved()))
  await asks.getByRole('button', { name: 'Trust and save' }).click()
  check('trusted, it is saved with it', await until(async () => (await saved())?.cwd === `ssh://dev-box${tools}`), JSON.stringify(await saved()))
  check('the app closes by itself', await closeApp(app, 'second'))

  // News of a pull request came for a task while the machine was away; nobody looks at the pull request again for two minutes.
  const cameAt = Date.now() - 10 * 60_000
  const pulls = join(root, 'pulls.json')
  writeFileSync(pulls, JSON.stringify([{ number: 7, title: 'A change', url: 'https://github.com/o/r/pull/7', headRefOid: 'a'.repeat(40), state: 'OPEN', isDraft: false, updatedAt: '2026-01-01T00:00:00Z', statusCheckRollup: [], comments: [] }]))
  writeFileSync(join(userData, 'pull-request-watches.json'), JSON.stringify({ version: 2, watches: [{ id: 'w1', root, number: 7, by: 'task:far', signals: ['checks'], until: Date.now() + 60 * 60_000, createdAt: cameAt, memory: { started: true, head: 'a'.repeat(40) }, held: [{ kind: 'checks', names: ['lint'], links: [] }, { kind: 'checks', names: ['unit'], links: [] }] }] }))
  writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks: [{ id: 'far', name: 'Fix it there', enabled: true, schedule: { kind: 'manual' }, pullRequest: { number: 7 }, vendor: 'claude', cwd: place, prompt: 'Look around', createdAt: created }], runs: {}, checkedAt: { far: created }, news: { far: cameAt }, apart: { far: { since: cameAt, triedAt: cameAt } } }))
  writeFileSync(down, '')
  rmSync(join(there, 'started.txt'))
  env.OYAKATA_E2E_WATCHED_PULL_REQUESTS = pulls
  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  await page.locator('.sidebar').getByRole('button', { name: 'Scheduled', exact: true }).click()
  await page.locator('.scheduled-item', { hasText: 'Fix it there' }).click()
  const waits = page.locator('.scheduled-apart')
  check('news of a pull request waits for the machine, and the page says so', await until(async () => /^Could not connect to dev-box, so the .+ run is waiting\./.test(await waits.innerText())))
  await captureWindow(app, join(shotsDir, 'far-schedule-news.png')).catch(() => {})
  rmSync(down)
  await waits.getByRole('button', { name: 'Connect' }).click()
  check('reached, it starts there for the news', await until(async () => (await runs()).at(-1)?.status === 'started', 60_000), JSON.stringify(await runs()))
  await page.waitForTimeout(6_000)
  check('once, for all of it', (await runs()).map((r) => r.detail).join() === 'Pull request #7', JSON.stringify(await runs()))
  check('and nothing is left waiting', (await waits.count()) === 0 && !JSON.parse(readFileSync(join(userData, 'pull-request-watches.json'), 'utf8')).watches[0]?.held)
  delete env.OYAKATA_E2E_WATCHED_PULL_REQUESTS
  check('the app closes by itself', await closeApp(app, 'third'))
  rmSync(join(userData, 'pull-request-watches.json'))

  // Another machine answers to the name by the next time: what was trusted there was the one before.
  // Beside it, a task here waits for a pull request with no watch kept, as earlier versions left it.
  const repository = join(root, 'repository')
  execFileSync('git', ['init', '-q', repository])
  const known = join(userData, 'machines-known.json')
  const words = JSON.parse(readFileSync(known, 'utf8'))
  check('which machine it was is kept', typeof words['ssh:dev-box'] === 'string', JSON.stringify(Object.keys(words)))
  writeFileSync(known, JSON.stringify({ ...words, 'ssh:dev-box': 'another' }))
  writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks: [{ id: 'far', name: 'Look there', enabled: true, schedule: { kind: 'cron', expression: hourly }, vendor: 'shell', cwd: place, prompt: 'echo ran > "$HOME/ran.txt"', createdAt: created }, { id: 'here', name: 'Wait here', enabled: true, schedule: { kind: 'manual' }, pullRequest: { number: 8, signals: ['checks'] }, vendor: 'claude', cwd: repository, prompt: 'Look around', createdAt: created }], runs: {}, checkedAt: { far: created } }))
  const before = sessions().length
  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  const watch = () => JSON.parse(readFileSync(join(userData, 'pull-request-watches.json'), 'utf8')).watches[0]
  check('the task here is watched for again', await until(() => watch().by === 'task:here' && watch().number === 8 && watch().root === repository && watch().signals.join() === 'checks'))
  check('its run does not start', await until(async () => (await runs()).at(-1)?.status === 'failed', 60_000), JSON.stringify(await runs()))
  check('as the folder is not trusted on it', /^the folder is not trusted on dev-box/.test((await runs()).at(-1)?.detail), JSON.stringify(await runs()))
  await page.waitForTimeout(5_000)
  check('and nothing ran there', !existsSync(join(there, 'ran.txt')) && sessions().length === before, String(sessions().length))
} finally {
  check('the app closes by itself', await closeApp(app, 'last'))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
