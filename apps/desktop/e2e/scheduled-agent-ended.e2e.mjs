// End-to-end check of scheduled tasks whose agent ended in the middle of its turn: it is at work no
// longer, so the task's next run starts, and it keeps no other task waiting for its place. It waits in
// "Your turn", here and on a phone, and is said once for each task however many of its runs end so. One whose agent still
// works is left out as before. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// The time is not waited for: the check tells the app to look at its tasks as if it were then.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tomorrowAt } from './scheduledTime.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const [work, turns] = ['work', 'turns'].map((name) => join(userData, name))
for (const folder of [work, turns]) mkdirSync(folder)

const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
/** Longer than the app waits before it says that agents ended (attention.ts). */
const SAID_BY_MS = 6000

const port = 20000 + Math.floor(Math.random() * 20000)

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failures++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}

// An agent that never ends its turn: it says that it began by its hook, as Claude Code does, and is gone once the `crash` file is there.
const crash = join(userData, 'crash')
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(fakeClaude, `import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const session_id = args[args.indexOf('--session-id') + 1]
const hook = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks.UserPromptSubmit[0].hooks[0]
const headers = Object.fromEntries(Object.entries(hook.headers ?? {}).map(([k, v]) => [k, v.replace(/\\$\\{?(\\w+)\\}?/g, (_, name) => process.env[name] ?? '')]))
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id }))
createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!JSON.parse(line).message) return
  await fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id, prompt: 'Work' }) })
  writeFileSync(join(${JSON.stringify(turns)}, String(process.pid)), '')
  setInterval(() => existsSync(${JSON.stringify(crash)}) && process.exit(1), 200)
})
`)
const created = tomorrowAt(9, 30)
const task = (id, minute) => ({ id, name: id, enabled: true, schedule: { kind: 'hourly', minute }, vendor: 'claude', cwd: work, prompt: 'Work', createdAt: created })
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({ tasks: [task('t-a', 0), task('t-b', 0), task('t-c', 30)], runs: {}, checkedAt: { 't-a': created, 't-b': created, 't-c': tomorrowAt(9, 40) } }),
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: { commands: { claude: `node '${fakeClaude}'` }, mobile: true } }),
)
const statuses = (id) => (JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs[id] ?? []).map((r) => r.status).join()
const all = () => ['t-a', 't-b', 't-c'].map((id) => `${id}: ${statuses(id)}`).join('; ')

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir, ...rootArgs],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), OYAKATA_SCHEDULED_WAITING_LOOK_MS: '1000', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const lookAt = (at) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
try {
  const page = await app.firstWindow({ timeout: 60_000 })
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  const told = async () => (await app.evaluate(() => globalThis.oyakataTestNotifications ?? [])).map((n) => `${n.title} | ${n.body}`).join('; ')
  const turn = page.locator('.sidebar .side-turn')
  const waiting = async () => ((await turn.count()) ? (await turn.innerText()).replace(/\D/g, '') : '0')
  const shot = (name) => captureWindow(app, join(shotsDir, `scheduled-agent-ended-${name}.png`)).catch(() => {})
  const rows = (word) => page.locator('.sidebar .session .status', { hasText: word }).count()

  await lookAt(tomorrowAt(10, 0, 20))
  check('two runs start and are at work', (await until(() => readdirSync(turns).length === 2, 60_000)) && (await until(async () => (await rows('Working')) === 2)), all())
  await lookAt(tomorrowAt(11, 0, 20))
  check('at work still, the next runs are left out', statuses('t-a') === 'started,skipped-running' && statuses('t-b') === 'started,skipped-running', all())

  writeFileSync(crash, '')
  check('both agents end in the middle of their turns', await until(async () => (await rows('Exited')) === 2), all())
  check('both are said, in one notification', await until(async () => /^2 sessions stopped before finishing \| (t-a, t-b|t-b, t-a)$/.test(await told())), await told())
  check('and wait in "Your turn"', await until(async () => (await waiting()) === '2'), await waiting())
  await shot('waits')
  await lookAt(tomorrowAt(11, 30, 20))
  check('another task does not wait for their places', await until(() => statuses('t-c').endsWith('started')), all())
  await lookAt(tomorrowAt(12, 0, 20))
  check('and their own next runs start', await until(() => ['t-a', 't-b'].every((id) => statuses(id) === 'started,skipped-running,started')), all())
  check('they end like the ones before', await until(async () => (await rows('Exited')) === 5), await rows('Exited'))
  await page.waitForTimeout(SAID_BY_MS)
  check('the first of another task is said, those of the same tasks are not again', (await told()).split('; ').slice(1).join() === 't-c - Claude stopped before finishing | In work', await told())
  check('and one run of each task waits', (await waiting()) === '3', await waiting())
  await page.locator('.sidebar .side-turn').click()
  check('"Your turn" says how to go on', await until(async () => (await page.getByRole('dialog', { name: 'Your turn' }).locator('.turn-note').innerText()) === 'Claude stopped before finishing. Your message starts it again.'))
  await shot('your-turn')

  // The phone says the same of them.
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 900, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  await phone.locator('.phone-session').first().waitFor()
  const listed = phone.locator('.phone-turns')
  check('a phone lists the same three', await until(async () => (await listed.locator('.turn-count').innerText()) === '3' && (await listed.locator('.turn-row').count()) === 3), await listed.innerText())
  check('and says how to go on', (await listed.locator('.turn-note').innerText()) === 'Claude stopped before finishing. Your message starts it again.', await listed.innerText())
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const c = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('http:')).webContents
    c.invalidate()
    await new Promise((r) => setTimeout(r, 500))
    return (await c.capturePage()).toPNG().toString('base64')
  }).catch(() => null)
  if (png) writeFileSync(join(shotsDir, 'scheduled-agent-ended-phone.png'), Buffer.from(png, 'base64'))
} finally {
  if (!(await closeApp(app, 'the schedule'))) failures++
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
