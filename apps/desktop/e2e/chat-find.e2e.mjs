// Ctrl+F finds in a Claude Code chat as it does in a Codex one (codex-chat.e2e.mjs): across the
// whole chat, opening the folded turn a match is in and drawing the part of the chat it is in.
// Here a chat-only Claude session's conversation has a match in an earlier reply of its first turn
// (folded with its steps, and far enough back that the chat has not drawn it) and one in its last
// question: found, the next and the previous, none, and closed with the keyboard back in the box, also
// when the box cannot be written in until a moment later.
//
//   pnpm build && node e2e/chat-find.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-find-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

const oldMatch = 'Earlier 計画 [plan]'
const newMatch = 'Latest 計画 [PLAN]'
const lines = []
const line = (o) => lines.push(JSON.stringify(o))
const question = (id, content) => line({ type: 'user', uuid: id, message: { role: 'user', content } })
const reply = (id, text) => line({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } })
question('u-first', 'An earlier question')
reply('t-first-a', oldMatch)
line({ type: 'assistant', uuid: 'a-first', message: { content: [{ type: 'tool_use', id: 'toolu_first', name: 'Bash', input: { command: 'echo hi', description: 'Say hi' } }] } })
line({ type: 'user', uuid: 'r-first', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_first', content: 'hi' }] } })
reply('t-first-b', 'The final answer to the earlier question')
for (let i = 0; i < 90; i++) {
  question(`u${i}`, `Following question ${i}`)
  reply(`t${i}`, `Following answer ${i}`)
}
question('u-last', newMatch)
const id = randomUUID()
const file = join(projects, `${id}.jsonl`)
writeFileSync(file, lines.join('\n') + '\n')

// A chat-only session's Claude Code: a stand-in that says nothing.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Find', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat')
  const box = chat.locator('.composer textarea')
  await chat.getByText(newMatch, { exact: true }).waitFor({ timeout: 30_000 })
  assert.equal(await chat.getByText(oldMatch, { exact: true }).count(), 0, 'the earlier match starts outside the drawn chat')

  await box.press(command('Control+f'))
  const finder = chat.getByRole('textbox', { name: 'Find in chat' })
  await finder.waitFor({ timeout: 5_000 })
  const current = chat.locator('[data-chat-find-current]')
  const count = () => chat.locator('.ts-count').innerText()
  const found = (text) => page.waitForFunction((expected) => document.querySelector('[data-chat-find-current]')?.textContent.includes(expected), text, { timeout: 5_000 }).then(() => true, () => false)
  // Find starts at what is on the screen, not at the oldest match: the chat stays where it was.
  const atEnd = () => chat.locator('.chat-list').evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  await finder.fill('計画 [plan]')
  assert.ok(await found(newMatch), 'find starts at the match on the screen')
  assert.equal(await count(), '2 / 2')
  assert.ok(await atEnd() < 2, 'the chat has not moved')
  // Every match on the page is marked, faintly but for the one gone to.
  await finder.fill('Following')
  await page.waitForFunction(() => (CSS.highlights.get('chat-find-all')?.size ?? 0) > 3, null, { timeout: 5_000 })
  assert.ok(await atEnd() < 2, 'nor for a word found all down the screen, under the find bar too')
  await finder.fill('計画 [plan]')
  assert.ok(await found(newMatch), 'and back to the one on the screen')
  await finder.press('Shift+F3')
  assert.ok(await found(oldMatch), 'the previous match is the earlier one')
  assert.ok(await current.evaluate((el) => el.closest('details')?.open === true), 'the folded turn it is in is opened')
  assert.equal(await count(), '1 / 2')
  await finder.press(command('Control+g'))
  assert.ok(await found(newMatch), 'the next match is the latest question')
  assert.equal(await count(), '2 / 2')
  await finder.press('Shift+F3')
  assert.ok(await found(oldMatch), 'the previous match is the earlier one again')

  // Scrolled away with find open, the chat stays where it is scrolled to: as the rows drawn change
  // on the way down, and as a reply is written.
  const list = chat.locator('.chat-list')
  const fromEnd = () => list.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  const scrollToEnd = () => list.evaluate(async (el) => {
    for (let step = 0; step < 300 && el.scrollHeight - el.scrollTop - el.clientHeight >= 2; step++) {
      el.scrollTop += Math.round(el.clientHeight * 0.8)
      await new Promise((r) => setTimeout(r, 30))
    }
  })
  const stays = async (when) => {
    await page.waitForTimeout(500)
    const away = await fromEnd()
    assert.ok(away < 60, `the chat stays at the end ${when}: ${away} px from it`)
  }
  await scrollToEnd()
  await stays('it is scrolled to with find open')
  appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 't-written', message: { content: [{ type: 'text', text: 'Written while find is open.' }] } }) + '\n')
  await list.getByText('Written while find is open.', { exact: true }).waitFor({ timeout: 15_000 })
  await stays('as a reply is written')

  // Asked for, a match is gone to again: the next, the previous, and the only one.
  const inView = (text) => page.waitForFunction((expected) => {
    const match = document.querySelector('[data-chat-find-current]')
    const view = document.querySelector('.pane .chat .chat-list').getBoundingClientRect()
    const at = match?.getBoundingClientRect()
    return !!at && match.textContent.includes(expected) && at.bottom > view.top && at.top < view.bottom
  }, text, { timeout: 5_000 }).then(() => true, () => false)
  await finder.press(command('Control+g'))
  assert.ok(await inView(newMatch), 'the next match is in view')
  await finder.press('Shift+F3')
  assert.ok(await inView(oldMatch), 'the previous match, far above, is gone to')
  await finder.fill('Earlier 計画')
  assert.ok(await inView(oldMatch), 'the only match is in view')
  await scrollToEnd()
  await stays('with one match found')
  await finder.press('Enter')
  assert.ok(await inView(oldMatch), 'Enter goes back to the only match')
  await finder.fill('no matching message')
  await page.waitForFunction(() => document.querySelector('.pane .chat .ts-count')?.textContent === 'No results', null, { timeout: 5_000 })
  await finder.press('Escape')
  assert.equal(await finder.count(), 0, 'Escape closes find')
  await page.waitForFunction((el) => document.activeElement === el, await box.elementHandle(), { timeout: 5_000 }) // and the keyboard is back in the message box

  // Closed while the agent is starting, when the box is disabled (made so here: the real moment is too
  // short to meet each time): the keyboard goes to it as it can be written in, unless put elsewhere.
  const enable = (is) => box.evaluate((el, is) => { el.disabled = !is }, is)
  const closeEarly = async () => {
    await box.press(command('Control+f'))
    await finder.waitFor({ timeout: 5_000 })
    await enable(false)
    await finder.press('Escape')
    assert.equal(await finder.count(), 0, 'Escape closes find')
  }
  const inBox = () => box.evaluate((el) => document.activeElement === el)
  await closeEarly()
  assert.equal(await inBox(), false, 'a box that cannot be written in has no keyboard')
  await enable(true)
  await page.waitForFunction((el) => document.activeElement === el, await box.elementHandle(), { timeout: 5_000 })
  await closeEarly()
  await chat.locator('.chat-list').click()
  await enable(true)
  await page.waitForTimeout(300)
  assert.equal(await inBox(), false, 'what was pressed meanwhile keeps the keyboard')
  // What is counted and marked is what is on the screen: not the path of a picture, nor the words
  // that tell the agent of an answer. ↑ brings back what the person typed, not what the app wrote.
  const picture = join(work, 'banana.png')
  writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  const more = (uuid, content) => appendFileSync(file, JSON.stringify({ type: 'user', uuid, message: { role: 'user', content } }) + '\n')
  more('u-picture', picture + '\nPeel the banana, then eat the banana')
  more('u-quoting', '> ' + picture + '\n> Peel it\n\nAlready done')
  more('u-typed', 'Typed by hand')
  more('u-answer', 'The person answered your question on item 1 (Release).\nQuestion: Which day?\nAnswer: After lunch')
  for (let end = Date.now() + 15_000; !(await list.getByText('After lunch').count()) && Date.now() < end;) {
    await scrollToEnd()
    await page.waitForTimeout(200)
  }
  await chat.locator('.chat-images img').first().waitFor({ timeout: 15_000 })
  assert.equal(await list.getByText(picture, { exact: false }).count(), 0, 'no path of a picture is on the screen, nor in a quote')
  await box.fill('')
  await box.press('ArrowUp')
  assert.equal(await box.inputValue(), 'Typed by hand')
  // On and on through what was sent before, and back down to the empty box.
  await box.press('ArrowUp')
  const older = await box.inputValue()
  assert.ok(older && older !== 'Typed by hand', 'Up again brings the one before')
  await box.press('ArrowDown')
  assert.equal(await box.inputValue(), 'Typed by hand')
  await box.press('ArrowDown')
  assert.equal(await box.inputValue(), '')
  // Words being typed are not written over, and in several lines the arrows move the caret.
  await box.fill('first line\nsecond line')
  await box.press('ArrowUp')
  await box.press('ArrowUp')
  assert.equal(await box.inputValue(), 'first line\nsecond line')
  await box.fill('')
  // A reply to it quotes the words on the screen.
  const pictured = list.locator('.chat-user', { hasText: 'Peel the banana' })
  await pictured.hover()
  await pictured.getByRole('button', { name: 'Reply' }).click()
  const quoted = chat.locator('.composer-reply-words')
  await quoted.getByText('Peel the banana', { exact: false }).waitFor({ timeout: 5_000 })
  assert.ok(!(await quoted.innerText()).includes('banana.png'), 'the quote does not show the path')
  await chat.getByRole('button', { name: 'Cancel reply' }).click()
  await box.press(command('Control+f'))
  await finder.fill('banana')
  assert.ok(await found('Peel the banana'), 'find goes to the message with the picture')
  assert.equal(await count(), '1 / 2')
  // The mark is drawn on the words themselves, the second one too.
  await finder.press('Enter')
  await page.waitForFunction(() => {
    const marked = [...CSS.highlights.values()].flatMap((highlight) => [...highlight]).map(String)
    return document.querySelector('.pane .chat .ts-count')?.textContent === '2 / 2' && marked.includes('banana')
  }, null, { timeout: 5_000 })
  await finder.fill('answered')
  await page.waitForFunction(() => document.querySelector('.pane .chat .ts-count')?.textContent === 'No results', null, { timeout: 5_000 })
  await finder.press('Escape')
  console.log('chat-find: ok')
} finally {
  await app.close()
}
