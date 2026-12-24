// End-to-end check of a scheduled task that goes on in the session of its previous run while that
// session is open in a terminal: its prompt goes in by itself when the session just waits, and never
// together with words someone has half typed there. Hidden like layout.e2e.mjs.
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
    box = ''
    void hook('UserPromptSubmit').then(() => setTimeout(() => void hook('Stop'), 400))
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
  tasks: [{ id: 't_1', name: 'Morning look', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: work, prompt: PROMPT, reuseSession: true, createdAt: now - 900_000 }],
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

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-config') },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const screen = page.locator('.pane .xterm-rows')
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in ready'), null, { timeout: 40000 })
  await page.waitForTimeout(1500)
  const runNow = () => page.evaluate(() => window.oyakata.runScheduledTaskNow('t_1'))

  // The session waits, its screen still, nothing typed.
  await runNow()
  check('the prompt goes into a session that just waits', await until(() => sent().includes(PROMPT), 20_000) && all() === JSON.stringify([PROMPT]), all())
  await page.waitForTimeout(2000)

  // Half a message in the box, and more typed after the run began.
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
  await captureWindow(app, join(shotsDir, 'scheduled-draft.png'))
  await page.keyboard.press('Enter')
  check('sent by the person, their words go alone, and the prompt follows as its own message', await until(() => sent().length === before + 2, 40_000) && JSON.stringify(sent().slice(before)) === JSON.stringify(['half typed and more', PROMPT]), all())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
