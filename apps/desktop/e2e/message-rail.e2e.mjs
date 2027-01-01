// The marks at the right of a long chat, one for each message the person sent: pointed at, the
// message shows in a card beside the pointer, the wheel steps from one to the next and a press goes to
// it; listed and filtered, gone to (also in a part of the conversation not read yet), with the view
// left there as a reply comes in, worked with the keyboard, and not there in a narrow window. A
// message another session sent gets no mark; one that quotes is listed by its own words.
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
  const card = chat.locator('.chat-rail-card')
  /** The whole list, opened from the card. */
  const openList = async () => {
    await page.mouse.move(5, 5)
    await marks.hover()
    await card.waitFor({ timeout: 5_000 })
    await chat.getByRole('button', { name: 'Find in your messages' }).click()
    await rows.first().waitFor({ timeout: 15_000 })
  }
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
  // Passing over the marks, on the way to the scrollbar, opens nothing. The list has the messages of
  // the part not read too, once the file is outlined.
  await marks.hover()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(700)
  assert.equal(await page.locator('.chat-rail-card, .chat-rail-list').count(), 0, 'passing over the marks opens nothing')
  // Resting on them, the card opens, after the wait and not before.
  const entered = Date.now()
  await marks.hover()
  await card.waitFor({ timeout: 5_000 })
  assert.ok(Date.now() - entered >= 300, 'the card waits for the pointer to rest')
  await chat.getByRole('button', { name: 'Find in your messages' }).click()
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
  // (The pointer is on the list, on the row it opened at: the start of an answer shows under that row alone.)
  await rows.last().getByText('The answer went on.').waitFor({ state: 'attached', timeout: 15_000 })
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
  await openList()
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
    await openList()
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

  // Pointed at, the card beside the pointer shows a message; a notch of the wheel steps to the one
  // before, and a press goes to the one it shows. Still on the marks, the pointer opens it again.
  await page.mouse.move(5, 5)
  const railBox = await marks.boundingBox()
  await page.mouse.move(railBox.x + 12, railBox.y + railBox.height / 2)
  await card.waitFor({ timeout: 5_000 })
  const shownAt = async () => Number((await card.locator('.chat-rail-card-foot > span').innerText()).split(' of ')[0])
  const pointed = await shownAt()
  assert.ok(pointed > 50 && pointed < TURNS - 50, `the middle of the marks points at a message in the middle: ${pointed}`)
  await page.mouse.wheel(0, -100)
  await page.waitForFunction((n) => document.querySelector('.pane .chat .chat-rail-card-foot > span')?.textContent.startsWith(`${n} of`), pointed - 1, { timeout: 5_000 })
  const stepped = await card.locator('.here > span').innerText()
  assert.equal(stepped, `Question number ${pointed - 2}`, 'the wheel steps to the message before')
  await page.mouse.down()
  await page.mouse.up()
  assert.ok(await atTop(stepped), 'pressed, the message the card shows is gone to')
  await page.mouse.move(railBox.x + 12, railBox.y + railBox.height / 2 + 4)
  await card.waitFor({ timeout: 5_000 })
  // The wheel opens it too, without the wait: the first notch right after coming onto the marks is
  // not lost, and the chat behind does not scroll. A mark stands for one message, and the one being
  // read has the mark nearest it: that one is pointed at now.
  await page.mouse.move(railBox.x + 12, railBox.y + railBox.height / 2)
  await page.waitForTimeout(150)
  const pointedNow = await shownAt()
  await page.mouse.move(5, 5)
  await page.mouse.move(railBox.x + 12, railBox.y + railBox.height / 2)
  const under = await page.evaluate(() => document.querySelector('.pane .chat .chat-list')?.scrollTop ?? -1)
  await page.mouse.wheel(0, 100)
  await card.waitFor({ timeout: 1_000 })
  assert.equal(await shownAt(), pointedNow + 1, 'the first notch opens the card one past the message pointed at')
  assert.equal(await page.evaluate(() => document.querySelector('.pane .chat .chat-list')?.scrollTop ?? -1), under, 'the chat does not scroll under the marks')
  // On the card, the wheel steps too.
  const cardBox = await card.boundingBox()
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
  await page.mouse.wheel(0, 100)
  await page.waitForFunction((n) => document.querySelector('.pane .chat .chat-rail-card-foot > span')?.textContent.startsWith(`${n} of`), pointedNow + 2, { timeout: 5_000 })
  await page.mouse.move(5, 5)
  // Chosen with the wheel, it stays as the pointer goes sideways to the card, a hand's few pixels up
  // or down with it; gone further up or down, the pointer says again which one.
  await page.mouse.move(railBox.x + 16, railBox.y + railBox.height / 2)
  await card.waitFor({ timeout: 5_000 })
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100)
  await page.waitForFunction((n) => document.querySelector('.pane .chat .chat-rail-card-foot > span')?.textContent.startsWith(`${n} of`), pointedNow - 6, { timeout: 5_000 })
  await page.mouse.move(railBox.x + 12, railBox.y + railBox.height / 2 + 3, { steps: 3 })
  await page.mouse.move(railBox.x + 4, railBox.y + railBox.height / 2 - 3, { steps: 3 })
  await page.waitForTimeout(150)
  assert.equal(await shownAt(), pointedNow - 6, 'the message the wheel chose stays as the pointer goes toward the card')
  await page.mouse.move(railBox.x + 12, railBox.y + railBox.height / 2 + 40, { steps: 4 })
  await page.waitForFunction((n) => Number(document.querySelector('.pane .chat .chat-rail-card-foot > span')?.textContent.split(' of ')[0]) > n, pointedNow, { timeout: 5_000 })
  await page.mouse.move(5, 5)

  // The message shown is level with its mark, a mark goes to one message however many there are, and the
  // card moves only from mark to mark. Stepped with the wheel, the card does not get smaller meanwhile.
  const markMiddle = (place) => railBox.y + 2 + place * 9 + 4.5
  const levels = () => page.evaluate(() => {
    const said = document.querySelector('.pane .chat .chat-rail-card .here > .chat-rail-said')
    const lit = document.querySelector('.pane .chat .chat-rail-marks path.on')?.getBoundingClientRect()
    if (!said || !lit) return 999
    const line = parseFloat(getComputedStyle(said).lineHeight)
    const first = said.getBoundingClientRect().top + (Number.isFinite(line) ? line : said.getBoundingClientRect().height) / 2
    return Math.abs(first - (lit.top + lit.height / 2))
  })
  // The card's edges follow the mark a little at a time, frame by frame, even where the rows above it
  // change, as they do at the first marks: it never leaps by a row's height at once.
  const edgeSteps = async (places) => {
    await page.evaluate(() => {
      const out = []; window.__railEdges = out
      let last = null
      const tick = () => {
        const box = document.querySelector('.pane .chat .chat-rail-card')?.getBoundingClientRect()
        if (box && last) out.push(Math.max(Math.abs(box.top - last.top), Math.abs(box.bottom - last.bottom)))
        last = box ?? null
        if (window.__railEdges === out) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    for (const place of places) {
      await page.mouse.move(railBox.x + 12, markMiddle(place))
      await page.waitForTimeout(300)
    }
    return page.evaluate(() => { const out = window.__railEdges; window.__railEdges = null; return Math.max(0, ...out) })
  }
  await page.mouse.move(railBox.x + 12, markMiddle(14))
  await card.waitFor({ timeout: 5_000 })
  await page.waitForTimeout(400)
  const onMark = await shownAt()
  assert.ok(await levels() <= 2, `the message shown is level with its mark: ${await levels()} px apart`)
  const cardTop = (await card.boundingBox()).y
  await page.mouse.move(railBox.x + 12, markMiddle(14) + 3)
  await page.waitForTimeout(300)
  assert.equal(await shownAt(), onMark, 'a few pixels along the same mark, the card shows the same message')
  assert.equal((await card.boundingBox()).y, cardTop, 'and it stays where it is')
  await page.mouse.move(railBox.x + 12, markMiddle(15))
  await page.waitForTimeout(400)
  assert.ok(await shownAt() > onMark + 1, 'the next mark shows the message that mark stands for')
  assert.ok(await levels() <= 2, 'level with its mark there too')
  const viewHeights = []
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, i % 2 ? 100 : -100)
    await page.waitForTimeout(60)
    viewHeights.push(await chat.locator('.chat-rail-card-view').evaluate((el) => el.getBoundingClientRect().height))
  }
  assert.ok(viewHeights.every((h, i) => i === 0 || h >= viewHeights[i - 1] - 0.5), `stepped with the wheel, the card does not get smaller: ${viewHeights}`)
  // With less motion asked for in the system, it does not move: it is simply there.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.deepEqual(await page.evaluate(() => ['.chat-rail-card', '.chat-rail-card-view', '.chat-rail-card-strip'].map((s) => getComputedStyle(document.querySelector(`.pane .chat ${s}`)).transitionDuration)), ['0s', '0s', '0s'], 'with less motion, the card does not move')
  // The computers that run the checks may themselves ask for less motion, so say here that they do not.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.mouse.move(railBox.x + 12, markMiddle(0))
  await page.waitForTimeout(400)
  const leap = await edgeSteps([1, 2, 3, 2, 1, 0])
  assert.ok(leap < 10, `at the first marks, where the rows above change, the card's edges never leap: ${leap} px in one frame`)
  await page.emulateMedia({ reducedMotion: null })
  await page.mouse.move(5, 5)

  // Filtered, the list has the messages with the words in them; Enter goes to the latest of them.
  await openList()
  await page.keyboard.type('number 13')
  await page.waitForFunction(() => document.querySelectorAll('.pane .chat .chat-rail-list > button').length === 11, null, { timeout: 5_000 })
  assert.equal(await chat.locator('.chat-rail-list > button[data-chosen]').getAttribute('title'), 'Question number 139', 'Enter is to go to the latest that matches')
  await page.keyboard.press('Enter')
  assert.ok(await atTop('Question number 139'), 'Enter goes to it')

  // A message that quotes is listed by its own words; filtered by words of the quote alone, the quote shows.
  add({ type: 'user', uuid: 'u-quote', message: { role: 'user', content: '> Answer number 7. Some words of the answer.\n\nWhat did you mean by that?' } })
  await openList()
  await rows.last().locator('span', { hasText: /^What did you mean by that\?$/ }).waitFor({ timeout: 15_000 })
  // Asked for, the list stays as the pointer goes off it: filtered, it gets smaller, away from the pointer.
  await page.mouse.move(5, 5)
  await page.keyboard.type('answer number 7')
  await page.waitForFunction(() => document.querySelector('.pane .chat .chat-rail-list > button .quoted mark')?.textContent.toLowerCase() === 'answer number 7', null, { timeout: 5_000 })
  await page.mouse.move(20, 20)
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.pane .chat .chat-rail-filter').inputValue(), 'answer number 7', 'the list stays as the pointer moves elsewhere')
  // A press in it on what is no row (its margin, the words that say nothing matches) leaves it open, and the keys in its filter.
  const listEdge = await chat.locator('.chat-rail-list').boundingBox()
  await page.mouse.click(listEdge.x + 2, listEdge.y + 8)
  await page.waitForTimeout(100)
  await page.keyboard.type('zzz')
  const none = chat.locator('.chat-rail-none')
  await none.waitFor({ timeout: 5_000 })
  await none.click()
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.pane .chat .chat-rail-list').count(), 1, 'a press in the list on no row leaves it open')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  assert.equal(await page.locator('.pane .chat .chat-rail-filter').inputValue(), 'answer number 7', 'and the keys still go to its filter')
  // A press elsewhere closes it.
  const view = await chat.locator('.chat-list').boundingBox()
  await page.mouse.click(view.x + view.width / 3, view.y + view.height / 2)
  await page.waitForFunction(() => !document.querySelector('.pane .chat .chat-rail-list'), null, { timeout: 5_000 })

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
    const row = [...view.children].find((el) => el.textContent.includes('What did you mean by that?'))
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
