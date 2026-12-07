// End-to-end check that a scheduled task paused or removed while its check is still running is not
// started when the check passes. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// The time is not waited for: the check tells the app to look at its tasks as if it were then.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tomorrowAt } from './scheduledTime.mjs'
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

const created = tomorrowAt(9, 30)
// Their check passes, but only after a few seconds.
const task = (id) => ({ id, name: id, enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: work, prompt: 'echo hi', precheck: 'node -e "setTimeout(() => {}, 4000)"', createdAt: created })
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({ tasks: [task('t-paused'), task('t-removed')], runs: {}, checkedAt: { 't-paused': created, 't-removed': created } }),
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: {} }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8'))
const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })

  const looking = app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), tomorrowAt(10, 0, 20))
  // The first task's check is running now: pause it; the second's comes after, remove that one.
  await sleep(1500)
  await page.evaluate((t) => window.oyakata.saveScheduledTask({ ...t, enabled: false }), task('t-paused'))
  await page.evaluate(() => window.oyakata.removeScheduledTask('t-removed'))
  await looking
  await sleep(1500)
  check('a task paused while its check ran is not started', (saved().runs['t-paused'] ?? []).length === 0, JSON.stringify(saved().runs['t-paused']))
  check('nor one removed', !saved().tasks.some((t) => t.id === 't-removed') && !(saved().runs['t-removed'] ?? []).length)
  check('no session was made', sessions().length === 0, JSON.stringify(sessions().map((s) => s.title)))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
