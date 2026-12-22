// End-to-end check that a scheduled run whose check is cut short by the app closing is not recorded
// as skipped by it, and runs once the app is open again. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/scheduled-check-quit.e2e.mjs
//
// The time is not waited for: the check tells the app to look at its tasks as if it were then.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
// Its check goes on for a minute the first time, and passes at once after that.
const checking = join(userData, 'checking')
writeFileSync(join(userData, 'look.mjs'), `import { existsSync, writeFileSync } from 'node:fs'
if (!existsSync(${JSON.stringify(checking)})) {
  writeFileSync(${JSON.stringify(checking)}, '')
  setTimeout(() => {}, 60_000)
}
`)
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({ tasks: [{ id: 't-before', name: 'Before it', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: work, prompt: 'echo before', createdAt: created }, { id: 't-cut', name: 'Cut short', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', background: true, cwd: work, prompt: 'echo done', precheck: `node "${join(userData, 'look.mjs')}"`, createdAt: created }], runs: {}, checkedAt: { 't-before': created, 't-cut': created } }),
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: {} }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8'))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const runs = (id = 't-cut') => saved().runs[id] ?? []
const at = tomorrowAt(10, 0, 20)
let app = await launch()
try {
  await (await app.firstWindow({ timeout: 20_000 })).locator('.sidebar').waitFor({ timeout: 20_000 })
  void app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at).catch(() => {})
  check('(its check runs)', await until(() => existsSync(checking)))
  await app.close()
  check('closed during its check, the run is not recorded as skipped', runs().length === 0, JSON.stringify(saved()))
  check('one due at the same time and started before it is recorded', runs('t-before').map((r) => r.status).join() === 'started', JSON.stringify(runs('t-before')))
  app = await launch()
  await (await app.firstWindow({ timeout: 20_000 })).locator('.sidebar').waitFor({ timeout: 20_000 })
  await app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
  check('started again, it runs', await until(() => runs().some((r) => r.status === 'completed' && r.detail === 'done')), JSON.stringify(saved()))
  check('once', runs().length === 1, JSON.stringify(runs()))
  check('and the one before it not again', runs('t-before').length === 1, JSON.stringify(runs('t-before')))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
