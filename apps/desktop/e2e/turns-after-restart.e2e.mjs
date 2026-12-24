// End-to-end check of "Your turn" after the computer was off: the answers nobody has looked at are still
// counted there and on their workbench's row once their agents were started again, the last answer can be
// read and answered there, and one that was read, or that another start has nothing to say of, is not listed.
//
//   pnpm build && node e2e/turns-after-restart.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. No real agent is started: Claude Code is a stand-in, as a chat and in a terminal.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const claudeHome = join(userData, 'claude-home')
const log = join(userData, 'heard.log')

const agent = join(userData, 'stand-in.mjs')
writeFileSync(agent, `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const id = after('--resume') ?? after('--session-id') ?? crypto.randomUUID()
const settings = after('--settings') ? JSON.parse(readFileSync(after('--settings'), 'utf8')) : {}
const hook = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
const keep = (type, content) => {
  mkdirSync(folder, { recursive: true })
  appendFileSync(join(folder, id + '.jsonl'), JSON.stringify({ type, uuid: crypto.randomUUID(), sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: type, content } }) + '\\n')
}
const chat = args.includes('-p')
const out = (o) => chat && process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
// It answers a while after it was asked, when the person has gone elsewhere.
const turn = (text) => {
  appendFileSync(${JSON.stringify(log)}, process.env.OYAKATA_SESSION_ID + ' ' + text + '\\n')
  keep('user', text)
  void hook('UserPromptSubmit', { prompt: text })
  if (text.startsWith('Take long')) return
  setTimeout(async () => {
    const content = [{ type: 'text', text: 'Answer to: ' + text }]
    keep('assistant', content)
    out({ type: 'assistant', message: { id: 'msg_' + crypto.randomUUID(), role: 'assistant', content } })
    out({ type: 'result', subtype: 'success', is_error: false, result: 'Done' })
    await hook('Stop')
  }, 3000)
}
let rest = ''
process.stdin.setEncoding('utf8')
if (chat) {
  out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
  process.stdin.on('data', (d) => {
    rest += d
    let end
    while ((end = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, end))
      rest = rest.slice(end + 1)
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type === 'user') turn(typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join(''))
    }
  }).on('end', () => process.exit(0))
} else {
  process.stdin.setRawMode?.(true)
  process.stdout.write('stand-in ready\\r\\n')
  process.stdin.on('data', (d) => {
    rest += d
    if (!rest.includes('\\r')) return
    const text = rest.replace(/[^ -~]/g, '')
    rest = ''
    if (text) turn(text)
  })
}
`)
const session = (id, title, more = {}) => ({ id, vendor: 'claude', cwd: work, title, createdAt: 1, ...more })
const chat = { view: 'chat', chatOnly: true }
const unread = { unread: true, personReply: true, yourTurnAt: Date.now() - 12 * 3_600_000 }
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_here', 'Here', chat), session('s_chat', 'A chat', chat), session('s_term', 'A terminal'), session('s_read', 'Looked at', chat),
    // Answered with the last answer still unread, and cut off at that.
    session('s_cut', 'Cut off', { ...chat, ...unread, personPending: true }),
    // In no workbench, so nothing starts it as the app opens; and one put to sleep with its workbench.
    session('s_loose', 'In none', { ...chat, ...unread }), session('s_asleep', 'Asleep', { ...chat, ...unread })],
  workbenches: [
    { id: 'wb_here', name: 'Here now', layout: { kind: 'pane', id: 'p_here', sessionId: 's_here' } },
    { id: 'wb_away', name: 'Away', layout: { kind: 'pane', id: 'p_away', sessionId: 's_chat', tabs: ['s_chat', 's_term', 's_read', 's_cut'] } },
    { id: 'wb_asleep', name: 'Put away', asleep: true, layout: { kind: 'pane', id: 'p_asleep', sessionId: 's_asleep' } },
  ],
  activeWorkbenchId: 'wb_here',
  settings: { commands: { claude: `node "${agent}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const heard = () => (existsSync(log) ? readFileSync(log, 'utf8') : '')
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const start = async () => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [appDir],
    // The sessions end with the app, as they do when the computer goes off.
    env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: join(userData, 'codex-home') },
  })
  const page = await app.firstWindow()
  await page.locator('.workbench-list .workbench').first().waitFor({ timeout: 40_000 })
  return { app, page }
}

let { app, page } = await start()
try {
  const workbench = (name) => page.locator('.workbench-list .workbench', { hasText: name })
  const count = async () => ((await page.locator('.side-turn .turn-count').count()) ? Number(await page.locator('.side-turn .turn-count').innerText()) : 0)
  const badge = async () => ((await workbench('Away').locator('.wb-badge').count()) ? (await workbench('Away').locator('.wb-badge').innerText()).replace(/\D/g, '') : '')
  const statusOf = (id) => page.locator(`.project .session[data-session-id=${id}] .status`).first().getAttribute('title')

  await workbench('Away').click()
  const box = page.locator('.pane .composer-box textarea:visible')
  const ask = async (tab, words) => {
    await page.locator('.pane .tab', { hasText: tab }).click()
    await box.fill(words)
    await box.press('Enter')
    await until(() => heard().includes(words))
  }
  await ask('Looked at', 'to be read')
  await page.getByText('Answer to: to be read').waitFor({ timeout: 20_000 })
  await ask('A chat', 'Which color?')
  await page.locator('.pane .tab', { hasText: 'A terminal' }).click()
  await until(async () => (await page.locator('.pane .xterm-rows:visible').innerText()).includes('stand-in ready'))
  await page.locator('.pane .xterm-helper-textarea').first().pressSequentially('Which size?')
  await page.keyboard.press('Enter')
  await until(() => heard().includes('Which size?'))
  await workbench('Here now').click()
  // A workbench's mark counts the finished turns, looked at or not.
  check('three answers wait', await until(async () => (await count()) === 3 && (await badge()) === '3'), `${await count()} ${await badge()} ${heard()}`)

  const turnAt = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat').yourTurnAt
  await closeApp(app)
  const endedAt = turnAt()
  ;({ app, page } = await start())
  check('they still wait once the computer was off', await until(async () => (await count()) === 3 && (await badge()) === '2', 40_000), `${await count()} ${await badge()}`)
  check('the list says the same of each', (await statusOf('s_chat')) === 'Done' && (await statusOf('s_term')) === 'Done', `${await statusOf('s_chat')} ${await statusOf('s_term')}`)
  check('one cut off after it was answered is not said to be done', await until(async () => (await statusOf('s_cut')) === 'Idle'), String(await statusOf('s_cut')))
  check('one that was read is at rest', await until(async () => (await statusOf('s_read')) === 'Idle'), String(await statusOf('s_read')))
  await captureWindow(app, join(shotsDir, 'turns-after-restart-1.png'))
  await page.locator('.side-turn').click()
  const turns = page.locator('.turn-list')
  check('those that have waited longer come first', await until(async () => (await turns.locator('.turn-title').allInnerTexts()).join() === 'In none,A chat,A terminal'), await turns.innerText())
  check('and say when they ended, not when the app started', (await turns.locator('.turn-meta').first().innerText()).match(/12 ?h ago/) && turnAt() === endedAt, `${await turns.innerText()} ${endedAt} ${turnAt()}`)
  await turns.locator('.turn-pick', { hasText: 'In none' }).click()
  await turns.locator('textarea').first().fill('Go ahead')
  await turns.locator('textarea').first().press('Enter')
  check('one that was not started is started to be answered', await until(() => heard().includes('s_loose Go ahead'), 40_000), heard())
  check('its new answer waits after the others', await until(async () => (await turns.locator('.turn-title').allInnerTexts()).join() === 'A chat,A terminal,In none'), await turns.innerText())
  await turns.locator('li', { hasText: 'In none' }).getByRole('button', { name: 'Mark as read', exact: true }).click()
  await turns.locator('.turn-pick', { hasText: 'A chat' }).click()
  check('with the answer', await until(async () => (await turns.innerText()).includes('Answer to: Which color?')), await turns.innerText())
  await captureWindow(app, join(shotsDir, 'turns-after-restart-2.png'))
  await turns.locator('textarea').first().fill('Blue, please')
  await turns.locator('textarea').first().press('Enter')
  check('it can be answered there', await until(() => heard().includes('s_chat Blue, please')), heard())
  check('and is counted no more while it works', await until(async () => (await turns.locator('.turn-title').allInnerTexts()).join() === 'A terminal', 5_000), await turns.innerText())
  await turns.locator('li', { hasText: 'A terminal' }).getByRole('button', { name: 'Mark as read', exact: true }).click()
  await page.keyboard.press('Escape')
  check('marked as read, the other is at rest', await until(async () => (await statusOf('s_term')) === 'Idle'), String(await statusOf('s_term')))
  check('and the new answer waits', await until(async () => (await count()) === 1 && (await badge()) === '1'), `${await count()} ${await badge()}`)

  // Answered, and cut off at that as the app quits: it is asked to go on, and what comes then is for the person.
  await page.locator('.side-turn').click()
  await turns.locator('.turn-pick', { hasText: 'A chat' }).click()
  await turns.locator('textarea').first().fill('Take long over it')
  await turns.locator('textarea').first().press('Enter')
  await until(() => heard().includes('s_chat Take long over it'))
  await page.keyboard.press('Escape')
  await until(async () => (await count()) === 0)
  await closeApp(app)
  ;({ app, page } = await start())
  check('what comes once it went on waits for the person', await until(async () => heard().includes('s_chat Oyakata restarted') && (await count()) === 1, 60_000), `${await count()} ${heard()}`)
  await page.locator('.side-turn').click()
  const shown = () => page.locator('.turn-list').innerText()
  check('and is what is shown', await until(async () => (await shown()).includes('A chat') && (await shown()).includes('Answer to: Oyakata restarted')), await shown())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
