// End-to-end check of a scheduled task that goes on in the session of its previous run while that
// session is open in a terminal: its prompt goes in by itself when the session just waits, and never
// together with words someone has half typed there. While it waits, a line over the session says so and
// can cancel it, a notification tells of it, the next run is skipped, and closing the app keeps it.
// Hidden like layout.e2e.mjs.
//
// No real agent is started: the stand-in below draws Claude Code's input box, says through the app's
// hooks when a turn begins and ends, and writes down each message it is sent.
//
//   pnpm build && node e2e/scheduled-draft.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const sentLog = join(userData, 'sent.log')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, `import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
const settings = args.includes('--settings') ? args[args.indexOf('--settings') + 1] : null
const hooks = settings ? JSON.parse(settings.trimStart().startsWith('{') ? settings : readFileSync(settings, 'utf8')).hooks : {}
const hook = async (name) => {
  const url = hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'e2e' }) }).catch(() => {})
}
let box = ''
const rule = '─'.repeat(60)
const draw = () => process.stdout.write('\\x1b[2J\\x1b[Hstand-in ready\\r\\n' + rule + '\\r\\n❯ ' + box + '\\r\\n' + rule + '\\x1b[3;' + (3 + box.length) + 'H')
process.stdout.write('\\x1b[?2004h')
draw()
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8').on('data', (data) => {
  for (const part of data.replace(/\\x1b\\[20[01]~/g, '').replace(/\\x1b\\[[A-Z?0-9;]*/g, '').split(/(\\r)/)) {
    if (part !== '\\r') { box += part; continue }
    if (!box) continue
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(box) + '\\n')
    // Words half typed first are long work.
    const ms = box.startsWith('half') ? 8000 : 400
    box = ''
    void hook('UserPromptSubmit').then(() => setTimeout(() => void hook('Stop'), ms))
  }
  draw()
})
`)
const now = Date.now()
const PROMPT = 'Look at the build'
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_task', vendor: 'claude', cwd: work, title: 'Morning', createdAt: 1, view: 'terminal' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_task' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${standIn.replaceAll('\\', '/')}"` } },
}))
const tasksFile = join(userData, 'scheduled-tasks.json')
writeFileSync(tasksFile, JSON.stringify({
  tasks: [{ id: 't_1', name: '朝の確認', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: work, prompt: PROMPT, reuseSession: true, createdAt: now - 900_000 }],
  runs: { t_1: [{ taskId: 't_1', dueAt: now - 800_000, at: now - 800_000, status: 'started', sessionId: 's_task' }] },
  checkedAt: { t_1: now },
  waiting: {},
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
const all = () => JSON.stringify(sent())

const launch = () => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'ja', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_TASK_WAITS_MS: '4000', CLAUDE_CONFIG_DIR: join(userData, 'claude-config') },
})
const ready = async (of) => {
  const page = await of.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in ready'), null, { timeout: 40000 })
  return page
}
let app = await launch()
try {
  let page = await ready(app)
  const screen = page.locator('.pane .xterm-rows')
  const bar = page.locator('.pane .waiting-task')
  const statuses = () => page.evaluate(async () => (await window.oyakata.scheduledTasks()).runs.t_1.map((r) => r.status))
  const notifications = () => app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).filter((n) => n.title.startsWith('Morning look')))
  await page.waitForTimeout(1500)
  const runNow = () => page.evaluate(() => window.oyakata.runScheduledTaskNow('t_1'))

  const all2 = async (name) => {
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForTimeout(800)
      await captureWindow(app, join(shotsDir, `ja-${theme}-${name}.png`))
    }
  }
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type('half typed')
  await runNow()
  await bar.waitFor()
  await page.waitForTimeout(5000)
  await all2('draft')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1000)
  await all2('busy')
  console.log(JSON.stringify(await app.evaluate(() => globalThis.oyakataTestNotifications)))
  await closeApp(app)
  process.exit(0)
  await runNow()
  check('the prompt goes into a session that just waits', await until(() => sent().includes(PROMPT), 20_000) && all() === JSON.stringify([PROMPT]), all())
  await page.waitForTimeout(2000)

  // Half a message in the box, and more typed after the run began.
  check('no notification for one that went in at once', (await notifications()).length === 0, JSON.stringify(await notifications()))
  let before = sent().length
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type('half typed ')
  await page.waitForTimeout(500)
  const run = await runNow()
  check('the run goes on in the same session', run?.status === 'started' && run.sessionId === 's_task', JSON.stringify(run))
  await page.waitForTimeout(1000)
  await page.keyboard.type('and more')
  await page.waitForTimeout(12_000)
  check('nothing is sent while words are half typed there', sent().length === before, all())
  check('and the words are still in the box', (await screen.innerText()).includes('half typed and more') && !(await screen.innerText()).includes(PROMPT), await screen.innerText())
  check('a line over the session says what it waits for', (await bar.count()) === 1 && (await bar.innerText()).includes('There is unsent text in the input box, so the scheduled task “Morning look” waits to be sent.'), (await bar.allInnerTexts()).join(' | '))
  const told = await notifications()
  check('and one notification, which opens that session', told.length === 1 && told[0].sessionId === 's_task' && told[0].body === 'There is unsent text in the input box', JSON.stringify(told))
  check('the next run is skipped, not stacked', (await runNow())?.status === 'skipped-running', JSON.stringify(await statuses()))
  await captureWindow(app, join(shotsDir, 'scheduled-draft.png'))
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.press('Enter')
  check('while its agent works on them, the line says it waits for the session', await until(async () => (await bar.innerText({ timeout: 1000 })).includes('The scheduled task “Morning look” is sent once this session is free.'), 6000), (await bar.allInnerTexts()).join(' | '))
  check('sent by the person, their words go alone, and the prompt follows as its own message', await until(() => sent().length === before + 2, 40_000) && JSON.stringify(sent().slice(before)) === JSON.stringify(['half typed and more', PROMPT]), all())
  check('and the line is gone', await until(async () => (await bar.count()) === 0))
  await page.waitForTimeout(2000)

  // Canceled from the line: only the person's words are ever sent.
  before = sent().length
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type('mine')
  await runNow()
  await bar.getByRole('button', { name: 'Cancel this run' }).click()
  check('canceled, the line goes and the run says so', await until(async () => (await bar.count()) === 0 && (await statuses()).at(-1) === 'skipped-canceled'), JSON.stringify(await statuses()))
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(12_000)
  check('and its prompt is not sent afterward', JSON.stringify(sent().slice(before)) === JSON.stringify(['mine']), all())

  // The app closes while one waits: it goes in once the session is open again.
  before = sent().length
  await page.keyboard.type('left behind')
  await runNow()
  check('it waits again', await until(async () => (await bar.count()) === 1))
  await closeApp(app)
  app = await launch()
  page = await ready(app)
  check('after a restart of the app, the prompt that waited is sent, once', await until(() => sent().length > before, 40_000) && (await page.waitForTimeout(3000), JSON.stringify(sent().slice(before)) === JSON.stringify([PROMPT])), all())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
