// End-to-end check of one chat open in two windows: what is typed or queued in one is not lost to the other.
// - Words emptied or sent in one window do not come back to the draft from the other window's box.
// - A message queued in the window that does not look after the terminal, that window then closed, goes as the turn
//   ends, once. Being changed there as the window closed, it comes back to the other window's box with the words
//   written, and the message as it was is not sent.
// - Messages queued in both windows while the agent works are all kept, once each: in the file at once, and after a
//   restart they are there or go to the agent, none twice.
// Hidden like layout.e2e.mjs. No real agent is started: a Claude Code stand-in answers each message but "long work",
// at which it goes on working, and "work a while", which it answers after a few seconds.
//
//   pnpm build && node e2e/chat-two-windows-kept.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}

const data = tempFolder()
const work = join(data, 'work')
mkdirSync(work)
const conv = '11111111-2222-4333-8444-555555555555'
const folder = join(data, 'claude-home', 'projects', work.replace(/[^A-Za-z0-9]/g, '-'))
mkdirSync(folder, { recursive: true })
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)'); process.exit(0) }
const data = ${JSON.stringify(data)}
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? randomUUID()
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const file = join(${JSON.stringify(folder)}, id + '.jsonl')
let last = null
if (existsSync(file)) for (const l of readFileSync(file, 'utf8').trim().split('\\n')) last = JSON.parse(l).uuid
const record = (o) => { const uuid = randomUUID(); appendFileSync(file, JSON.stringify({ parentUuid: last, sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid, ...o }) + '\\n'); last = uuid }
// It says when it works and stops, through the hooks it is given, as Claude Code does.
const hooks = args.includes('--settings') ? JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} : {}
const hook = async (name, extra = {}) => { const url = hooks[name]?.[0]?.hooks?.[0]?.url; if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {}) }
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
void hook('SessionStart')
let rest = '', n = 0
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, 'received.log'), JSON.stringify(text) + '\\n')
    record({ type: 'user', message: { role: 'user', content: text } })
    void hook('UserPromptSubmit', { prompt: text })
    if (text === 'long work') continue
    setTimeout(() => {
      const mid = 'msg_' + process.pid + '_' + ++n
      record({ type: 'assistant', message: { id: mid, role: 'assistant', content: [{ type: 'text', text: 'Finished: ' + text }] } })
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Finished: ' + text }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
      void hook('Stop')
    }, text === 'work a while' ? 4000 : 50)
  }
})
setInterval(() => {}, 1000)
`)
let prev = null
const line = (o) => {
  const l = JSON.stringify({ parentUuid: prev, sessionId: conv, cwd: work, timestamp: new Date().toISOString(), ...o }) + '\n'
  prev = o.uuid
  return l
}
const uid = (n) => `aaaaaaaa-0000-4000-8000-00000000000${n}`
writeFileSync(join(folder, conv + '.jsonl'), [
  line({ type: 'user', uuid: uid(1), message: { role: 'user', content: 'First question' } }),
  line({ type: 'assistant', uuid: uid(2), message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'Done one.' }] } }),
].join(''))
const session = (id, title, createdAt, more = {}) => ({ id, vendor: 'claude', title, view: 'chat', chatOnly: true, cwd: work, createdAt, ...more })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  activeWorkbenchId: 'wb',
  sessions: [session('s_docs', 'Docs', 1, { vendorSessionId: conv }), session('s_other', 'Other', 2)],
  workbenches: [
    { id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_docs', tabs: ['s_docs', 's_other'] } },
    { id: 'wb2', name: 'Second', layout: { kind: 'pane', id: 'p2', sessionId: 's_docs', tabs: ['s_docs'] } },
  ],
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` }, trustedFolders: [work] },
}))
const received = () => {
  try {
    return readFileSync(join(data, 'received.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
const queuedInFile = () => {
  const at = join(data, 'queued-messages.json')
  if (!existsSync(at)) return []
  return (JSON.parse(readFileSync(at, 'utf8')).s_docs?.messages ?? []).map((m) => m.text)
}
const start = async () => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [...rootArgs, appDir],
    env: { ...process.env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  const chat = page.locator('.chat[data-session-id="s_docs"]')
  return { app, page, chat, box: chat.locator('.composer-box textarea') }
}
const open = async (page, title) => {
  await page.locator('.sidebar .session', { hasText: title }).click()
  await page.locator('.pane [role="tab"][aria-selected="true"]', { hasText: title }).waitFor()
}
const ONE = 'queued in the first window'
const TWO = 'queued in the second window'
const LATER = 'queued in a window closed'
const ASKED = 'asked in a window closed'

let t = await start()
try {
  await t.chat.getByText('Done one.').waitFor()
  await until(() => t.box.isEnabled())
  const opened = t.app.waitForEvent('window', { timeout: 15_000 })
  await t.page.evaluate(() => void window.oyakata.openWindow('wb2'))
  let second = await opened
  let chat2 = second.locator('.chat[data-session-id="s_docs"]')
  let box2 = chat2.locator('.composer-box textarea')
  await box2.waitFor({ timeout: 15_000 })
  await until(() => box2.isEnabled())

  const drafts = () => t.page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('oyakata.chatDrafts') ?? '{}')))
  // Words written in the second window, emptied in the first, then other words typed there and emptied too:
  // they do not come back to the draft.
  await box2.pressSequentially('written there')
  await sleep(600)
  await t.page.reload()
  await t.box.waitFor({ timeout: 15_000 })
  await until(async () => (await t.box.inputValue()) === 'written there', 10_000)
  await t.box.fill('')
  await sleep(400)
  await t.box.pressSequentially('second')
  await sleep(400)
  await t.box.fill('')
  await sleep(800)
  check('words written in one window and emptied in the other do not come back', !(await drafts()).includes('written there'), JSON.stringify(await drafts()))
  await box2.fill('')

  // Words the second window only read from the draft: emptied in the first window, then other words typed there
  // and emptied too, they do not come back to the draft.
  await t.box.pressSequentially('sent once')
  await sleep(600)
  await second.reload()
  await box2.waitFor({ timeout: 15_000 })
  await until(async () => (await box2.inputValue()) === 'sent once', 10_000)
  await t.box.fill('')
  await sleep(400)
  await t.box.pressSequentially('second')
  await sleep(400)
  await t.box.fill('')
  await sleep(800)
  check('words another window only read do not come back once taken', !(await drafts()).includes('sent once'), JSON.stringify(await drafts()))
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  check('and the first window\'s box stays empty', await until(async () => (await t.box.inputValue()) === '', 3_000), await t.box.inputValue())
  await box2.fill('')
  // Nor does the start of a message the second window read, once the first window typed on and sent it.
  await t.box.pressSequentially('please look')
  await sleep(600)
  await second.reload()
  await box2.waitFor({ timeout: 15_000 })
  await until(async () => (await box2.inputValue()) === 'please look', 10_000)
  await t.box.pressSequentially(' at the build')
  await sleep(400)
  await t.box.press('Enter')
  await until(() => received().includes('please look at the build'))
  await sleep(1000)
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  check('the start of a message sent from the other window does not come back', await until(async () => (await t.box.inputValue()) === '', 3_000) && !(await drafts()).includes('please look'), JSON.stringify({ box: await t.box.inputValue(), drafts: await drafts() }))
  await box2.fill('')

  // Each window writes its own words; the second empties its box: the first keeps its words, also after another tab.
  await t.box.pressSequentially('first words')
  await sleep(400)
  await box2.pressSequentially('second words')
  await sleep(400)
  await box2.fill('')
  await sleep(800)
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  check('words one window wrote stay there when the other empties its own', await until(async () => (await t.box.inputValue()) === 'first words', 3_000), await t.box.inputValue())
  await t.box.fill('')

  // Words begun in the first window, read in the second and written on there: they are the second's now.
  const begunInFirst = async (words) => {
    await box2.fill('')
    await t.box.fill('')
    await sleep(300)
    await t.box.pressSequentially(words)
    await sleep(600)
    await second.reload()
    await box2.waitFor({ timeout: 15_000 })
    return until(async () => (await box2.inputValue()) === words, 10_000)
  }
  const readThere = await begunInFirst('please check')
  await box2.press('End')
  await box2.pressSequentially(' the tests')
  await sleep(400)
  await box2.press('Enter')
  await until(() => received().includes('please check the tests'))
  await sleep(1000)
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  check('words begun in one window and sent from the other do not come back in the first', readThere && (await until(async () => (await t.box.inputValue()) === '', 3_000)), await t.box.inputValue())
  const readAgain = await begunInFirst('a plan')
  await box2.press('End')
  await box2.pressSequentially(' with two steps')
  await sleep(600)
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  await sleep(500)
  const shown = await t.box.inputValue()
  await t.box.press('End')
  await t.box.pressSequentially('!')
  await sleep(600)
  check('words begun in one window and written on in the other show there as written on, and stay so', readAgain && shown === 'a plan with two steps' && (await drafts()).includes('a plan with two steps!'), JSON.stringify({ shown, drafts: await drafts() }))
  // Typed over all at once in the second window, and sent from there.
  const readOnce = await begunInFirst('an old plan')
  await box2.fill('a new plan')
  await sleep(600)
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  await sleep(500)
  const over = await t.box.inputValue()
  await box2.press('Enter')
  await until(() => received().includes('a new plan'))
  await sleep(1000)
  await open(t.page, 'Other')
  await open(t.page, 'Docs')
  check('words begun in one window and typed over in the other show there as typed over, and not once sent', readOnce && over === 'a new plan' && (await until(async () => (await t.box.inputValue()) === '', 3_000)), JSON.stringify({ over, box: await t.box.inputValue() }))
  await t.box.fill('')
  await box2.fill('')

  // Queued in the second window, which does not look after the terminal, and that window closed: the message goes
  // as the turn ends, once, not when the first window next takes up another terminal.
  await t.box.fill('work a while')
  await t.box.press('Enter')
  await until(() => received().includes('work a while'))
  await sleep(500)
  await box2.fill(LATER)
  await box2.press(command('Control+Enter'))
  await until(() => queuedInFile().includes(LATER))
  await second.close()
  check('a message queued in a window closed goes as the turn ends', await until(() => received().includes(LATER), 15_000), JSON.stringify({ received: received(), file: queuedInFile() }))
  await sleep(2000)
  check('and once', received().filter((r) => r === LATER).length === 1, JSON.stringify(received()))
  const reopen = async () => {
    const reopened = t.app.waitForEvent('window', { timeout: 15_000 })
    await t.page.evaluate(() => void window.oyakata.openWindow('wb2'))
    second = await reopened
    chat2 = second.locator('.chat[data-session-id="s_docs"]')
    box2 = chat2.locator('.composer-box textarea')
    await box2.waitFor({ timeout: 15_000 })
    await until(() => box2.isEnabled())
  }
  await reopen()
  // The same, the message being changed there as the window closed.
  await sleep(700)
  await t.box.fill('work a while')
  await t.box.press('Enter')
  await until(() => received().filter((r) => r === 'work a while').length === 2)
  await sleep(500)
  await box2.fill(ASKED)
  await box2.press(command('Control+Enter'))
  await chat2.locator('.queued-message-row', { hasText: ASKED }).getByRole('button', { name: 'Edit', exact: true }).click()
  await second.getByRole('textbox', { name: 'Edit queued message' }).fill(ASKED + ', rewritten')
  await sleep(500)
  await second.close()
  check('a message being changed in a window closed comes back to the other window\'s box as written', await until(async () => (await t.box.inputValue()).includes(ASKED + ', rewritten'), 10_000), await t.box.inputValue())
  await sleep(5000)
  check('and the message as it was is not sent', !received().includes(ASKED), JSON.stringify(received()))
  await t.box.fill('')
  await reopen()

  // Queued in both windows while the agent works.
  await t.box.fill('long work')
  await t.box.press('Enter')
  await until(() => received().includes('long work'))
  await sleep(1000)
  await t.box.fill(ONE)
  await t.box.press(command('Control+Enter'))
  await until(() => queuedInFile().includes(ONE))
  await box2.fill(TWO)
  await box2.press(command('Control+Enter'))
  check('what both windows queued is kept', await until(() => queuedInFile().includes(ONE) && queuedInFile().includes(TWO), 8_000), JSON.stringify(queuedInFile()))
  // The second window loaded again: it has its own back, and the first keeps its.
  await second.reload()
  await box2.waitFor({ timeout: 15_000 })
  check('the second window loaded again shows its own', await until(async () => (await chat2.locator('.chat-sent', { hasText: TWO }).count()) > 0, 10_000))
  check('and both stay in the file, once each', await until(() => queuedInFile().filter((x) => x === ONE).length === 1 && queuedInFile().filter((x) => x === TWO).length === 1, 5_000), JSON.stringify(queuedInFile()))
  check('and the first window still has its own', (await t.chat.locator('.chat-sent', { hasText: ONE }).count()) > 0)
} finally {
  await closeApp(t.app)
}
check('and stays in the file as the app closes', queuedInFile().includes(ONE) && queuedInFile().includes(TWO), JSON.stringify(queuedInFile()))

t = await start()
try {
  await t.chat.waitFor()
  // Each either waits in the queue or has gone to the agent: none lost, none twice. Both windows open again, and
  // the one drawn first takes up the whole queue, so a message may wait in either: count it across all of them.
  const place = async (text) => {
    const sent = received().filter((r) => r === text).length
    let shownIn = 0
    for (const page of t.app.windows()) {
      const chat = page.locator('.chat[data-session-id="s_docs"]')
      if ((await chat.locator('.chat-sent', { hasText: text }).count().catch(() => 0)) > 0) shownIn++
    }
    return { sent, shownIn }
  }
  const kept = async () => {
    const [one, two] = [await place(ONE), await place(TWO)]
    return [one, two].every((p) => p.sent === 1 || (p.sent === 0 && p.shownIn === 1))
  }
  check('after a restart, both are queued or given to the agent', await until(kept, 30_000), JSON.stringify({ one: await place(ONE), two: await place(TWO), received: received() }))
  await sleep(3000)
  check('and none twice', received().filter((r) => r === ONE).length <= 1 && received().filter((r) => r === TWO).length <= 1, JSON.stringify(received()))
} finally {
  await closeApp(t.app)
}
process.exit(failed ? 1 : 0)
