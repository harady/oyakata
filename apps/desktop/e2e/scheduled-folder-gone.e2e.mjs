// End-to-end check of scheduled tasks whose folder was removed: each run ends with a clear failure
// (or a skipped check), starts nothing, and does not keep the task from running at its next time.
// Drives a build of the app with Playwright.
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
// Never made: the folder was removed.
const gone = join(userData, 'gone')

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (ok, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await ok()) return true
  return ok()
}

const created = tomorrowAt(9, 30)
const base = { enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', prompt: 'echo hi', createdAt: created }
const tasks = [
  { ...base, id: 't-bg', name: 'Background', cwd: gone, background: true },
  { ...base, id: 't-session', name: 'Session', cwd: gone },
  { ...base, id: 't-claude', name: 'Agent', cwd: gone, vendor: 'claude' },
  { ...base, id: 't-check', name: 'Checked', cwd: gone, precheck: 'echo ok' },
  { ...base, id: 't-fine', name: 'Fine', cwd: work, background: true },
]
writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks, runs: {}, checkedAt: Object.fromEntries(tasks.map((t) => [t.id, created])) }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: {} }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8'))
const runs = (id) => saved().runs[id] ?? []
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

  await app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), tomorrowAt(10, 0, 20))
  const first = (id) => runs(id).at(-1)
  check('a task in a removed folder fails, saying so (background)', await until(() => first('t-bg')?.status === 'failed' && /folder is not there/i.test(first('t-bg')?.detail ?? '')), JSON.stringify(runs('t-bg')))
  check('and a plain shell task', await until(() => first('t-session')?.status === 'failed' && /folder/i.test(first('t-session')?.detail ?? '')), JSON.stringify(runs('t-session')))
  check('and an agent task', await until(() => first('t-claude')?.status === 'failed'), JSON.stringify(runs('t-claude')))
  check('a check in a removed folder fails the run, saying so', await until(() => first('t-check')?.status === 'failed' && /folder is not there/i.test(first('t-check')?.detail ?? '')), JSON.stringify(runs('t-check')))
  check('the one with its folder is not held up', await until(() => first('t-fine')?.status === 'completed'), JSON.stringify(runs('t-fine')))
  check('no session was made', sessions().length === 0, JSON.stringify(sessions().map((s) => s.title)))
  console.log('background failure detail:', JSON.stringify(first('t-bg')?.detail))
  console.log('check detail:', JSON.stringify(first('t-check')))

  await app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), tomorrowAt(11, 0, 20))
  check('the next time, the failed background task runs again (it is not kept as running)', await until(() => runs('t-bg').length === 2 && runs('t-bg').at(-1).status === 'failed'), JSON.stringify(runs('t-bg')))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
