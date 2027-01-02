// End-to-end check that what is typed or pasted in a conversation goes into its message box, also
// after a click on the words of a reply or another conversation chosen with the mouse, and that the
// keys of cards, terminals, menus and other boxes stay their own. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs. No real agent: a stand-in that speaks stream-json.
//
//   pnpm build && node e2e/typing-to-composer.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
const project = join(userData, 'projects', 'frontend')
mkdirSync(project, { recursive: true })
writeFileSync(join(project, 'readme.md'), 'hello\n')

const standIn = `const fs = require('fs')
const path = require('path')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const id = args[args.indexOf('--session-id') + 1] || args[args.indexOf('--resume') + 1]
const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
fs.mkdirSync(dir, { recursive: true })
let last = null
const record = (o) => {
  const uuid = require('crypto').randomUUID()
  fs.appendFileSync(path.join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'cli-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let rest = ''
let n = 0
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type !== 'user') continue
    n++
    const said = JSON.stringify(m.message.content)
    record({ type: 'user', message: m.message })
    const ask = (tool_name, input) => out({ type: 'control_request', request_id: 'w' + n, request: { subtype: 'can_use_tool', tool_name, input, tool_use_id: 'toolu_w' + n } })
    if (said.includes('permission please')) { setTimeout(() => ask('Bash', { command: 'npm test', description: 'Run the tests' }), 2500); continue }
    if (said.includes('question please')) { setTimeout(() => ask('AskUserQuestion', { questions: [{ question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'r' }, { label: 'Blue', description: 'b' }], multiSelect: false }] }), 2500); continue }
    const text = said.includes('long please') ? Array.from({ length: 120 }, (_, k) => 'Line ' + k + ' of a long reply.').join('\\n\\n') : 'Reply number ' + n + ' to read.'
    const message = { id: 'a' + n + id, role: 'assistant', content: [{ type: 'text', text }] }
    record({ type: 'assistant', message })
    out({ type: 'assistant', message })
    out({ type: 'result', subtype: 'success', is_error: false, result: 'ok' })
  }
})
`
const fake = join(userData, 'fake-claude.cjs')
writeFileSync(fake, standIn)
const chat = (id, title) => ({ id, vendor: 'claude', cwd: project, title, createdAt: 1, view: 'chat', chatOnly: true })
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [chat('s_one', 'First chat'), chat('s_two', 'Second chat'), chat('s_three', 'Third chat'), chat('s_far', 'Window chat'),
    { id: 's_sh', vendor: 'shell', cwd: project, title: 'Shell', createdAt: 1 }],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.4, 0.4, 0.2], children: [pane('p1', 's_one'), pane('p2', 's_two'), pane('p3', 's_sh')] } },
    { id: 'wb_two', name: 'Other', layout: pane('p9', 's_far') },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${fake}"`, codex: 'sample-not-installed', grok: 'sample-not-installed', antigravity: 'sample-not-installed' } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`)
  if (!ok) failed++
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true
    await wait(100)
  }
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const chatOf = (id) => page.locator(`.chat[data-session-id="${id}"]`)
  const boxOf = (id) => chatOf(id).locator('.composer-box textarea')
  const one = boxOf('s_one')
  const two = boxOf('s_two')
  const inBox = (box) => box.evaluate((el) => el === document.activeElement)
  const focused = () => page.evaluate(() => {
    const el = document.activeElement
    return !el || el === document.body ? 'body' : `${el.tagName.toLowerCase()}.${el.className}`
  })
  const nowhere = () => page.evaluate(() => { document.activeElement?.blur(); window.getSelection()?.removeAllRanges() })
  const say = async (box, words) => {
    await box.fill(words)
    await box.press('Enter')
  }
  const reply = (id, text) => chatOf(id).locator('.chat-list').getByText(text, { exact: true })
  await until(() => one.isEnabled())
  await say(one, 'first prompt')
  await until(() => reply('s_one', 'Reply number 1 to read.').isVisible())
  await until(() => two.isEnabled())
  await say(two, 'first prompt')
  await until(() => reply('s_two', 'Reply number 1 to read.').isVisible())

  await reply('s_one', 'Reply number 1 to read.').click()
  check('after a click on the words of a reply, the box has the keyboard', await until(() => inBox(one), 3000), await focused())
  await page.keyboard.type('abc')
  check('and what is typed is in it', (await one.inputValue()) === 'abc', await one.inputValue())
  await one.fill('')

  await reply('s_two', 'Reply number 1 to read.').click()
  await until(() => inBox(two), 3000)
  await page.keyboard.type('xy')
  check('with two panes, the chosen pane’s box takes it', (await two.inputValue()) === 'xy' && (await one.inputValue()) === '',
    `${await one.inputValue()} | ${await two.inputValue()}`)
  await two.fill('')

  // A selection stays (to be copied), and typing still goes to the box.
  await reply('s_one', 'Reply number 1 to read.').dblclick({ position: { x: 10, y: 8 } })
  await wait(200)
  const selected = () => page.evaluate(() => String(window.getSelection()))
  const word = await selected()
  check('a double click still selects a word', word.trim() === 'Reply', word)
  // The clipboard is the computer's own: only on a test machine is it written over.
  const copies = async (what) => {
    if (!process.env.CI) return
    const words = await selected()
    await app.evaluate(({ clipboard }) => clipboard.writeText(''))
    await page.keyboard.press(command('Control+c'))
    check(`Ctrl+C copies what ${what} selected`, words !== '' && await until(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n') === words, 3000)
      && (await selected()) === words, JSON.stringify(words))
  }
  await copies('a double click')
  await page.keyboard.type('de')
  check('typing with words selected goes into the box', (await one.inputValue()) === 'de', await one.inputValue())
  await one.fill('')

  // A drag over the words selects them, and they stay selected.
  await nowhere()
  const line = await reply('s_one', 'Reply number 1 to read.').boundingBox()
  await page.mouse.move(line.x + 2, line.y + line.height / 2)
  await page.mouse.down()
  await page.mouse.move(line.x + 110, line.y + line.height / 2, { steps: 8 })
  await page.mouse.up()
  await wait(300)
  check('a drag still selects words, and the box leaves them', (await selected()).length > 3 && !(await inBox(one)), JSON.stringify(await selected()))
  await copies('a drag')

  if (process.env.CI) {
    await app.evaluate(({ clipboard }) => clipboard.writeText('pasted words'))
    await one.fill('')
    await two.fill('')
    await nowhere()
    await page.keyboard.press(command('Control+v'))
    check('what was copied is pasted into the box from outside it', await until(async () => (await one.inputValue()) + (await two.inputValue()) === 'pasted words', 3000),
      `${await one.inputValue()} | ${await two.inputValue()}`)
  }
  await one.fill('kept')
  await two.fill('kept')
  await nowhere()
  await page.keyboard.press('Backspace')
  check('Backspace outside takes the box and deletes nothing',
    (await inBox(one) || await inBox(two)) && (await one.inputValue()) === 'kept' && (await two.inputValue()) === 'kept')
  await one.fill('')
  await two.fill('')

  await nowhere()
  await page.keyboard.press('Space')
  check('a space alone stays with the page', (await focused()) === 'body' && (await one.inputValue()) === '' && (await two.inputValue()) === '', await focused())

  // Another conversation chosen with the mouse.
  await page.locator('.sidebar button.session[data-session-id="s_three"]').click()
  const three = boxOf('s_three')
  check('choosing a conversation in the sidebar puts the keyboard in its box', await until(() => inBox(three), 8000), await focused())
  await page.keyboard.type('hi')
  check('and what is typed is there', (await three.inputValue()) === 'hi', await three.inputValue())
  await three.fill('')
  const paneWith = page.locator('.pane.focused')
  await paneWith.locator('.tab-row [role="tab"]').first().click()
  const first = boxOf(await paneWith.locator('.chat[data-session-id]').first().getAttribute('data-session-id'))
  check('so does choosing its tab', await until(() => inBox(first), 8000), await focused())
  await page.locator('.sidebar button.session[data-session-id="s_one"]').click()
  await until(() => inBox(one), 8000)
  await page.keyboard.press('ArrowUp')
  check('Up in the box of a conversation just chosen recalls its last prompt', (await one.inputValue()) === 'first prompt', await one.inputValue())
  await one.fill('')

  await page.locator('.sidebar button.session[data-session-id="s_one"]').click()
  await until(() => inBox(one), 8000)
  await page.keyboard.press('F2')
  const name = page.getByRole('textbox', { name: 'Session name' })
  check('F2 just after a click on a row still renames it', await until(async () => (await name.inputValue()) === 'First chat', 3000), await focused())
  await page.keyboard.press('Escape')
  await until(async () => (await name.count()) === 0)

  // A draft left in the box is not sent by an Enter after a click elsewhere.
  await one.fill('a draft')
  for (const [what, press] of [
    ['on a reply', () => reply('s_one', 'Reply number 1 to read.').click()],
    ['in the sidebar', () => page.locator('.sidebar button.session[data-session-id="s_one"]').click()],
  ]) {
    await nowhere()
    await press()
    await until(() => inBox(one), 8000)
    await page.keyboard.press('Enter')
    await wait(300)
    check(`Enter right after a click ${what} keeps the draft`, (await one.inputValue()) === 'a draft', await one.inputValue())
  }
  await nowhere()
  await reply('s_one', 'Reply number 1 to read.').click()
  await until(() => inBox(one), 3000)
  await one.click()
  await page.keyboard.press('Enter')
  check('with the box pressed, Enter sends it', await until(async () => (await one.inputValue()) === ''), await one.inputValue())
  await until(() => chatOf('s_one').locator('.chat-list').getByText('a draft', { exact: true }).isVisible())
  await wait(500)

  // Other places keep their keys.
  await page.locator('.pane[data-pane-id="p3"] .xterm-screen').click()
  await page.keyboard.type('echo')
  check('a terminal keeps what is typed in it', (await one.inputValue()) === '' && (await two.inputValue()) === '' && (await focused()).includes('xterm'), await focused())
  await reply('s_one', 'Reply number 1 to read.').click()
  await until(() => inBox(one), 3000)
  await page.keyboard.press(command('Control+f'))
  const find = chatOf('s_one').locator('.terminal-search input')
  await find.waitFor()
  await page.keyboard.type('zz')
  check('the find box keeps what is typed in it', (await find.inputValue()) === 'zz' && (await one.inputValue()) === '')
  await page.keyboard.press('Escape')
  await nowhere()
  await chatOf('s_one').getByRole('button', { name: 'Add', exact: true }).click()
  await page.keyboard.type('q')
  check('an open menu keeps its keys', (await one.inputValue()) === '', await one.inputValue())
  await page.keyboard.press('Escape')

  // An input method composes in the box that was given the keyboard by a click.
  await reply('s_one', 'Reply number 1 to read.').click()
  await until(() => inBox(one), 3000)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'きょう', selectionStart: 3, selectionEnd: 3 })
  await cdp.send('Input.insertText', { text: '今日' })
  check('a composition after a click lands whole in the box', (await one.inputValue()) === '今日', await one.inputValue())
  await one.fill('')

  // The list of files for `@` is held back: Enter is not a send meanwhile.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('composer:files')
    ipcMain.handle('composer:files', () => new Promise((done) => setTimeout(() => done(['readme.md']), 2500)))
  })
  await one.click()
  await page.keyboard.type('see @read')
  await page.keyboard.press('Enter')
  await wait(300)
  check('Enter before the list of files has come sends nothing', (await one.inputValue()) === 'see @read', await one.inputValue())
  await until(() => page.locator('.picker').isVisible(), 8000)
  await page.keyboard.press('Enter')
  check('and once it has, Enter picks from it', (await one.inputValue()).startsWith('see @readme.md'), await one.inputValue())
  await one.fill('')

  // Keys that scroll still scroll after a click.
  await say(one, 'long please')
  await until(() => reply('s_one', 'Line 119 of a long reply.').isVisible())
  await wait(800)
  const list = chatOf('s_one').locator('.chat-list')
  const at = () => list.evaluate((el) => Math.round(el.scrollTop))
  await reply('s_one', 'Line 119 of a long reply.').click()
  await until(() => inBox(one), 3000)
  const latest = async () => {
    const button = chatOf('s_one').getByRole('button', { name: 'Jump to the latest' })
    if (await button.isVisible()) await button.click()
    await wait(800)
  }
  const height = () => list.evaluate((el) => el.scrollHeight - el.clientHeight)
  for (const draft of ['', 'a draft']) {
    for (const [key, back] of [['PageUp', true], ['ArrowUp', true], ['Home', true], ['Shift+Space', true], ['PageDown', false], ['ArrowDown', false], ['End', false], ['Space', false]]) {
      await latest()
      await one.fill(draft)
      await nowhere()
      // Each key starts with somewhere to go: from the end, or short of it for the keys that go on.
      await list.evaluate((el, short) => { el.scrollTop = el.scrollHeight - el.clientHeight - short }, back ? 0 : 900)
      await wait(500)
      const box = await list.boundingBox()
      await page.mouse.click(box.x + 40, box.y + box.height / 2)
      await until(() => inBox(one), 3000)
      const was = await at()
      await page.keyboard.press(key)
      const moved = await until(async () => back ? (await at()) < was - 20 : (await at()) > was + 20, 3000)
      check(`${key} just after a click reads on${draft ? ', with a draft in the box' : ''}`, moved && (await one.inputValue()) === draft, `${was} -> ${await at()} of ${await height()}`)
    }
  }
  await one.fill('')
  await latest()
  await reply('s_one', 'Line 119 of a long reply.').click()
  await until(() => inBox(one), 3000)
  await page.keyboard.press('PageUp')
  await wait(500)
  const up = await at()
  await page.keyboard.press('PageUp')
  check('and the next one goes on', await until(async () => (await at()) < up - 100, 3000), `${up} -> ${await at()}`)
  await page.keyboard.type('r')
  check('and typing still goes to the box', (await one.inputValue()) === 'r', await one.inputValue())
  await one.fill('')
  await chatOf('s_one').getByRole('button', { name: 'Jump to the latest' }).click()
  await wait(800)
  await reply('s_one', 'Line 116 of a long reply.').click({ position: { x: 2, y: 8 } })
  await until(() => inBox(one), 3000)
  await reply('s_one', 'Line 118 of a long reply.').click({ modifiers: ['Shift'] })
  await wait(200)
  const range = await selected()
  check('Shift+click still selects from the click before it', range.includes('Line 117'), JSON.stringify(range))
  await copies('a Shift+click')

  // While a card asks, nothing typed or pasted elsewhere goes into the box, and a box that was only
  // given the keyboard by a click hands it back.
  const cli = JSON.parse(readFileSync(join(claudeConfig, 'cli-s_two.json'), 'utf8'))
  const oyakata = (...args) => fetch(cli.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: cli.session, args, cwd: project }) }).then((r) => r.json()).catch(() => {})
  const row = page.locator('.sidebar button.session[data-session-id="s_two"]')
  const words = () => reply('s_two', 'Reply number 1 to read.')
  const cards = [
    ['permission', '.approval', () => say(two, 'permission please'), 'No'],
    ['question', '.question-card', () => say(two, 'question please'), null],
    ['secret', '.secret-card', () => oyakata('secret', 'request', '--label=Token', '--reason=For a check'), 'Decline'],
    ['browser', '.secret-card', () => oyakata('browser', 'open', 'http://localhost:9/'), 'Decline'],
    ['schedule', '.schedule-here-card', () => oyakata('schedule', 'add', '--here', '--name', 'Morning', '--daily', '09:00', '--prompt', 'Look at it'), 'Cancel'],
  ]
  for (const [number, [what, selector, raise, decline]] of cards.entries()) {
    const name = `card ${number + 1}`
    const card = chatOf('s_two').locator(selector)
    for (const how of ['words', 'row']) {
      // The stand-in's own cards come a moment after a message; the rest are asked from outside.
      if (what === 'permission' || what === 'question') await raise()
      else void raise()
      await two.fill('')
      await nowhere()
      if (how === 'words') await words().click()
      else {
        await two.fill('a draft')
        await nowhere()
        await row.click()
      }
      await card.waitFor({ timeout: 20_000 })
      await wait(500)
      check(`${name} takes back a box lent by a click on ${how === 'words' ? 'words' : 'a row, draft and all'}`, !(await inBox(two)), await focused())
      const draft = await two.inputValue()
      await card.click({ position: { x: 8, y: 8 } })
      if (process.env.CI) await app.evaluate(({ clipboard }) => clipboard.writeText('pasted words'))
      if (process.env.CI) await page.keyboard.press(command('Control+v'))
      await page.keyboard.press('x')
      await page.keyboard.press('Backspace')
      // A number answers a question card, as it did.
      if (what !== 'question') await page.keyboard.press('1')
      await wait(300)
      check(`while ${name} shows, what is pasted or typed elsewhere does not go into the box`, (await two.inputValue()) === draft && !(await inBox(two)), `${await two.inputValue()} ${await focused()}`)
      if (what !== 'question') check(`and ${name} is not answered by it`, await card.isVisible())
      if (what === 'question') await page.keyboard.press('1')
      else await card.getByRole('button', { name: decline, exact: true }).first().click()
      await until(async () => (await card.count()) === 0, 10_000)
      await two.fill('')
      await wait(500)
    }
  }

  // A prompt brought back with Up is sent by the first Enter.
  const idle = page.locator('.sidebar button.session[data-session-id="s_one"]')
  await one.fill('')
  await nowhere()
  await idle.click()
  await until(() => inBox(one), 8000)
  await page.keyboard.press('ArrowUp')
  await until(async () => (await one.inputValue()) !== '', 3000)
  await page.keyboard.press('Enter')
  check('a prompt brought back with Up is sent by the first Enter', await until(async () => (await one.inputValue()) === '', 3000), await one.inputValue())
  await wait(800)
  // A first Esc or Enter that did nothing, or a prompt brought back, leaves the box still only lent.
  for (const [how, key] of [['words', 'Escape'], ['words', 'Enter'], ['row', 'ArrowUp']]) {
    await two.fill('')
    await nowhere()
    if (how === 'words') await words().click()
    else await row.click()
    await until(() => inBox(two), 3000)
    await page.keyboard.press(key)
    void oyakata('secret', 'request', '--label=Token', '--reason=For a check')
    const card = chatOf('s_two').locator('.secret-card')
    await card.waitFor({ timeout: 20_000 })
    await wait(500)
    check(`a card that comes after ${key} in a box only lent still takes it back`, !(await inBox(two)), await focused())
    await card.getByRole('button', { name: 'Decline', exact: true }).click()
    await until(async () => (await card.count()) === 0, 10_000)
    await wait(500)
  }

  // A card answered with the keyboard still leaves it to the box.
  await say(two, 'permission please')
  const asked = chatOf('s_two').locator('.approval')
  await asked.waitFor({ timeout: 20_000 })
  await asked.getByRole('button', { name: 'No', exact: true }).first().focus()
  await page.keyboard.press('Enter')
  await until(async () => (await asked.count()) === 0, 10_000)
  check('a card answered with the keyboard gives the box the keyboard', await until(() => inBox(two), 3000), await focused())
  await page.keyboard.type('next')
  check('and what is typed next is there', (await two.inputValue()) === 'next', await two.inputValue())
  await two.fill('')
  await nowhere()

  // A card that closes while the keyboard is in it, not by a press there: the box waits to be pressed.
  // The last, as the stand-in's turn stays open once its question is declined.
  const closings = [
    ['card with a text box', '.secret-card', 'input', 'click', () => void oyakata('secret', 'request', '--label=Token', '--reason=For a check'),
      () => page.evaluate(async () => { for (const r of await window.oyakata.pendingSecrets()) await window.oyakata.answerSecret(r.id, null) })],
    ['card with a text box', '.secret-card', 'input', 'left', () => void oyakata('secret', 'request', '--label=Token', '--reason=For a check'),
      () => page.evaluate(async () => { for (const r of await window.oyakata.pendingSecrets()) await window.oyakata.answerSecret(r.id, null) })],
    ['card with a text box', '.secret-card', 'input', 'Tab', () => void oyakata('secret', 'request', '--label=Token', '--reason=For a check'),
      () => page.evaluate(async () => { for (const r of await window.oyakata.pendingSecrets()) await window.oyakata.answerSecret(r.id, null) })],
    ['question card', '.question-card', 'textarea.question-other', 'click', () => say(two, 'question please'),
      () => page.evaluate(async () => { for (const r of await window.oyakata.pendingApprovals()) await window.oyakata.answerApproval(r.id, { behavior: 'deny' }) })],
  ]
  for (const [what, selector, field, back, raise, closeElsewhere] of closings) {
    const left = back === 'left'
    const how = `${what} closes by itself${left ? ' while the app is left' : ''}`
    await raise()
    const card = chatOf('s_two').locator(selector)
    await card.waitFor({ timeout: 20_000 })
    await card.locator(field).first().click()
    await page.keyboard.type('ab')
    // Leaving the app keeps the keyboard where it was, and it is told it lost it.
    if (left) await page.evaluate(() => document.activeElement?.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    await closeElsewhere()
    await until(async () => (await card.count()) === 0, 10_000)
    if (left) await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')))
    await wait(300)
    // A Tab, as if for the next field, does not end the wait, also a while later.
    if (back === 'Tab') {
      await wait(2500)
      await page.keyboard.press('Tab')
    }
    await page.keyboard.type('REST')
    if (process.env.CI) {
      await app.evaluate(({ clipboard }) => clipboard.writeText('pasted words'))
      await page.keyboard.press(command('Control+v'))
    }
    // (After a Tab, Enter would press what it landed on.)
    if (back !== 'Tab') await page.keyboard.press('Enter')
    await wait(500)
    check(`after a ${how}, the box waits until it is pressed`, (await two.inputValue()) === '' && !(await inBox(two)), `${await two.inputValue()} ${await focused()}`)
    // The person moves the keyboard: by a press, or with Tab into a message box itself.
    if (back === 'Tab') {
      for (let i = 0; i < 8 && !(await page.evaluate(() => !!document.activeElement?.matches('.composer-box textarea'))); i++) await page.keyboard.press('Tab')
    } else await two.click()
    await page.keyboard.type('mine')
    check(`and once ${back === 'Tab' ? 'Tab reaches a box' : 'pressed'}, it takes what is typed (${what}${left ? ', app left' : ''})`, (await two.inputValue()) + (await one.inputValue()) === 'mine', `${await two.inputValue()} | ${await one.inputValue()} ${await focused()}`)
    // Written in the box reached with Tab, the keyboard is the box's again: a card answered with the keyboard gives it back.
    if (back === 'Tab') {
      await two.fill('')
      await page.keyboard.type('permission please')
      await page.keyboard.press('Enter')
      const asks = chatOf('s_two').locator('.approval')
      await asks.waitFor({ timeout: 20_000 })
      await asks.getByRole('button', { name: 'No', exact: true }).first().focus()
      await page.keyboard.press('Enter')
      await until(async () => (await asks.count()) === 0, 10_000)
      check('and after writing there, a card answered with the keyboard gives the box the keyboard', await until(() => inBox(two), 3000), await focused())
    }
    await two.fill('')
    await one.fill('')
    await nowhere()
  }

  // However a card with a text box goes, and whatever was pressed in it before, the box waits until it is pressed.
  const textCard = chatOf('s_two').locator('.secret-card')
  const raiseTextCard = async () => {
    void oyakata('secret', 'request', '--label=Token', '--reason=For a check')
    await textCard.waitFor({ timeout: 20_000 })
    await textCard.locator('input').first().click()
    await page.keyboard.type('ab')
  }
  const closeTextCard = () => page.evaluate(async () => { for (const r of await window.oyakata.pendingSecrets()) await window.oyakata.answerSecret(r.id, null) })
  const afterTextCard = [
    ['its show button was pressed', async () => { await textCard.getByRole('button', { name: 'Show' }).click(); await textCard.locator('input').first().click(); await closeTextCard() }],
    ['Ctrl+← was pressed in its field', async () => { await page.keyboard.press('Control+ArrowLeft'); await closeTextCard() }],
    ['Ctrl+← and a copy are pressed after it went', async () => {
      await closeTextCard()
      await until(async () => (await textCard.count()) === 0, 10_000)
      await page.keyboard.press('Control+ArrowLeft')
      await page.keyboard.press(command('Control+c'))
    }],
    ['it was declined with its button', () => textCard.getByRole('button', { name: 'Decline' }).click()],
    ['it was saved with Enter', () => page.keyboard.press('Enter')],
    ['the find bar was opened from its field and closed after it went', async () => {
      await page.keyboard.press(command('Control+f'))
      await closeTextCard()
      await until(async () => (await textCard.count()) === 0, 10_000)
      await page.keyboard.press('Escape')
    }],
    ['an undo is pressed after it went', async () => {
      await closeTextCard()
      await until(async () => (await textCard.count()) === 0, 10_000)
      await page.keyboard.press(command('Control+z'))
    }],
    // (Enter there would open what it landed on.)
    ['F6 is pressed after it went', async () => {
      await closeTextCard()
      await until(async () => (await textCard.count()) === 0, 10_000)
      await page.keyboard.press('F6')
    }, true],
  ]
  for (const [how, step, noEnter] of afterTextCard) {
    await raiseTextCard()
    await step()
    await until(async () => (await textCard.count()) === 0, 10_000)
    await wait(300)
    await page.keyboard.type('REST')
    if (process.env.CI) {
      await app.evaluate(({ clipboard }) => clipboard.writeText('pasted words'))
      await page.keyboard.press(command('Control+v'))
    }
    if (!noEnter) await page.keyboard.press('Enter')
    await wait(500)
    check(`when ${how}, the box waits until it is pressed`, (await two.inputValue()) === '' && (await one.inputValue()) === '' && !(await inBox(two)), `${await two.inputValue()} | ${await one.inputValue()} ${await focused()}`)
    await two.click()
    await two.fill('')
    await one.fill('')
    await nowhere()
  }

  // Keys pressed in one pane go to its own conversation, not to the chosen pane's.
  await one.click()
  await page.keyboard.press(command('Control+f'))
  const finder = chatOf('s_one').locator('.terminal-search input')
  await finder.waitFor({ timeout: 5000 })
  await finder.fill('Reply')
  await two.click()
  await finder.click()
  await page.keyboard.press('Tab')
  const onFindButton = await page.evaluate(() => !!document.activeElement?.closest('.terminal-search') && document.activeElement?.tagName === 'BUTTON')
  await page.keyboard.type('k')
  check('a key pressed in one pane’s find bar does not go to another pane’s box', onFindButton && (await two.inputValue()) === '', `${onFindButton} ${await two.inputValue()} ${await focused()}`)
  await page.keyboard.press('Escape')
  await one.fill('')

  // A second window: its own box takes what is typed in it.
  const opened = app.waitForEvent('window')
  await page.evaluate(() => void window.oyakata.openWindow('wb_two'))
  const second = await opened
  await second.waitForSelector('.sidebar')
  const far = second.locator('.chat[data-session-id="s_far"] .composer-box textarea')
  await until(() => far.isEnabled())
  await say(far, 'first prompt')
  await until(() => second.locator('.chat-list').getByText('Reply number 1 to read.').isVisible())
  await one.fill('')
  await second.locator('.chat-list').getByText('Reply number 1 to read.').click()
  await until(() => inBox(far), 3000)
  await second.keyboard.type('two')
  check('in a second window, its own box takes it', (await far.inputValue()) === 'two' && (await one.inputValue()) === '', `${await far.inputValue()} | ${await one.inputValue()}`)

  // While the box waits, the panes change without the person (a click the page makes, as when the app itself does it),
  // and the chat is drawn again: it is still the one chosen, and the box goes on waiting.
  await raiseTextCard()
  await closeTextCard()
  await until(async () => (await textCard.count()) === 0, 10_000)
  // A key first, so that the wait has begun before the panes change.
  await page.keyboard.press('ArrowLeft')
  await page.evaluate(() => { window.wasChat = document.querySelector('.chat[data-session-id="s_two"]') })
  const closeTab = (pane) => page.evaluate((pane) => {
    const tab = document.querySelector(`.pane[data-pane-id="${pane}"] .tab`)
    const button = tab?.querySelector('button[aria-label^="Close"], .tab-close, .close')
    if (button instanceof HTMLElement) button.click()
    return !!button
  }, pane)
  // Down to one pane, the chat left is drawn again.
  let closed = true
  for (let i = 0; i < 8 && (await page.locator('.pane').count()) > 1; i++) {
    closed = (await closeTab((await page.locator('.pane[data-pane-id="p3"]').count()) ? 'p3' : 'p1')) && closed
    await wait(700)
  }
  await wait(500)
  closed = closed && (await page.locator('.pane').count()) === 1
  const drawnAgain = await page.evaluate(() => window.wasChat !== document.querySelector('.chat[data-session-id="s_two"]'))
  await page.keyboard.type('REST')
  await page.keyboard.press('Enter')
  await wait(500)
  check('when the panes change and the chat is drawn again, the box still waits', closed && drawnAgain && (await two.inputValue()) === '' && !(await inBox(two)), `${closed} ${drawnAgain} ${await two.inputValue()} ${await focused()}`)
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
