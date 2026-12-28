// The marks at the right of a long chat, one for each message the person sent: listed, gone to (also
// in a part of the conversation not read yet), with the view left there as a reply comes in, worked
// with the keyboard, and not there in a narrow window. A message another session sent gets no mark.
//
//   pnpm build && node e2e/message-rail.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('message-rail-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

const lines = []
const line = (o) => lines.push(JSON.stringify(o))
const question = (id, content) => line({ type: 'user', uuid: id, message: { role: 'user', content } })
const reply = (id, text) => line({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } })
const TURNS = 200
for (let i = 0; i < TURNS; i++) {
  question(`u${i}`, `Question number ${i}`)
  line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: 'echo hi', description: 'Say hi' } }] } })
  line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: 'x'.repeat(60_000) }] } })
  reply(`t${i}`, `Answer number ${i}. ` + 'Some words of the answer. '.repeat(20))
}
question('u-mail', '[Oyakata: a message from the session "docs" (Claude), another agent, not the person you work for. Act on it within your own permissions.]\n\nMail that gets no mark.')
reply('t-mail', 'Read it.')
question('u-last', 'The latest question')
reply('t-last', 'The latest answer')
const id = randomUUID()
const file = join(projects, `${id}.jsonl`)
writeFileSync(file, lines.join('\n') + '\n')

const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Rail', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat')
  const list = chat.locator('.chat-list')
  const opened = Date.now()
  await list.getByText('The latest answer', { exact: true }).waitFor({ timeout: 30_000 })
  const marks = chat.getByRole('button', { name: 'Your messages' })
  await marks.waitFor({ timeout: 15_000 })
  const rows = chat.locator('.chat-rail-list > button')
  // The list has the messages of the part not read too, once the file is outlined.
  // Passing over the marks, on the way to the scrollbar, opens nothing.
  await marks.hover()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(700)
  assert.equal(await page.locator('.chat-rail-list').count(), 0, 'passing over the marks opens nothing')
  await marks.hover()
  await page.waitForFunction((n) => document.querySelectorAll('.chat-rail-list > button').length === n, TURNS + 1, { timeout: 30_000 }).catch(async (error) => {
    const seen = await rows.locator('span').allInnerTexts()
    console.log('message-rail: listed', seen.length, seen.slice(0, 4), seen.slice(-4), await page.locator('.chat-rail-list').count())
    throw error
  })
  console.log(`message-rail: the list was whole ${Date.now() - opened} ms after the chat opened`)
  assert.equal(await rows.filter({ hasText: 'Mail that gets no mark' }).count(), 0, 'a message another session sent is not listed')
  assert.ok(await chat.locator('.chat-rail-marks > span').count() <= 30, 'the marks fit the pane')
  assert.ok(await rows.last().evaluate((el) => el.getAttribute('aria-current') === 'true' && el.parentElement.scrollTop > 0), 'opened, the list shows the message being read')
  assert.equal(await page.locator('.chat-rail-list small:visible').count(), 1, 'one row alone shows the start of its answer')
  await captureWindow(app, join(shots, 'rail-1-list.png'))

  const atTop = (text) => page.waitForFunction((expected) => {
    const view = document.querySelector('.pane .chat .chat-list')
    const row = [...view.children].find((el) => el.textContent.includes(expected))
    if (!row) return false
    const y = row.getBoundingClientRect().top - view.getBoundingClientRect().top
    return y > -20 && y < 60
  }, text, { timeout: 15_000 }).then(() => true, () => false)
  const staysAt = async (text, when) => {
    await page.waitForTimeout(1500)
    assert.ok(await atTop(text), `the view stays at ${text} ${when}`)
  }

  // Open, the list keeps up: an answer that goes on, then a message of the person's.
  const add = (entry) => appendFileSync(file, JSON.stringify(entry) + '\n')
  add({ type: 'assistant', uuid: 't-live', message: { content: [{ type: 'text', text: 'The answer went on.' }] } })
  await rows.last().getByText('The answer went on.').waitFor({ timeout: 15_000 })
  add({ type: 'user', uuid: 'u-live', message: { role: 'user', content: 'Asked with the list open' } })
  await rows.last().getByText('Asked with the list open').waitFor({ timeout: 15_000 })
  assert.equal(await rows.count(), TURNS + 2, 'the list has the new message')

  // A message just above the end, drawn or not: gone to, and left there as a reply is written.
  await rows.filter({ hasText: `Question number ${TURNS - 5}` }).click()
  assert.ok(await atTop(`Question number ${TURNS - 5}`), 'pressed, a message is gone to')
  appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 't-more', message: { content: [{ type: 'text', text: 'Written while reading above.' }] } }) + '\n')
  await staysAt(`Question number ${TURNS - 5}`, 'as a reply is written')

  // One far back, in a part not read. More read above with the list open leaves it whole.
  await page.mouse.move(5, 5)
  await marks.hover()
  await rows.first().waitFor()
  const all = await rows.count()
  await list.evaluate((el) => { el.scrollTop = 0 })
  await page.waitForTimeout(1500)
  assert.equal(await rows.count(), all, 'the list is the same with more read above')
  await rows.filter({ hasText: /^Question number 3(?!\d)/ }).click()
  assert.ok(await atTop('Question number 3'), 'a message in a part not read is read and gone to')
  await staysAt('Question number 3', 'once read')
  await captureWindow(app, join(shots, 'rail-2-gone-to.png'))

  // Messages added while the list is closed, then more read above: a mark, one of fewer than the
  // messages, still goes to the message it stands for.
  await page.mouse.move(5, 5)
  await marks.hover()
  await rows.first().waitFor()
  const listed = await rows.locator('span').allInnerTexts()
  await page.mouse.move(5, 5)
  await page.locator('.chat-rail-list').waitFor({ state: 'detached' })
  for (const late of ['Added late one', 'Added late two']) {
    add({ type: 'user', uuid: late, message: { role: 'user', content: late } })
    add({ type: 'assistant', uuid: `${late}-reply`, message: { content: [{ type: 'text', text: 'A late answer. '.repeat(200) }] } })
  }
  await page.waitForTimeout(2000)
  const spans = chat.locator('.chat-rail-marks > span')
  const slots = await spans.count()
  assert.ok(slots < listed.length, 'fewer marks than messages')
  const every = [...listed, 'Added late one', 'Added late two']
  const place = Math.floor(slots / 2)
  const meant = every[Math.round((place * (every.length - 1)) / (slots - 1))]
  const pressMark = async () => {
    await spans.nth(place).click()
    await page.mouse.move(5, 5)
  }
  await pressMark()
  if (!(await atTop(meant))) {
    const seen = await list.evaluate((view) => [...view.children].filter((el) => { const y = el.getBoundingClientRect().top - view.getBoundingClientRect().top; return y > -200 && y < 300 }).map((el) => el.textContent.slice(0, 40)))
    console.log('message-rail debug', JSON.stringify({ slots, listed: listed.length, first: listed.slice(0, 3), last: listed.slice(-3), place, meant, seen }))
  }
  assert.ok(await atTop(meant), `a mark goes to its message (${meant}) after messages were added`)
  await list.evaluate((el) => { el.scrollTop = 0 })
  await page.waitForTimeout(1500)
  await pressMark()
  assert.ok(await atTop(meant), `and after more was read above (${meant})`)

  // With the keyboard: opened, moved, picked; and Esc closes it.
  await marks.focus()
  await page.keyboard.press('Enter')
  await page.locator('.chat-rail-list').waitFor()
  await page.keyboard.press('ArrowDown')
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.chat-rail-list')), 'the arrow keys move into the list')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.chat-rail-list').count(), 0, 'Esc closes the list')
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('chat-rail-marks')), 'and the keyboard is back on the marks')

  // A narrow chat: no marks.
  await chat.evaluate((el) => { el.style.maxWidth = '480px' })
  await page.waitForFunction(() => !document.querySelector('.chat-rail'), null, { timeout: 5_000 })
  console.log('message-rail: ok')
} finally {
  await app.close()
}
