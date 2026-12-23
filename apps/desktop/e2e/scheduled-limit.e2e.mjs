// End-to-end check of the limit on scheduled runs at work at once: with three tasks due together
// and an agent that does not finish, two start and the third waits (it is not dropped); once they
// end, the third starts. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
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
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}

// An agent that answers only once the `release` file is there: until then its turn is at work.
const release = join(userData, 'release')
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(fakeClaude, `import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const session_id = args[args.indexOf('--session-id') + 1]
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id }))
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!JSON.parse(line).message) return
  const timer = setInterval(() => {
    if (!existsSync(${JSON.stringify(release)})) return
    clearInterval(timer)
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id }))
  }, 200)
})
`)
const created = tomorrowAt(9, 30)
const manual = (id) => ({ id, name: id, enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: work, prompt: 'Hold', createdAt: created })
const task = (id) => ({ id, name: id, enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'claude', cwd: work, prompt: 'Hold', createdAt: created })
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({ tasks: [manual('t-m1'), manual('t-m2'), task('t-a'), task('t-b'), task('t-c')], runs: {}, checkedAt: { 't-a': created, 't-b': created, 't-c': created } }),
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: { commands: { claude: `node '${fakeClaude}'` } } }),
)
const runsOf = (id) => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs[id] ?? []
const waiting = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).waiting ?? {}
const started = (id) => runsOf(id).filter((r) => r.status === 'started').length

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const lookAt = (at) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })

  // Two started by hand are at work: they do not take the places of the scheduled ones.
  // Pressed twice in a row, before the first run has its session: the second is not made a run of its own.
  const twice = await page.evaluate(() => Promise.all([window.oyakata.runScheduledTaskNow('t-m1'), window.oyakata.runScheduledTaskNow('t-m1')]))
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('t-m2'))
  check('two run by hand start', started('t-m1') === 1 && started('t-m2') === 1, JSON.stringify(runsOf('t-m1')))
  check('the one pressed again at once is told it is running', twice.some((r) => r?.status === 'skipped-running'), JSON.stringify(twice))
  await lookAt(tomorrowAt(10, 0, 20))
  check('two start', await until(() => started('t-a') === 1 && started('t-b') === 1), JSON.stringify([runsOf('t-a'), runsOf('t-b')]))
  await sleep(2000)
  check('the third waits, with nothing recorded for it', runsOf('t-c').length === 0, JSON.stringify(runsOf('t-c')))
  // Looked at again while those two still work: it still waits, and is not made up as missed.
  await lookAt(tomorrowAt(10, 0, 50))
  check('still waiting while they work', runsOf('t-c').length === 0 && started('t-a') === 1, JSON.stringify(runsOf('t-c')))

  // One of the two at work is removed: its session still works, so it still holds its place.
  await page.evaluate(() => window.oyakata.removeScheduledTask('t-a'))
  await lookAt(tomorrowAt(10, 1, 0))
  await sleep(1500)
  check('a removed task at work still holds its place', runsOf('t-c').length === 0, JSON.stringify(runsOf('t-c')))

  // The third is paused and resumed while it waits: the run it waited for is dropped, not kept to start later.
  check('it is waiting', 't-c' in waiting())
  await page.evaluate((t) => window.oyakata.saveScheduledTask({ ...t, enabled: false }), task('t-c'))
  check('paused, it no longer waits', !('t-c' in waiting()))
  await page.evaluate((t) => window.oyakata.saveScheduledTask(t), task('t-c'))
  check('and resumed, it does not wait for that run again', !('t-c' in waiting()))
  // Waiting again for the time it missed, it is given another schedule: the run it waited for is dropped.
  await lookAt(tomorrowAt(10, 1, 5))
  check('it waits again', await until(async () => 't-c' in waiting(), 5000))
  await page.evaluate((t) => window.oyakata.saveScheduledTask({ ...t, schedule: { kind: 'hourly', minute: 30 } }), task('t-c'))
  check('with another schedule, it no longer waits for the old run', !('t-c' in waiting()))

  writeFileSync(release, '')
  await lookAt(tomorrowAt(10, 1, 20))
  await sleep(5000)
  await lookAt(tomorrowAt(10, 1, 40))
  await sleep(1500)
  check('and the other ran once', started('t-b') === 1, JSON.stringify(started('t-b')))
  check('at its next time, it starts', await until(async () => {
    await lookAt(tomorrowAt(11, 0, 20))
    return started('t-c') === 1
  }, 60_000), JSON.stringify(runsOf('t-c')))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
