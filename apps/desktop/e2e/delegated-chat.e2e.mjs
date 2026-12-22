// End-to-end check of notifications for a chat-only Codex session that works for another agent: a
// turn another session's message started ends quietly; once a person's own message (or a follow-up
// they queued) joins such a turn, its end notifies. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e delegated-chat
//
// Runs hidden like layout.e2e.mjs. No real agent is started: a stand-in for `codex app-server`
// holds a turn asked to "hold" until a message joins it, and a stand-in for Claude Code writes down
// the address its `oyakata` command uses, so the check sends as that session. The chat is out of
// view when its turns end (another workbench is shown): a session in view is never notified.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder('delegated-')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const urlFile = join(userData, 'sender-url.txt')
const sentLog = join(userData, 'sent.log')
const THREAD = '0a0b0c0d-1111-7222-8333-944455566678'

const sender = join(userData, 'sender.mjs')
writeFileSync(
  sender,
  `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(urlFile)}, process.env.OYAKATA_CLI_URL)
process.stdout.write('sender ready\\r\\n')
setInterval(() => {}, 1000)
`,
)
const codex = join(userData, 'fake-codex.mjs')
writeFileSync(
  codex,
  `import { appendFileSync } from 'node:fs'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let turn = null
const begin = () => {
  turn = 'turn-' + ++n
  out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
}
const done = () => {
  const id = turn
  turn = null
  out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id, status: 'completed', error: null } } })
}
let rest = ''
if (process.argv.includes('app-server')) process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    // The person's answer to a request for approval: the turn goes on, then ends.
    if (m.id === 'ask-1' && !m.method) { setTimeout(done, 800); continue }
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: '${THREAD}', cwd: m.params.cwd }, model: 'stand-in' } })
    else if (m.method === 'turn/start') {
      turn = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
      const words = JSON.stringify(m.params.input)
      if (words.includes('needs-a-yes')) setTimeout(() => out({ method: 'item/commandExecution/requestApproval', id: 'ask-1', params: { threadId: '${THREAD}', turnId: turn, itemId: 'cmd', command: 'echo asked', reason: 'Check the asked command' } }), 600)
      else if (!words.includes('hold')) setTimeout(done, 800)
      // Something it left running ends later: a turn of its own, which no one's words started.
      if (words.includes('a quick one')) setTimeout(() => { begin(); setTimeout(done, 2000) }, 4000)
    } else if (m.method === 'turn/steer') {
      out({ id: m.id, result: {} })
      // Long enough for the check to look away before the turn ends.
      setTimeout(done, 3000)
    }
  }
})
`,
)

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_lead', vendor: 'claude', cwd: userData, title: 'Lead', createdAt: 2 },
      { id: 's_chat', vendor: 'codex', cwd: userData, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true },
    ],
    workbenches: [
      { id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [pane('p_1', 's_lead'), pane('p_2', 's_chat')] } },
      { id: 'wb_away', name: 'Away', layout: pane('p_3', null) },
    ],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${sender}'`, codex: `node '${codex}'` } },
  }),
)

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
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8') : '')

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: join(userData, 'codex-home'), CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  check('both sessions run', await until(() => existsSync(urlFile) && sent().includes('thread/start'), 40_000))
  const url = readFileSync(urlFile, 'utf8')
  const send = (text) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_lead', cwd: userData, args: ['session', 'send', '--to', 'Chat', text] }) }).then((r) => r.json())
  /** The computer's notifications of the chat finishing, kept by the app instead of shown (it is hidden). */
  const notes = () => app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).filter((n) => n.title === 'Chat - Codex finished').length)
  const stop = page.locator('.composer .stop:visible')
  const show = async (name) => {
    await page.locator('.workbench', { hasText: name }).first().click()
    await page.waitForTimeout(500)
  }
  const chatStatus = () => page.locator('.sidebar .session', { hasText: 'Chat' }).first().locator('.status').getAttribute('title')
  await show('Away')

  const quick = await send('a quick one')
  check('the message reaches the chat', quick.ok && (await until(() => sent().includes('a quick one'))), JSON.stringify(quick))
  await until(async () => (await chatStatus()) === 'Done')
  await page.waitForTimeout(1500)
  check('the end of a turn another agent asked for does not notify', (await notes()) === 0, String(await notes()))
  check('what it left running ends, and it works on by itself', await until(async () => (await chatStatus()) === 'Working'), String(await chatStatus()))
  await until(async () => (await chatStatus()) === 'Done')
  await page.waitForTimeout(1500)
  check('the end of that turn does not notify either', (await notes()) === 0, String(await notes()))
  // Unread, so bold in the list; but not the person's turn, so not in "Your turn".
  const turn = page.locator('.sidebar .side-turn')
  check('it is unread but not in "Your turn"', (await page.locator('.sidebar .session.unread', { hasText: 'Chat' }).count()) === 1 && (await turn.count()) === 0)

  const held = await send('please hold')
  check('another turn starts for the agent, and goes on', held.ok && (await until(async () => sent().includes('please hold') && (await chatStatus()) === 'Working')), JSON.stringify(held))
  await show('Main')
  await until(async () => (await stop.count()) === 1)
  const box = page.locator('.composer textarea')
  await box.fill('and this from me')
  await box.press('Enter')
  check('the person’s message joins the turn', await until(() => sent().includes('turn/steer') && sent().includes('and this from me')))
  await show('Away')
  check('its end then notifies', await until(async () => (await notes()) === 1), `${await notes()} ${await chatStatus()}`)
  check('and it is in "Your turn", the turn being the person\'s now', await until(async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1')), String(await turn.count()))

  // A picture with no words, added by the person, makes the turn theirs too. Move past the
  // notification cooldown in the app's clock before asking for the next turn.
  await advanceMainTime(app, 6_000)
  const again = await send('please hold again')
  check('a third turn starts for the agent', again.ok && (await until(async () => sent().includes('please hold again') && (await chatStatus()) === 'Working')), JSON.stringify(again))
  const picture = join(userData, 'picture.png')
  writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64'))
  // As the message box sends it.
  const added = await page.evaluate((path) => window.oyakata.streamSend('s_chat', '', [{ path, image: true }], 'composer'), picture)
  check('the person’s picture joins the turn', added === true && (await until(() => sent().includes('localImage'))), String(added))
  check('its end then notifies too', await until(async () => (await notes()) === 2), `${await notes()} ${await chatStatus()}`)

  // So does a queued follow-up. Age the three previous sends past the rate window; this also
  // moves past the notification cooldown for the next turn.
  await advanceMainTime(app, 61_000)
  const last = await send('please hold once more')
  check('a fourth turn starts for the agent', last.ok && (await until(async () => sent().includes('please hold once more') && (await chatStatus()) === 'Working')), JSON.stringify(last))
  const queued = await page.evaluate(async () => {
    await window.oyakata.editCodexFollowUp('s_chat', { kind: 'add', text: 'queued by me', attachments: [] })
    const [first] = await window.oyakata.codexFollowUps('s_chat')
    return !!first && (await window.oyakata.editCodexFollowUp('s_chat', { kind: 'send', id: first.id }))
  })
  check('the person’s follow-up joins the turn', queued && (await until(() => sent().includes('queued by me'))), String(queued))
  check('its end then notifies as well', await until(async () => (await notes()) === 3), `${await notes()} ${await chatStatus()}`)

  // A turn another agent asked for stays theirs when it asks the person for approval on the way: the
  // request is listed, and once the person has allowed it the end of the turn is not.
  await show('Main')
  await show('Away')
  await advanceMainTime(app, 61_000)
  check('the person has seen it, so nothing is listed', await until(async () => (await turn.count()) === 0), String(await turn.count()))
  const asked = await send('needs-a-yes please')
  check('a fifth turn starts and asks for approval', asked.ok && (await until(async () => (await chatStatus()) === 'Needs you')), `${JSON.stringify(asked)} ${await chatStatus()}`)
  check('the request is in "Your turn"', await until(async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1')), String(await turn.count()))
  await turn.click()
  const turnBox = page.getByRole('dialog', { name: 'Your turn' })
  await turnBox.locator('.approval').getByRole('button', { name: 'Yes', exact: true }).click()
  check('allowing it reaches the agent', await until(() => sent().includes('"id":"ask-1"') && sent().includes('accept')), '')
  await page.keyboard.press('Escape')
  await until(async () => (await chatStatus()) === 'Done')
  await page.waitForTimeout(1500)
  check('the end of that turn is not listed', (await turn.count()) === 0, String(await turn.count()))
  check('but is still unread', (await page.locator('.sidebar .session.unread', { hasText: 'Chat' }).count()) === 1)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
