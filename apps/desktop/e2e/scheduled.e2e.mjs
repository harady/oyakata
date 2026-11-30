// End-to-end check of scheduled tasks: a task due starts a session in its folder with its prompt,
// listed and unread, in no pane; times missed are recorded, not made up; and it runs while the
// window is closed to its icon and its page folded. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// The time is not waited for: the check tells the app to look at its tasks as if it were then.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}

// A plain shell task: its prompt is a command that writes a line for each run.
const ranFile = join(work, 'ran.txt')
const command = `node -e "require('fs').appendFileSync('ran.txt','run\\n')"`
const created = new Date(2026, 11, 7, 9, 30).getTime()
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({
    tasks: [{ id: 'sched-1', name: 'Hourly check', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: work, prompt: command, createdAt: created }],
    runs: {},
    checkedAt: { 'sched-1': created },
  }),
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb' }),
)
const runs = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs['sched-1'] ?? []
const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
const ran = () => (existsSync(ranFile) ? readFileSync(ranFile, 'utf8').split('\n').filter(Boolean).length : 0)

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_FOLD_AFTER_MS: '1500' },
})
const lookAt = (at) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })

  // Before it is due, nothing; at 10:00 it runs.
  await lookAt(new Date(2026, 11, 7, 9, 59).getTime())
  check('before it is due, nothing runs', runs().length === 0, JSON.stringify(runs()))
  await lookAt(new Date(2026, 11, 7, 10, 0, 20).getTime())
  check('due, it starts a session', await until(() => runs().length === 1 && runs()[0].status === 'started'), JSON.stringify(runs()))
  const first = () => sessions().find((s) => s.id === runs()[0]?.sessionId)
  check('named after the task, in its folder, unread', await until(() => first()?.title === 'Hourly check' && first()?.cwd === work && first()?.unread === true), JSON.stringify(first()))
  check('and given its prompt', await until(() => ran() === 1), String(ran()))
  check('in no pane: what is shown does not change', (await page.locator('.pane .xterm').count()) === 0)
  check('listed in the sidebar', await until(async () => (await page.locator('.sidebar .session', { hasText: 'Hourly check' }).count()) === 1))

  // Back three hours later: the latest time runs, the two before are recorded as missed.
  await lookAt(new Date(2026, 11, 7, 13, 5).getTime())
  await until(() => runs().length === 4)
  check('after hours away, the times missed are recorded and only the latest runs', JSON.stringify(runs().slice(1).map((r) => r.status)) === JSON.stringify(['skipped-missed', 'skipped-missed', 'started']), JSON.stringify(runs().map((r) => r.status)))
  check('and it is given its prompt once', await until(() => ran() === 2), String(ran()))

  // Closed to its icon, and its page folded: it still runs, from a page made again unseen. (On
  // Linux closing the window quits the app.)
  if (process.platform !== 'linux') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    check('the window closed, its page is folded', await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0)))
    await lookAt(new Date(2026, 11, 7, 14, 0, 10).getTime())
    check('folded, it still starts a session', await until(() => runs().at(-1)?.status === 'started' && runs().length === 5, 40_000), JSON.stringify(runs().at(-1)))
    check('which is given its prompt', await until(() => ran() === 3, 40_000), String(ran()))
    // (Made unseen; a test run's windows are all shown off screen, so that is not looked at here.)
  }
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
