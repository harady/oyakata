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
  // A part not read comes a moment later, as from a long file: another message can be picked meanwhile.
  OYAKATA_TEST_CHAT_PART_MS: '2000',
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
  const add = (entry) => appendFileSync(file, JSON.stringify(entry) + '\n')
  // At the end, as a reply grows and no message of the person's comes: the marks are not drawn again.
  await page.evaluate(() => {
    window.railChanges = 0
    new MutationObserver((changes) => { window.railChanges += changes.length }).observe(document.querySelector('.pane .chat .chat-rail'), { subtree: true, childList: true, attributes: true, characterData: true })
  })
  for (let i = 0; i < 5; i++) {
    add({ type: 'assistant', uuid: `t-grow-${i}`, message: { content: [{ type: 'text', text: `Still at work, step ${i}.` }] } })
    await list.getByText(`Still at work, step ${i}.`, { exact: true }).waitFor({ timeout: 15_000 })
  }
  assert.equal(await page.evaluate(() => window.railChanges), 0, 'the marks are not drawn again as a reply grows')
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
  assert.ok(await chat.locator('.chat-rail-marks').evaluate((el) => el.offsetHeight <= 30 * 9 + 4 && el.offsetHeight <= el.closest('.chat').clientHeight), 'the marks fit the pane')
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
  add({ type: 'assistant', uuid: 't-live', message: { content: [{ type: 'text', text: 'The answer went on.' }] } })
  await rows.last().getByText('The answer went on.').waitFor({ timeout: 15_000 })
  add({ type: 'user', uuid: 'u-live', message: { role: 'user', content: 'Asked with the list open' } })
  await rows.last().getByText('Asked with the list open').waitFor({ timeout: 15_000 })
  assert.equal(await rows.count(), TURNS + 2, 'the list has the new message')

  // A message just above the end, drawn or not: gone to, and left there as a reply is written.
  await rows.filter({ hasText: `Question number ${TURNS - 5}` }).click()
  assert.ok(await atTop(`Question number ${TURNS - 5}`), 'pressed, a message is gone to')
  // The steps of its turn, folded, hold nothing on the page: gone to all the same, and opened, the message stays where it is.
  const stepsBelow = () => page.evaluate((expected) => {
    const view = document.querySelector('.pane .chat .chat-list')
    const rows = [...view.children]
    const at = rows.findIndex((el) => el.textContent.includes(expected))
    const steps = rows.slice(at + 1, at + 3).find((el) => el.matches('details.turn-steps'))
    if (!steps) return null
    if (!steps.open) steps.dataset.testBelow = '1'
    return { open: steps.open, held: steps.querySelector('.turn-steps-body')?.childElementCount ?? 0 }
  }, `Question number ${TURNS - 5}`)
  const folded = await stepsBelow()
  assert.ok(folded && !folded.open && folded.held === 0, `its turn is folded and holds nothing: ${JSON.stringify(folded)}`)
  await list.locator('details.turn-steps[data-test-below] > summary').click()
  await page.waitForFunction(() => document.querySelector('details.turn-steps[data-test-below]')?.querySelector('.turn-steps-body')?.childElementCount > 0, null, { timeout: 5_000 })
  assert.ok(await atTop(`Question number ${TURNS - 5}`), 'opened, its steps come below it and the message stays at the top')
  await list.locator('details.turn-steps[data-test-below] > summary').click()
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

  // Picked while one in a part not read is still being read: the last pick is gone to, and the part read for the first is let go.
  const pick = async (text) => {
    await page.mouse.move(5, 5)
    await marks.hover()
    await rows.filter({ hasText: text }).click()
  }
  assert.ok(await list.getByText('Question number 4', { exact: true }).count() > 0, 'the message picked second is read already')
  await pick(`Question number ${TURNS - 5}`)
  await pick(/^Question number 4(?!\d)/)
  assert.ok(await atTop('Question number 4'), 'the message picked last is gone to')
  await page.waitForTimeout(3000)
  assert.ok(await atTop('Question number 4'), 'and stays at the top when the part read for the first comes')
  assert.equal(await list.getByText(`Question number ${TURNS - 5}`, { exact: true }).count(), 0, 'the part read for the first does not replace what is shown')

  // With the keyboard: opened, moved, picked; and Esc closes it.
  await marks.focus()
  await page.keyboard.press('Enter')
  await page.locator('.chat-rail-list').waitFor()
  await page.keyboard.press('ArrowDown')
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.chat-rail-list')), 'the arrow keys move into the list')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.chat-rail-list').count(), 0, 'Esc closes the list')
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('chat-rail-marks')), 'and the keyboard is back on the marks')

  // Each mark goes to its message: the first, in a part not read, and the last.
  const pressMark = async (last) => {
    await page.mouse.move(5, 5)
    const box = await marks.boundingBox()
    const count = Math.round((box.height - 4) / 9)
    await page.mouse.click(box.x + 12, box.y + 2 + (last ? count - 1 : 0) * 9 + 4.5)
  }
  await pressMark(false)
  assert.ok(await atTop('Question number 0'), 'the first mark goes to the first message')
  await pressMark(true)
  // The last is near the end, and cannot be scrolled to the top: in view, then.
  assert.ok(await page.waitForFunction(() => {
    const view = document.querySelector('.pane .chat .chat-list')
    const row = [...view.children].find((el) => el.textContent.includes('Asked with the list open'))
    if (!row) return false
    const box = row.getBoundingClientRect()
    const shown = view.getBoundingClientRect()
    return box.top >= shown.top - 20 && box.bottom <= shown.bottom + 20
  }, null, { timeout: 15_000 }).then(() => true, () => false), 'the last mark goes to the last message')

  // At the full chat width, chosen with the chat open, the text leaves room for the marks beside it.
  await page.mouse.move(5, 5)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('radiogroup', { name: 'Chat width' }).getByRole('radio', { name: 'Full', exact: true }).click()
  await page.keyboard.press('Escape')
  const clear = () => page.evaluate(() => {
    const rail = document.querySelector('.pane .chat .chat-rail-marks')?.getBoundingClientRect()
    const rows = [...document.querySelectorAll('.pane .chat .chat-list > :not(.chat-history-space)')].map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0)
    const right = Math.max(...rows.map((r) => r.right))
    return { ok: !!rail && rows.length > 2 && rows[0].width > 960 && right <= rail.left, right, rail: rail?.left }
  })
  let beside = await clear()
  for (let i = 0; i < 50 && !beside.ok; i++) {
    await page.waitForTimeout(100)
    beside = await clear()
  }
  assert.ok(beside.ok, `the marks stand beside the text at the full width: ${JSON.stringify(beside)}`)

  // A narrow chat: no marks.
  await chat.evaluate((el) => { el.style.maxWidth = '480px' })
  await page.waitForFunction(() => !document.querySelector('.chat-rail'), null, { timeout: 5_000 })
  console.log('message-rail: ok')
} finally {
  await app.close()
}
