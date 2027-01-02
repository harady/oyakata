// End-to-end check that messages queued in a Codex chat are not lost when the app goes. Restarted
// while the chat runs on (an update, or OYAKATA_KEEP_SESSIONS=1): they go as the turn ends, in order
// and once. Closed with its sessions: they are there, say why they wait, and go when the person says
// so. One being changed as the app closed has what was typed in the message box; one being changed in a
// window still open is left to that window. Hidden like layout.e2e.mjs; no real agent is started: the Codex command is a stand-in.
//
//   pnpm build && node e2e/codex-queue-kept.e2e.mjs

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (data, extra = {}) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', ...extra },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const read = (...path) => {
  try {
    return readFileSync(join(...path), 'utf8')
  } catch {
    return ''
  }
}


const THREAD = '0a0b0c0d-1111-7222-8333-944455566691'
const data = tempFolder()
for (const dir of ['work', 'codex-home']) mkdirSync(join(data, dir))
const model = (slug, name, priority) => ({ slug, display_name: name, visibility: 'list', priority, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }], default_reasoning_level: 'medium', service_tiers: [] })
const models = [model('plain-model', 'Plain Model', 0), model('quick-model', 'Quick Model', 1)]
// A turn "slow" goes on until the file finish is there. The conversation has "sent elsewhere" only once the file write is.
writeFileSync(join(data, 'codex-stand-in.mjs'), `import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: ${JSON.stringify(models)} })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const data = process.env.OYAKATA_E2E_DIR
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-12-24T09-00-00-${THREAD}.jsonl')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const record = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
const threadId = '${THREAD}'
let turn = null
const finish = () => {
  const id = turn
  turn = null
  out({ method: 'item/completed', params: { threadId, turnId: id, item: { type: 'agentMessage', id: 'm-' + id, text: 'Finished ' + id, phase: 'final_answer' } } })
  record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text: 'Finished ' + id }] })
  record('event_msg', { type: 'task_complete', turn_id: id })
  out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
}
const steered = []
// An answer written in two halves; what was sent meanwhile is read after it, and answered in the same turn.
const long = (text) => {
  const id = turn
  const item = (type, id_, more) => out({ method: type, params: { threadId, turnId: id, item: { id: id_, ...more } } })
  const say = (id_, text_) => {
    record('response_item', { type: 'message', role: 'assistant', id: id_, content: [{ type: 'output_text', text: text_ }] })
    item('item/completed', id_, { type: 'agentMessage', text: text_, phase: 'final_answer' })
  }
  const user = (id_, text_) => {
    record('response_item', { type: 'message', role: 'user', id: id_, content: [{ type: 'input_text', text: text_ }] })
    item('item/started', id_, { type: 'userMessage', content: [{ type: 'text', text: text_ }] })
    item('item/completed', id_, { type: 'userMessage', content: [{ type: 'text', text: text_ }] })
  }
  record('event_msg', { type: 'task_started', turn_id: id })
  user('u-' + id, text)
  item('item/started', 'long', { type: 'agentMessage', text: '' })
  out({ method: 'item/agentMessage/delta', params: { threadId, turnId: id, itemId: 'long', delta: 'The first half of the answer' } })
  const waits = setInterval(() => {
    if (!existsSync(join(data, 'finish-long'))) return
    clearInterval(waits)
    out({ method: 'item/agentMessage/delta', params: { threadId, turnId: id, itemId: 'long', delta: ' and the second half.' } })
    say('long', 'The first half of the answer and the second half.')
    steered.forEach((t, i) => user('steered-' + i, t))
    say('after', 'Noted both.')
    turn = null
    record('event_msg', { type: 'task_complete', turn_id: id })
    out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
  }, 50)
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (process.env.OYAKATA_SESSION_ID) appendFileSync(join(data, 'sent.log'), JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      record('session_meta', { id: threadId, cwd: m.params.cwd })
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: turn ? 'active' : 'idle' } } } })
    else if (m.method === 'turn/start') {
      turn = 'turn-' + randomUUID()
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      const once = (name, then) => {
        const waits = setInterval(() => {
          if (!existsSync(join(data, name))) return
          clearInterval(waits)
          then()
        }, 50)
      }
      const taken = () => {
        record('event_msg', { type: 'task_started', turn_id: turn })
        record('response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] })
        if (text.startsWith('slow')) once('finish', finish)
        else setTimeout(finish, 50)
      }
      if (text === 'long answer') long(text)
      else if (text === 'sent elsewhere') once('write', taken)
      else taken()
    } else if (m.method === 'turn/steer') {
      // Held until the answer being written is whole, as Codex does with instant_interrupt off.
      steered.push(m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join(''))
      out({ id: m.id, result: { turnId: turn } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', title: 'Codex chat', view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt: 1, launch: { model: 'plain-model', effort: 'medium' } }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_codex' } }, { id: 'wb_second', name: 'Second', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${join(data, 'codex-stand-in.mjs')}"` : `node '${join(data, 'codex-stand-in.mjs')}'` }, trustedFolders: [join(data, 'work')], continueAfterRestart: false },
}))
const turns = () => read(data, 'sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.method === 'turn/start').map((m) => m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join(''))
const last = (n) => turns().slice(-n).join()
const queued = async (page) => (await page.locator('.codex-follow-ups .codex-follow-up-text').allInnerTexts()).map((t) => t.trim()).join()
const PAUSED = 'Queue paused because Oyakata was closed.'
const says = async (page) => (await page.locator('.composer').innerText()).includes(PAUSED)
const idle = (page) => until(async () => (await page.locator('.composer .stop').count()) === 0)
// Whether the agent's last turn for these words is over, as its record says: the stop button can be gone for a moment
// as the next turn starts, and words sent then go into that turn, not a turn of their own.
const rollout = () => join(data, 'codex-home', 'sessions', '2026', '12', '24', `rollout-2026-12-24T09-00-00-${THREAD}.jsonl`)
const turnOver = (text) => {
  const lines = (existsSync(rollout()) ? readFileSync(rollout(), 'utf8') : '').split('\n').filter(Boolean).map((l) => JSON.parse(l).payload)
  const asked = lines.findLast((p) => p.type === 'message' && p.role === 'user' && p.content?.[0]?.text === text)
  return !!asked && lines.some((p) => p.type === 'task_complete' && 'u-' + p.turn_id === asked.id)
}
const queueTwo = async (page, slow) => {
  rmSync(join(data, 'finish'), { force: true })
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled())
  await box.fill(slow)
  await box.press('Enter')
  check(`a turn is under way: "${slow}"`, await until(() => turns().includes(slow)) && await until(() => page.locator('.composer .stop').isVisible()), turns().join(' | '))
  for (const text of ['then this', 'and this']) {
    await box.fill(text)
    await box.press('Control+Enter')
    await until(async () => (await queued(page)).endsWith(text))
  }
  check('two messages wait in the queue', (await queued(page)) === 'then this,and this', await queued(page))
}

const hosts = new Set()
const hostNow = () => hosts.add(JSON.parse(read(data, 'session-host.json')).pid)
const apps = []
const open = async (keeps) => {
  const app = await launch(data, { OYAKATA_KEEP_SESSIONS: keeps })
  apps.push(app)
  return app
}
try {
  // ---- The chat runs on while the app restarts ----
  let app = await open('1')
  // The first message, sent from a phone or another window: this page learns of it from the conversation only.
  const nothingYet = app.page.locator('.chat-empty', { hasText: 'No messages yet' })
  check('a new chat says it has no messages yet', await until(() => nothingYet.isVisible()))
  await until(() => app.page.locator('.composer textarea').isEnabled())
  await app.page.evaluate(() => void window.oyakata.streamSend('s_codex', 'sent elsewhere', [], 'composer'))
  check('a message sent elsewhere is worked on', await until(() => app.page.locator('.composer .stop').isVisible()))
  // Watched for a while: the conversation is read, with nothing in it, only after the turn began.
  check('and the chat, which does not have it yet, does not say there are none', !(await until(async () => (await nothingYet.count()) > 0, 4000)), await app.page.locator('.chat-empty').innerText().catch(() => ''))
  writeFileSync(join(data, 'write'), '')
  check('it shows once the conversation has it', await until(async () => (await app.page.locator('.chat-list').innerText()).includes('sent elsewhere')))
  await idle(app.page)
  await queueTwo(app.page, 'slow one')
  hostNow()
  await quit(app)
  app = await open('1')
  check('after a restart, they wait there still', await until(async () => (await queued(app.page)) === 'then this,and this'), await queued(app.page))
  await sleep(1500)
  check('with nothing for the person to do, and nothing sent', !(await says(app.page)) && last(1) === 'slow one', turns().join(' | '))
  writeFileSync(join(data, 'finish'), '')
  check('they go as the turn ends, in order', await until(() => last(3) === 'slow one,then this,and this'), turns().join(' | '))
  await sleep(1500)
  check('once each', turns().length === 4 && (await queued(app.page)) === '', turns().join(' | '))
  await idle(app.page)
  await quit(app)

  // ---- The app is closed, and the chat with it ----
  app = await open('0')
  await queueTwo(app.page, 'slow two')
  hostNow()
  await quit(app)
  app = await open('0')
  check('after the app was closed, they are there', await until(async () => (await queued(app.page)) === 'then this,and this'), await queued(app.page))
  check('and say why they wait', await until(() => says(app.page)), await app.page.locator('.composer').innerText())
  await sleep(2500)
  check('nothing goes to the agent unasked', last(1) === 'slow two', turns().join(' | '))
  const resume = app.page.getByRole('button', { name: 'Resume' })
  await until(() => resume.isEnabled())
  await resume.click()
  check('Resume sends them, in order', await until(() => last(3) === 'slow two,then this,and this'), turns().join(' | '))
  check('and nothing waits any more', await until(async () => (await queued(app.page)) === '' && !(await says(app.page))))
  hostNow()
  await idle(app.page)

  // A message sent while an answer is being written waits above the box until Codex reads it.
  const page = app.page
  const box = page.locator('.composer textarea')
  const list = () => page.locator('.chat-list').innerText()
  const cards = async () => (await page.locator('.chat-sent-card').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))
  const lost = async () => (await page.locator('.composer').innerText()).includes('Not delivered?')
  await box.fill('long answer')
  await box.press('Enter')
  check('an answer is being written', await until(async () => (await list()).includes('The first half of the answer')), await list())
  for (const count of [1, 2]) {
    // Typed key by key: the same words put back within moments with no key pressed are dropped, as an
    // input method's repeat is.
    await box.pressSequentially('one more thing')
    await box.press('Enter')
    await until(async () => (await cards()).length === count)
  }
  await sleep(3000)
  const waiting = await cards()
  check('both sends of the same words wait to be read', waiting.length === 2 && waiting.every((c) => c.includes('Waiting to be read') && c.includes('one more thing')), waiting.join(' | '))
  check('what is written of the answer stays, and neither is called undelivered', (await list()).includes('The first half of the answer') && !(await list()).includes('one more thing') && !(await lost()), await list())
  writeFileSync(join(data, 'finish-long'), '')
  check('once read, nothing waits', await until(async () => (await cards()).length === 0 && (await list()).includes('Noted both.')), (await cards()).join(' | '))
  const after = await list()
  const whole = after.indexOf('the second half.')
  check('both are under the whole answer', whole >= 0 && after.indexOf('one more thing') > whole && after.split('one more thing').length === 3 && !(await lost()), after)
  await idle(page)
  await quit(app)

  // ---- Closed while a follow-up is being changed ----
  app = await open('0')
  await queueTwo(app.page, 'slow three')
  hostNow()
  const row = app.page.locator('.codex-follow-ups .queued-message-row', { hasText: 'then this' })
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  await app.page.getByRole('textbox', { name: 'Edit queued message' }).fill('then this, rewritten')
  await quit(app)
  app = await open('0')
  const after3 = app.page
  const typed = () => after3.locator('.composer textarea:not([aria-label="Edit queued message"])').inputValue()
  check('closed while one is changed, after the restart what was written is in the box', await until(async () => (await typed()) === 'then this, rewritten'), await typed())
  check('and the one as it was is not in the queue any more', await until(async () => (await queued(after3)) === 'and this'), await queued(after3))
  await sleep(2000)
  check('and it has not gone to the agent', !turns().some((t) => t.startsWith('then this,')) && last(1) === 'slow three', turns().join(' | '))
  hostNow()
  await quit(app)

  // ---- The follow-up being changed is gone by the time the chat opens ----
  rmSync(join(data, 'queued-messages.json'), { force: true })
  app = await open('0')
  await queueTwo(app.page, 'slow four')
  await app.page.locator('.codex-follow-ups .queued-message-row', { hasText: 'then this' }).getByRole('button', { name: 'Edit', exact: true }).click()
  await app.page.getByRole('textbox', { name: 'Edit queued message' }).fill('then this, once more')
  await quit(app)
  rmSync(join(data, 'queued-messages.json'), { force: true })
  app = await open('0')
  const after4 = app.page
  const box4 = after4.locator('.composer textarea:not([aria-label="Edit queued message"])')
  await until(() => box4.isEnabled())
  await sleep(2000)
  await box4.fill('')
  rmSync(join(data, 'finish'), { force: true })
  await box4.fill('slow five')
  await box4.press('Enter')
  await until(() => turns().includes('slow five') && after4.locator('.composer .stop').isVisible())
  await box4.fill('then this')
  await box4.press('Control+Enter')
  await sleep(2000)
  check('the same words queued later stay queued, and nothing old comes into the box', (await queued(after4)) === 'then this' && (await box4.inputValue()) === '', `${await queued(after4)} / ${await box4.inputValue()}`)
  hostNow()
  await quit(app)

  // ---- Two windows on the chat, a follow-up being changed in one ----
  rmSync(join(data, 'queued-messages.json'), { force: true })
  app = await open('0')
  const one = app.page
  const pages = () => app.browser.contexts()[0].pages().filter((p) => !p.url().endsWith('previous.html'))
  const openSecond = async () => {
    await one.evaluate(() => void window.oyakata.openWindow('wb_second'))
    await until(() => pages().length === 2)
    const page = pages().find((p) => p !== one)
    await page.locator('.composer textarea').first().waitFor()
    await sleep(2000)
    return page
  }
  const boxOf = (page) => page.locator('.composer textarea:not([aria-label="Edit queued message"])')
  const editorOf = (page) => page.getByRole('textbox', { name: 'Edit queued message' })
  const editIn = async (page, from, to) => {
    await page.locator('.codex-follow-ups .queued-message-row', { hasText: from }).getByRole('button', { name: 'Edit', exact: true }).click()
    await editorOf(page).fill(to)
    await sleep(500)
  }
  const queueIn = async (page, text) => {
    await boxOf(page).fill(text)
    await boxOf(page).press('Control+Enter')
    await sleep(1500)
  }
  await queueTwo(one, 'slow six')
  await editIn(one, 'then this', 'then this, in the first')
  let two = await openSecond()
  const untouched = async (name) => check(name, (await editorOf(one).count()) === 1 && (await editorOf(one).inputValue()) === 'then this, in the first' && (await queued(two)).includes('then this') && (await boxOf(one).inputValue()) === '' && (await boxOf(two).inputValue()) === '', `${await editorOf(one).count()} / ${await queued(two)} / ${await boxOf(one).inputValue()} / ${await boxOf(two).inputValue()}`)
  await untouched('a second window opened leaves the change under way to the first')
  await queueIn(two, 'a third one')
  await untouched('and so does a message queued in the second')
  await two.reload()
  await boxOf(two).waitFor()
  await sleep(2000)
  await untouched('and the second loaded again')
  await editorOf(one).press('Tab')
  await one.locator('.codex-follow-ups').getByRole('button', { name: 'Cancel', exact: true }).click()
  // One being changed in a window that is closed is taken up by the one that stays.
  await editIn(two, 'and this', 'and this, in the second')
  await two.close()
  await until(() => pages().length === 1)
  check('a window closed while one is changed, the other has what was written', await until(async () => (await boxOf(one).inputValue()) === 'and this, in the second'), `${await boxOf(one).inputValue()} / ${await queued(one)}`)
  check('and the one as it was has left the queue', !(await queued(one)).includes('and this'), await queued(one))
  await boxOf(one).fill('')
  // The turn ends while one is changed in a window that is then closed: the message as it was is not sent.
  rmSync(join(data, 'queued-messages.json'), { force: true })
  for (const row of await one.locator('.codex-follow-ups').getByRole('button', { name: 'Delete', exact: true }).all()) await row.click().catch(() => {})
  writeFileSync(join(data, 'finish'), '')
  await idle(one)
  const before = turns().length
  await queueTwo(one, 'slow seven')
  two = await openSecond()
  await editIn(two, 'then this', 'then this, as the turn ends')
  writeFileSync(join(data, 'finish'), '')
  await sleep(2000)
  await two.close()
  await until(() => pages().length === 1)
  check('the turn over and the window gone, the other has what was written', await until(async () => (await boxOf(one).inputValue()) === 'then this, as the turn ends'), await boxOf(one).inputValue())
  check('and the message as it was never goes to the agent', await until(() => turns().slice(before).includes('and this')) && !turns().slice(before).includes('then this'), turns().slice(-4).join(' | '))
  await until(() => turnOver('and this'))
  await idle(one)
  await boxOf(one).fill('')
  // Loaded again while one is changed, the turn over: the same.
  const reloadedFrom = turns().length
  await queueTwo(one, 'slow eight')
  await editIn(one, 'then this', 'then this, over a reload')
  writeFileSync(join(data, 'finish'), '')
  await sleep(2000)
  await one.reload()
  await boxOf(one).waitFor()
  check('loaded again while one is changed, the box has what was written', await until(async () => (await boxOf(one).inputValue()) === 'then this, over a reload'), await boxOf(one).inputValue())
  check('and the rest goes, not the message as it was', await until(() => turns().slice(reloadedFrom).includes('and this')) && !turns().slice(reloadedFrom).includes('then this'), turns().slice(-4).join(' | '))
  await until(() => turnOver('and this'))
  await idle(one)
  await boxOf(one).fill('')
  await queueTwo(one, 'slow nine')
  // Both windows open, the change in one: closed and started again, what was written comes back.
  await editIn(one, 'then this', 'then this, over a restart')
  two = await openSecond()
  hostNow()
  await quit(app)
  app = await open('0')
  // Both windows come back, and whichever reads the queue first has it.
  const boxes = () => Promise.all(app.browser.contexts()[0].pages().filter((p) => !p.url().endsWith('previous.html')).map((p) => boxOf(p).first().inputValue().catch(() => '')))
  await until(async () => (await boxes()).includes('then this, over a restart'))
  await sleep(2000)
  const restored = await boxes()
  check('the app closed with the change in one of two windows, it is in one box after the restart', restored.filter((b) => b === 'then this, over a restart').length === 1, JSON.stringify(restored))
  hostNow()
  await quit(app)
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await sleep(1000)
  for (const pid of [...apps.map((a) => a.proc.pid), ...hosts]) if (pid && alive(pid)) process.kill(pid)
}
console.log(failed ? `${failed} failed` : 'codex-queue-kept: ok')
process.exit(failed ? 1 : 0)
