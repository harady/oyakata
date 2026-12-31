// End-to-end check of a scheduled run that is finished, in a terminal whose tab is closed: with words
// typed there and not sent, its agent runs on and the words are there when it is opened again, also
// after the page was loaded again. With nothing typed, or once the words are sent, its agent is
// stopped after a while (an hour; seconds here). Hidden like layout.e2e.mjs.
//
// No real agent is started: the stand-in below draws Claude Code's input box and says through the
// app's hooks when a turn begins and ends.
//
//   pnpm build && node e2e/finished-run-draft.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const RESTS_MS = 4000
// A list of twelve rows, its first one numbered as a menu's is.
const DRAFT = `1. not sent yet${Array.from({ length: 11 }, (_, i) => `/${i + 2}. and more`).join('')}`
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, `import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.351 (Claude Code)'); process.exit(0) }
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const session_id = after('--resume') ?? after('--session-id')
const settings = after('--settings')
const hooks = settings ? JSON.parse(settings.trimStart().startsWith('{') ? settings : readFileSync(settings, 'utf8')).hooks : {}
const hook = async (name, extra) => {
  const url = hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id, ...extra }) }).catch(() => {})
}
let box = ''
const rule = '─'.repeat(60)
// A "/" typed begins a new row of the box.
const draw = () => process.stdout.write('\\x1b[2J\\x1b[Hstand-in ready\\r\\n' + rule + '\\r\\n❯ ' + box.split('/').join('\\r\\n  ') + '\\r\\n' + rule + '\\r\\n  [Opus 5.5]')
process.stdout.write('\\x1b[?2004h')
draw()
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8').on('data', (data) => {
  for (const part of data.replace(/\\x1b\\[20[01]~/g, '').replace(/\\x1b\\[[A-Z?0-9;]*/g, '').split(/(\\r)/)) {
    if (part !== '\\r') { box += part; continue }
    if (!box) continue
    appendFileSync(${JSON.stringify(join(userData, 'sent.log'))}, JSON.stringify({ pid: process.pid, said: box }) + '\\n')
    box = ''
    void hook('UserPromptSubmit').then(() => setTimeout(() => void hook('Stop', { background_tasks: [], session_crons: [] }), 400))
  }
  draw()
})
`)
const conversation = (n) => `00000000-0000-4000-8000-00000000000${n}`
const session = (id, title, n, more = {}) => ({ id, vendor: 'claude', cwd: work, title, createdAt: n, view: 'terminal', vendorSessionId: conversation(n), ...more })
const saved = join(userData, 'claude-home', 'projects', 'work')
mkdirSync(saved, { recursive: true })
for (const n of [1, 2, 3]) writeFileSync(join(saved, `${conversation(n)}.jsonl`), JSON.stringify({ type: 'user', sessionId: conversation(n), cwd: work, message: { role: 'user', content: 'Earlier' } }) + '\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  sessions: [session('s_plain', 'Plain run', 1, { scheduledTask: 't_1' }), session('s_typed', 'Typed run', 2, { scheduledTask: 't_1' }), session('s_hand', 'By hand', 3)],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_plain', tabs: ['s_plain', 's_typed', 's_hand'] } }],
  settings: { commands: { claude: `node "${standIn.replaceAll('\\', '/')}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const sent = () => {
  try {
    return readFileSync(join(userData, 'sent.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
const pidOf = (said) => sent().find((s) => s.said === said)?.pid
const runs = (pid) => !!pid && alive(pid)

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_FINISHED_RUN_MS: String(RESTS_MS) },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  const row = (name) => page.locator('.sidebar .session', { hasText: name })
  const sleeping = async (name) => (await row(name).getByText('Sleeping', { exact: true }).count()) === 1
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  const open = async (name) => {
    await row(name).click()
    await page.locator('.pane .tab.active, .pane [role="tab"][aria-selected="true"]', { hasText: name }).first().waitFor()
    await until(async () => (await screen()).includes('stand-in ready'), 40_000)
    await page.locator('.pane .xterm').first().click()
  }
  const say = async (name, text) => {
    await open(name)
    await page.keyboard.type(text)
    await until(async () => (await screen()).includes(text))
    await page.keyboard.press('Enter')
    check(`${name} answers`, await until(() => !!pidOf(text)), JSON.stringify(sent()))
  }
  // Only the tab in front shows its button.
  const close = async (name) => {
    await open(name)
    await page.getByRole('button', { name: `Close tab ${name}` }).click()
  }

  await say('Plain run', 'hello plain')
  await say('Typed run', 'hello typed')
  await page.keyboard.type(DRAFT)
  check('words are typed there', await until(async () => (await screen()).includes('not sent yet')), await screen())
  await close('Plain run')
  await close('Typed run')
  const [plain, typed] = [pidOf('hello plain'), pidOf('hello typed')]
  check('the run with nothing typed is stopped', await until(() => !runs(plain), RESTS_MS * 2 + 15_000))
  check('and its row says it sleeps', await until(() => sleeping('Plain run'), 5000))
  await sleep(RESTS_MS * 2 + 1000)
  check('the one with words typed and not sent runs on', runs(typed) && !(await sleeping('Typed run')))

  // Loaded again, the page has drawn nothing of it.
  await page.reload()
  await page.locator('.sidebar').waitFor()
  await sleep(RESTS_MS * 3)
  check('it runs on after the page was loaded again', runs(typed) && !(await sleeping('Typed run')))
  await open('Typed run')
  check('opened, the words are still there', (await screen()).includes('not sent yet'), await screen())

  await page.keyboard.press('Enter')
  check('they are sent', await until(() => pidOf(DRAFT) === typed), JSON.stringify(sent()))
  // Its turn is over while it is open: the row of one with an answer nobody saw says so instead.
  await sleep(2000)
  await close('Typed run')
  check('and it is stopped then', await until(() => !runs(typed), RESTS_MS * 2 + 15_000))
  check('and its row says it sleeps too', await until(() => sleeping('Typed run'), 5000))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
