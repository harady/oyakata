// End-to-end check of a chat that goes on at set times (`oyakata schedule add --here`): the person is
// asked with a card in that chat, nothing is made until they confirm, and at its time the prompt is
// sent in that same chat, once it is at rest. Put away, the chat is sent nothing and the task pauses.
// Hidden like layout.e2e.mjs.
//
// No real agent is started: a Claude Code stand-in answers each message, one that says "wait" only
// once a file is there. The check makes the call the agent's command would make, and tells the app
// to look at its tasks as if it were then.
//
//   pnpm build && pnpm e2e schedule-here

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { tomorrowAt } from './scheduledTime.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn()) return true
  return false
}

const log = join(userData, 'started.json')
const got = join(userData, 'got.txt')
const release = join(userData, 'release')
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(fake, `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (!args.includes('-p')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume')
writeFileSync(${JSON.stringify(log)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(folder, { recursive: true })
const record = (o) => appendFileSync(join(folder, id + '.jsonl'), JSON.stringify({ sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid: randomUUID(), parentUuid: null, ...o }) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const settings = JSON.parse(readFileSync(value('--settings'), 'utf8'))
const hook = async (name) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id }) }).catch(() => {})
}
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line)
  if (m.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
  if (m.type !== 'user') return
  const { content } = m.message
  const text = typeof content === 'string' ? content : content.map((c) => c.text ?? '').join('')
  await hook('UserPromptSubmit')
  record({ type: 'user', message: { role: 'user', content } })
  appendFileSync(${JSON.stringify(got)}, JSON.stringify(text) + '\\n')
  const answer = async () => {
    const message = { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Did: ' + text }] }
    record({ type: 'assistant', message })
    out({ type: 'assistant', parent_tool_use_id: null, message })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
  }
  if (!text.includes('wait')) return answer()
  const timer = setInterval(() => { if (existsSync(${JSON.stringify(release)})) { clearInterval(timer); answer() } }, 100)
}).on('close', () => process.exit(0))
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Reviews', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node "${fake}"` } },
}))
const PROMPT = 'Look at the reviews that came overnight'
const messages = () => (existsSync(got) ? readFileSync(got, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const sent = () => messages().filter((m) => m === PROMPT).length

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_E2E_LANGUAGE || 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-config') },
})
let app = await launch()
const lookAt = (at) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
try {
  let page = await app.firstWindow()
  let box = page.locator('.composer textarea').first()
  await box.waitFor({ timeout: 40_000 })
  const say = async (text) => { await box.fill(text); await box.press('Enter') }
  await say('Hello')
  check('the chat answers', await until(async () => (await page.locator('.chat').innerText()).includes('Did: Hello'), 40_000), await page.locator('.chat').innerText())
  let started = JSON.parse(readFileSync(log, 'utf8'))
  const oyakata = (...args) => fetch(started.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: started.session, args, cwd: work }) }).then((r) => r.json())
  const ask = (name, prompt = PROMPT) => oyakata('schedule', 'add', '--here', '--name', name, '--daily', '09:00', '--prompt', prompt)
  const tasks = () => page.evaluate(() => window.oyakata.scheduledTasks())
  let card = page.locator('.schedule-here-card')

  let answer = ask('Morning review')
  check('a card shows in the chat', await until(() => card.isVisible()))
  const text = await card.innerText()
  check('it says when, what is sent, and until when', [PROMPT, 'Morning review', '9:00', '30'].every((w) => text.includes(w)), text)
  check('the chat waits for the person', await until(async () => (await page.locator('.st-needs-approval').count()) > 0))
  check('a second one is not asked meanwhile', !(await ask('Another')).ok)
  await captureWindow(app, join(shotsDir, 'schedule-here-card.png')).catch(() => {})
  check('nothing is made yet', (await tasks()).tasks.length === 0)
  await card.locator('.mini').click()
  check('declined, the agent is told and nothing is made', !(await answer).ok && (await tasks()).tasks.length === 0 && (await until(async () => (await card.count()) === 0)))

  const long = [...Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of what to look at`), 'The very last line'].join('\n')
  answer = ask('Long one', long)
  await until(() => card.isVisible())
  const message = card.locator('.schedule-here-prompt')
  const scroll = await message.evaluate((el) => {
    const bar = el.offsetWidth - el.clientWidth
    const more = el.scrollHeight > el.clientHeight
    el.scrollTop = el.scrollHeight
    return { bar, more, atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 1 }
  })
  check('a long message is all there to read, and shows that it goes on', (await message.innerText()).trim() === long && scroll.more && scroll.bar > 0 && scroll.atEnd, JSON.stringify(scroll))
  check('with the buttons still in reach', await card.locator('.primary').isVisible())
  await captureWindow(app, join(shotsDir, 'schedule-here-long.png')).catch(() => {})
  await card.locator('.mini').click()
  await answer

  answer = ask('Morning review')
  await card.locator('.primary').click()
  check('confirmed, the agent is told', (await answer).ok, JSON.stringify(await answer))
  const [task] = (await tasks()).tasks
  check('the task goes on in this chat, for 30 days', task?.chat?.sessionId === 's_chat' && Math.round((task.chat.until - task.createdAt) / 86_400_000) === 30, JSON.stringify(task))
  check('the agent cannot change what was confirmed', !(await oyakata('schedule', 'edit', 'Morning review', '--prompt', 'Something else')).ok)

  await say('wait for it')
  await until(() => messages().includes('wait for it'))
  await lookAt(tomorrowAt(9, 0, 20))
  await page.waitForTimeout(1500)
  check('at its time, a chat at work is not disturbed', sent() === 0, JSON.stringify(messages()))
  await lookAt(tomorrowAt(9, 0, 40))
  writeFileSync(release, '')
  await until(async () => (await page.locator('.chat').innerText()).includes('Did: wait for it'))
  check('once at rest, it is sent there', await until(() => sent() === 1), JSON.stringify([messages(), await tasks()]))
  check('and answered there, with no other session made', (await until(async () => (await page.locator('.chat').innerText()).includes(`Did: ${PROMPT}`))) && (await page.locator('.sidebar .session').count()) === 1, await page.locator('.chat').innerText())
  await page.waitForTimeout(1500)
  await lookAt(tomorrowAt(9, 2, 0))
  check('once', sent() === 1, JSON.stringify(messages()))

  // The agent asks in a turn of its own, which ends while the card is still open.
  const marks = () => page.locator('.sidebar .session .st-needs-approval').count()
  const turns = async () => (await page.locator('.side-turn .turn-count').count()) > 0
  const cardAtRest = async (name) => {
    rmSync(release)
    await say(`wait: ${name}`)
    await until(() => messages().includes(`wait: ${name}`))
    answer = ask(name).catch(() => null)
    await until(() => card.isVisible())
    writeFileSync(release, '')
    return until(async () => (await page.locator('.chat').innerText()).includes(`Did: wait: ${name}`) && (await card.isVisible()) && !(await page.locator('.composer').innerText()).includes('waiting for approval'))
  }
  check('the turn ends with the card still open', await cardAtRest('Kept open'))
  check('its turn over, the card keeps the session marked and in Your turn', (await marks()) === 1 && (await turns()))
  await page.locator('.side-turn').click()
  check('where the card is', await until(() => page.locator('.your-turn .schedule-here-card').isVisible()))
  await page.locator('.your-turn .palette-head .mini').click()
  await page.reload()
  check('the window loaded again, both are still there', (await until(() => card.isVisible())) && (await until(async () => (await marks()) === 1)))

  await closeApp(app)
  await answer
  // Meanwhile the chat is in another folder here, as after Change working location….
  const moved = join(userData, 'moved')
  mkdirSync(moved)
  const records = (folder) => join(userData, 'claude-config', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
  cpSync(records(work), records(moved), { recursive: true })
  const state = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  state.sessions[0].cwd = moved
  writeFileSync(join(userData, 'state.json'), JSON.stringify(state))
  app = await launch()
  page = await app.firstWindow()
  box = page.locator('.composer textarea').first()
  card = page.locator('.schedule-here-card')
  await box.waitFor({ timeout: 40_000 })
  await page.waitForTimeout(1500)
  check('the app opened again, neither is', (await card.count()) === 0 && (await marks()) === 0 && !(await turns()))

  await say('Hello again')
  await until(async () => (await page.locator('.chat').innerText()).includes('Did: Hello again'), 40_000)
  started = JSON.parse(readFileSync(log, 'utf8'))
  await lookAt(tomorrowAt(9, 0, 20) + 86_400_000)
  check('the chat in another folder here, it is sent there still', (await until(() => sent() === 2)) && (await until(async () => { const [t] = (await tasks()).tasks; return t.enabled && t.cwd === moved })), JSON.stringify([messages(), await tasks()]))
  await until(async () => (await page.locator('.chat').innerText()).split(`Did: ${PROMPT}`).length === 3)
  await cardAtRest('Put away')
  await page.locator('.sidebar .session').first().click({ button: 'right' })
  await page.locator('.session-menu .menu-item', { hasText: 'Archive' }).click()
  check('put away, its card and mark go, and nothing is made', !(await answer).ok && (await until(async () => (await card.count()) === 0 && (await page.locator('.st-needs-approval').count()) === 0 && !(await turns()))) && (await tasks()).tasks.length === 1)
  await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0].archived)
  await lookAt(tomorrowAt(9, 0, 20) + 2 * 86_400_000)
  const after = (await tasks()).tasks[0]
  check('put away, the task pauses and starts nothing', !after.enabled && after.chat.paused === 'gone' && sent() === 2, JSON.stringify([after, messages()]))
} catch (err) {
  check('the check ran to its end', false, String(err?.stack ?? err))
  await captureWindow(app, join(shotsDir, 'schedule-here-failed.png')).catch(() => {})
} finally {
  await closeApp(app)
}
console.log(failed ? `\n${failed} failed` : '\nAll passed')
process.exit(failed ? 1 : 0)
