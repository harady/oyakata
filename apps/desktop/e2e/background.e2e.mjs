// End-to-end check of working in the background: a turn that ends while work the agent started
// in the background goes on (a command run with run_in_background, as its record of the
// conversation says) shows as working in the background, not done: nothing says it finished, the
// computer is kept awake, and it is kept as one to tell, should the app go away, that this work stopped. Once that work ends, the agent
// carries on, and its turn's end is done as ever. A turn that leaves only a monitor is over, and says
// that the monitor goes on; one that its usage limit or an error ended says which. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/background.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. A stand-in for Claude Code posts the app's hooks and writes its
// record of the conversation when a file named after its session says so.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { giveCue, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const cueDir = join(userData, 'cues')
const record = join(userData, 'conversation.jsonl')
for (const dir of [cueDir, join(userData, 'claude-home')]) mkdirSync(dir, { recursive: true })
writeFileSync(record, '')

const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const record = ${JSON.stringify(record)}
const hook = (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', transcript_path: record, ...extra }) }).catch(() => {}) : Promise.resolve()
}
const line = (o) => appendFileSync(record, JSON.stringify(o) + '\\n')
const cue = process.env.OYAKATA_E2E_CUE_DIR + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
let busy = false
setInterval(async () => {
  if (busy || !existsSync(cue)) return
  busy = true
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  // A turn that starts a command in the background and ends while it runs.
  if (what === 'background') {
    await hook('UserPromptSubmit')
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_bg1', name: 'Bash', input: { command: 'npm test', run_in_background: true } }] } })
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_bg1', content: 'Command running in background with ID: b1.' }] }, toolUseResult: { backgroundTaskId: 'b1' } })
    await hook('Stop')
  }
  // The command ends: the agent is told, carries on, and ends its turn.
  if (what === 'background-done') {
    line({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\\n<task-id>b1</task-id>\\n<tool-use-id>toolu_bg1</tool-use-id>\\n<status>completed</status>\\n</task-notification>' })
  }
  if (what === 'stop') await hook('Stop')
  // Turns that end in other ways.
  const ends = {
    subagent: ['Stop', { background_tasks: [{ id: 'a1', type: 'subagent', status: 'running', description: 'Read the docs' }] }],
    monitor: ['Stop', { background_tasks: [{ id: 'm1', type: 'monitor', status: 'running', description: 'CI' }] }],
    limit: ['StopFailure', { error: 'rate_limit', last_assistant_message: "You've hit your session limit · resets " + (new Date().getHours() % 12 || 12) + ':' + String(new Date().getMinutes()).padStart(2, '0') + (new Date().getHours() < 12 ? 'am' : 'pm') }],
    busy: ['StopFailure', { error: 'rate_limit', last_assistant_message: 'API Error: Rate limit reached' }],
    fine: ['Stop', { background_tasks: [] }],
  }
  if (ends[what]) {
    await hook('UserPromptSubmit')
    await hook(...ends[what])
  }
  if (what === 'subagent-done') line({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\\n<task-id>a1</task-id>\\n<status>completed</status>\\n</task-notification>' })
  busy = false
}, 150)
process.stdin.resume()
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_main', vendor: 'claude', cwd: repo, title: 'Main work', createdAt: 1 },
      { id: 's_agent', vendor: 'claude', cwd: repo, title: 'Agent', createdAt: 2 },
    ],
    // The session working in the background is not the one shown, so its turn's end would notify.
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_main', tabs: ['s_main', 's_agent'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { keepAwake: 'agent', commands: { claude: `node '${agent}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const cue = (what) => giveCue(join(cueDir, 's_agent'), what)
const working = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'working-sessions.json'), 'utf8'))
  } catch {
    return []
  }
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_E2E_CUE_DIR: cueDir.replace(/\\/g, '/'),
  },
})
try {
  const page = await app.firstWindow()
  const until = async (fn, timeout = 10_000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
    return false
  }
  const row = () => page.locator('.sidebar .session', { hasText: 'Agent' }).innerText()
  const notifications = () => app.evaluate(() => globalThis.oyakataTestNotifications ?? [])
  const awake = () => page.evaluate(() => window.oyakata.keepAwakeStatus())
  const shot = async (name) => {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 400))
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, `${name}.png`), Buffer.from(png, 'base64'))
  }
  // Shown once so it starts, then back to the other.
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane .tab', { hasText: 'Agent' }).click()
  await until(async () => /stand-in agent ready/.test((await page.locator('.pane .xterm-rows').first().textContent()) ?? ''), 20_000)
  // The person asks for the work: only the end of a turn they asked for is told to them.
  const box = page.locator('.pane .xterm-helper-textarea').first()
  await box.press('x')
  await box.press('Enter')
  await page.locator('.pane .tab', { hasText: 'Main work' }).click()
  await page.waitForTimeout(800)

  cue('background')
  // The list says it in short (In background); its tooltip in full.
  check('a turn that ends with work going on in the background shows as working in the background', await until(async () => /in background/i.test(await row())), await row())
  check('in full where there is room', (await page.locator('.sidebar .session', { hasText: 'Agent' }).locator('.status').getAttribute('title')) === 'Working in background')
  await shot('background-1-in-background')
  await page.waitForTimeout(1500)
  check('it is not said to have finished', !(await notifications()).some((n) => n.sessionId === 's_agent'), JSON.stringify(await notifications()))
  check('nor made unread', !(await page.locator('.sidebar .session.unread', { hasText: 'Agent' }).count()))
  check('the computer is kept awake meanwhile', (await awake()).active === true, JSON.stringify(await awake()))
  const left = () => working().some((one) => one.background === 's_agent')
  check('if the app restarts meanwhile it is told of that work, not asked to go on with its turn', left() && !working().includes('s_agent'), JSON.stringify(working()))

  // The command ends: the agent is told and carries on by itself.
  cue('background-done')
  check('once that work ends, the agent carries on: working', await until(async () => /Working(?! in background)/.test(await row())), await row())
  cue('stop')
  check('its turn then ends as ever: done', await until(async () => (await row()).includes('Done')), await row())
  check('and says it finished', await until(async () => (await notifications()).some((n) => n.sessionId === 's_agent' && n.title.endsWith('finished'))), JSON.stringify(await notifications()))
  check('nothing of it is lost any more should the app restart', !left(), JSON.stringify(working()))
  check('the computer is let sleep again', await until(async () => (await awake()).active === false), JSON.stringify(await awake()))

  // Work its record does not mark, but the end of its turn lists.
  cue('subagent')
  check('a subagent the record does not mark is work in the background too', await until(async () => /in background/i.test(await row())), await row())
  cue('subagent-done')
  check('until it ends', await until(async () => /Working(?! in background)/.test(await row())), await row())

  const tab = () => page.locator('.pane .tab', { hasText: 'Agent' }).locator('.tab-status').getAttribute('aria-label')
  const told = async () => (await notifications()).filter((n) => n.sessionId === 's_agent').map((n) => n.title)
  // A session is told of at most once in 5 seconds.
  const ended = async (what, label, title) => {
    await page.waitForTimeout(5200)
    const before = (await told()).length
    // What Enter in its terminal tells: the person asked for this turn.
    await page.evaluate(() => window.oyakata.notePrompt('s_agent', 'terminal'))
    cue(what)
    check(`${what}: the list says "${label}"`, await until(async () => (await row()).includes(label)), await row())
    check(`${what}: it is told, "${title}"`, await until(async () => (await told()).length > before && (await told()).at(-1).endsWith(title)), JSON.stringify(await told()))
    await shot(`background-2-${what}`)
  }
  const workbench = () => page.locator('.sidebar .workbench .wb-badge').first().innerText()
  await ended('monitor', 'In background', 'finished')
  check('its workbench counts it as done', (await workbench()) === '✓ 1', await workbench())
  check('the tab says so too', (await tab()) === 'Working in background', await tab())
  check('but it is not told after a restart: it only watched', !left(), JSON.stringify(working()))
  check('and the computer may sleep: nothing is at work', (await awake()).active === false, JSON.stringify(await awake()))
  await ended('limit', 'Limit reached', 'reached its limit')
  check('the tab says so too', /^Limit reached\. It resets at \w+ \d+:\d\d [AP]M\.$/.test(await tab()), await tab())
  check('with when it resets, on the row too', (await page.locator('.sidebar .session', { hasText: 'Agent' }).locator('.status').getAttribute('title')) === (await tab()))
  check('and its workbench does not count it as done', (await workbench()) === '! 1', await workbench())
  // Refused for a moment is not the plan's limit.
  await ended('busy', 'Failed', 'failed')
  check('nor one that failed', (await workbench()) === '! 1', await workbench())
  await ended('fine', 'Done', 'finished')
  check('one that went through is done there again', (await workbench()) === '✓ 1', await workbench())
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
