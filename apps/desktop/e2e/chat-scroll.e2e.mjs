// End-to-end check of a long conversation in the chat: the scrollbar spans the whole history
// while only a window of it is on the page. The view keeps to what is being read, and a button
// brings it back to the latest. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs, with a stand-in agent and a conversation written for the test.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const claudeConfig = join(userData, 'claude-config')
const project = join(claudeConfig, 'projects', 'e2e-project')
mkdirSync(project, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const fake = join(userData, 'fake-agent.mjs')
// A stand-in agent that waits, and asks for a permission (through the app's hook, as Claude Code
// does) when told "please ask".
writeFileSync(
  fake,
  `import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const id = args[args.indexOf('--resume') + 1]
const at = args.indexOf('--settings')
const hooks = at >= 0 ? JSON.parse(readFileSync(args[at + 1], 'utf8')).hooks : {}
const url = hooks.PermissionRequest?.[0]?.hooks?.[0]?.url
process.stdout.write('stand-in agent ready\\r\\n> ')
let typed = ''
// In raw mode, as agents read: Enter comes as a carriage return everywhere.
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  typed += d
  if (!typed.includes('\\r')) return
  if (typed.includes('please ask') && url)
    void fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: id, tool_name: 'Write', tool_input: { file_path: 'notes.md', content: 'hello' } }) }).catch(() => {})
  typed = ''
})
`,
)
const ID = '00000000-0000-4000-8000-000000000001'
const transcript = join(project, `${ID}.jsonl`)
// 450 questions and answers: far more than is kept on the page, and enough for its older calls
// to be kept short (see keepShort in the chat).
const TURNS = 450
const line = (o) => JSON.stringify(o) + '\n'
let text = ''
for (let t = 0; t < TURNS; t++) {
  // Halfway, lines the chat does not show, many megabytes of them (as a long session's file
  // has): the file is read in pieces, the older half first.
  if (t === TURNS / 2) for (let i = 0; i < 8; i++) text += line({ type: 'file-history-snapshot', messageId: `pad${i}`, snapshot: 'x'.repeat(600_000) })
  text += line({ type: 'user', uuid: `u${t}`, message: { role: 'user', content: `Question ${t}` } })
  // Now and then a turn with work before its answer, which shows folded into a row of its steps.
  if (t % 50 === 10) {
    text += line({ type: 'assistant', uuid: `c${t}`, message: { content: [{ type: 'tool_use', id: `tool_${t}`, name: 'Read', input: { file_path: `src/step${t}.ts` } }] } })
    text += line({ type: 'user', uuid: `r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `tool_${t}`, content: 'a line of the file as it was read\n'.repeat(40) + `END-OF-RESULT-${t}` }] } })
  }
  const extra = t % 17 === 0 ? '\n\nA few more lines in this answer.'.repeat(4) : ''
  text += line({ type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Answer ${t}.\n\nA second paragraph, so that each answer takes some room on the page.${extra}` }] } })
}
writeFileSync(transcript, text)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_long', vendor: 'claude', cwd: work, title: 'Long', createdAt: 1, vendorSessionId: ID, view: 'chat' },
      { id: 's_other', vendor: 'shell', cwd: work, title: 'Other', createdAt: 2 },
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_long' } },
      { id: 'wb_other', name: 'Elsewhere', layout: { kind: 'pane', id: 'p_other', sessionId: 's_other' } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${fake}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return true
  return false
}

// Closed, the window is folded soon (see the end).
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_FOLD_AFTER_MS: '1500' } })
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  const list = page.locator('.chat-list')
  await list.getByText(`Answer ${TURNS - 1}.`).waitFor({ timeout: 30000 })
  const onPage = () => list.locator('> :not(.chat-history-space)').count()
  // The rows drawn that are not in view: only a few on each side of it (see CHAT_OVERSCAN in the chat).
  const beyondView = () =>
    list.evaluate((el) => [...el.children].filter((row) => !row.classList.contains('chat-history-space') && (row.offsetTop + row.offsetHeight <= el.scrollTop || row.offsetTop >= el.scrollTop + el.clientHeight)).length)
  // A scroll by `px`, drawn before the next (as one reads, not a fling).
  const step = async (px) => {
    await scroll(px)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  // Only the rows near the view are drawn: the view moves by `px` at a time until a question's is.
  const drawn = (question) => list.evaluate((el, question) => [...el.querySelectorAll(':scope > .chat-user')].some((c) => c.textContent.trim() === question), question)
  const scrollUntilDrawn = async (question, px) => {
    for (let i = 0; i < 80 && !(await drawn(question)); i++) await step(px)
    return drawn(question)
  }
  const scrollHeight = () => list.evaluate((el) => el.scrollHeight)
  const scroll = (to) =>
    list.evaluate((el, to) => {
      if (to === 'top') el.scrollTop = 0
      else if (to === 'end') el.scrollTop = el.scrollHeight
      else if (typeof to === 'number') el.scrollTop += to
      else el.scrollTop = (el.scrollHeight - el.clientHeight) * to.fraction
      el.dispatchEvent(new Event('scroll'))
    }, to)
  const atEnd = () => page.evaluate(() => {
    const el = document.querySelector('.chat-list')
    return el.scrollHeight - el.scrollTop - el.clientHeight < 60
  })
  // The block at the top of the view: its text and how far down the view it starts.
  const topBlock = (target = list) =>
    target.evaluate((el) => {
      const c = [...el.children].find((row) =>
        !row.classList.contains('chat-history-space') && row.offsetTop + row.offsetHeight > el.scrollTop && row.offsetTop < el.scrollTop + el.clientHeight,
      )
      return c ? { text: c.textContent.slice(0, 40), top: Math.round(c.offsetTop - el.scrollTop) } : null
    })
  const firstQuestionInView = () =>
    list.evaluate((el) => {
      const row = [...el.querySelectorAll(':scope > .chat-user')].find((c) =>
        c.offsetTop + c.offsetHeight > el.scrollTop && c.offsetTop < el.scrollTop + el.clientHeight,
      )
      return row ? Number(row.textContent.match(/^Question (\d+)$/)?.[1]) : null
    })
  const button = page.getByRole('button', { name: 'Jump to the latest' })

  check('a long conversation opens at its end', await atEnd())
  const kept = await onPage()
  const keptBeyond = await beyondView()
  check('with only the rows in view on the page, and a few above them', kept > keptBeyond && keptBeyond <= 12, `${kept} rows, ${keptBeyond} of them out of view`)
  const fullHeight = await scrollHeight()
  const drawnHeight = await list.evaluate((el) => {
    const rows = [...el.children].filter((child) => !child.classList.contains('chat-history-space'))
    return rows.at(-1).offsetTop + rows.at(-1).offsetHeight - rows[0].offsetTop
  })
  const rangeIsStable = (height) => Math.abs(height - fullHeight) <= fullHeight * 0.08
  check('the initial scrollbar already accounts for the history above', fullHeight > drawnHeight * 8, `${fullHeight}px for ${drawnHeight}px drawn`)
  check('and no button to the latest while at it', (await button.count()) === 0)
  // A layer of its own, as tall as all it holds: scrolled, it is moved. Without one, all of what is in
  // view is drawn again at every step of a glide (the list's background, see styles.css, makes it one).
  const cdp = await page.context().newCDPSession(page)
  let layers = []
  cdp.on('LayerTree.layerTreeDidChange', (tree) => { layers = tree.layers ?? layers })
  await cdp.send('LayerTree.enable')
  // The layers are told of only when they change, and a page at rest changes none: a layer of a pixel comes or goes at each look.
  // A window kept off screen draws no frame of its own, and layers are told of only with a frame: one is asked for each time.
  const stir = async () => {
    await page.evaluate(() => {
      const was = document.getElementById('e2e-stir')
      if (was) return was.remove()
      const dot = document.createElement('div')
      dot.id = 'e2e-stir'
      dot.style.cssText = 'position: fixed; right: 0; bottom: 0; width: 1px; height: 1px; background: #888; will-change: transform; pointer-events: none'
      document.body.append(dot)
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.invalidate())
  }
  const moved = async () => {
    const height = await scrollHeight()
    if (layers.some((l) => l.drawsContent && Math.abs(l.height - height) <= 1)) return true
    await stir()
    return false
  }
  check('the conversation is moved as it scrolls, not drawn again', await until(page, moved), `${await scrollHeight()}px; layers ${layers.map((l) => Math.round(l.height)).join(' ')}`)
  await page.evaluate(() => document.getElementById('e2e-stir')?.remove())
  await cdp.detach()
  const box = page.locator('.chat').getByRole('textbox')
  await box.click()
  await box.pressSequentially('half a thought')

  // Up to the start of the drawn window: earlier rows appear around the same reading anchor.
  const before = await list.evaluate((el) => {
    const rows = [...el.children].filter((child) => !child.classList.contains('chat-history-space'))
    // The sixth row, or an earlier one if a short view leaves it within reach of the end (near the end is not scrolled up).
    const far = el.scrollHeight - el.clientHeight - 200
    const row = rows.slice(0, 6).reverse().find((r) => r.offsetTop + 7 <= far) ?? rows[0]
    el.scrollTop = row.offsetTop + 7
    const anchor = { text: row.textContent.slice(0, 40), top: row.offsetTop - el.scrollTop }
    el.dispatchEvent(new Event('scroll'))
    return anchor
  })
  await button.waitFor()
  check('scrolled up, a button to the latest shows', await button.isVisible())
  const after = await topBlock()
  check('replacing the window keeps the visible row and its offset', after?.text === before.text && Math.abs(after.top - before.top) <= 2, `${JSON.stringify(before)} → ${JSON.stringify(after)}`)

  // A thumb jump into either spacer draws the part it lands on. Several more passes upward
  // should neither accumulate rows nor extend the scrollbar by pages.
  await scroll({ fraction: 0.5 })
  let questionAt = await firstQuestionInView()
  check('one scrollbar jump reaches the middle', questionAt > TURNS * 0.4 && questionAt < TURNS * 0.6, String(questionAt))
  const heights = [await scrollHeight()]
  const questions = [questionAt]
  const counts = [await onPage()]
  const beyond = [await beyondView()]
  for (let i = 0; i < 4; i++) {
    await scroll(-2400)
    questionAt = await firstQuestionInView()
    heights.push(await scrollHeight())
    counts.push(await onPage())
    beyond.push(await beyondView())
    questions.push(questionAt)
  }
  check('scrolling up through several windows keeps reaching earlier questions', questions.every((q, i) => Number.isFinite(q) && (i === 0 || q < questions[i - 1])), questions.join(' → '))
  check('the scroll range stays close to its initial size', heights.every(rangeIsStable), [fullHeight, ...heights].join(' → '))
  check('reading further draws only the rows in view and a few around them', beyond.every((b) => b <= 24), `${counts.join(' → ')} rows, ${beyond.join(' → ')} out of view`)
  // Up a little at a time, as one reads (each row on the way drawn), then back down the same way:
  // the rows keep the room they took when they were drawn, so the scroll range stays within a row's own
  // correction (the last rows brought back into view are measured once more, a few pixels either way).
  for (let i = 0; i < 8; i++) await step(-300)
  const upHeight = await scrollHeight()
  const upAt = await firstQuestionInView()
  check('read up a little at a time, the rows above come in', upAt < questions.at(-1), `question ${questions.at(-1)} → ${upAt}`)
  for (let i = 0; i < 8; i++) await step(300)
  const downAt = await firstQuestionInView()
  check('back down over rows drawn before, the scroll range stays as it was', downAt > upAt && await until(page, async () => Math.abs((await scrollHeight()) - upHeight) <= 16),
    `${upHeight} → ${await scrollHeight()}, question ${upAt} → ${downAt}`)
  await scroll({ fraction: 0.7 })
  questionAt = await firstQuestionInView()
  check('a jump into the space below also draws the right part', questionAt > TURNS * 0.6 && questionAt < TURNS * 0.8, String(questionAt))
  await shot('chat-scroll-1-reading.png')

  // New messages while reading above: the view does not move.
  const beforeAppend = await scrollHeight()
  const reading = await topBlock()
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'new1', message: { content: [{ type: 'text', text: 'A new answer arrives.' }] } }))
  check('an incoming message extends the scroll range', await until(page, async () => (await scrollHeight()) > beforeAppend))
  const still = await topBlock()
  check('a new message keeps the view on the row being read', reading && still?.text === reading.text && Math.abs(still.top - reading.top) <= 2, `${JSON.stringify(reading)} → ${JSON.stringify(still)}`)
  check('nor bring the button away', await button.isVisible())

  // The button: back to the latest, following again, the keyboard left in the box.
  await button.click()
  await list.getByText('A new answer arrives.').waitFor()
  check('the button brings the view back to the latest', await until(page, atEnd))
  check('and goes', await until(page, async () => (await button.count()) === 0))
  check('the older blocks leave the page again', await until(page, async () => (await beyondView()) <= 12), String(await beyondView()))
  check('the keyboard stays in the message box, with what was typed', await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA') && (await box.inputValue()) === 'half a thought')
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'new2', message: { content: [{ type: 'text', text: 'Followed again.' }] } }))
  await list.getByText('Followed again.').waitFor({ timeout: 10000 })
  check('and new messages are followed again', await until(page, atEnd))

  // Scrolling all the way down by hand follows again too.
  await scroll({ fraction: 0.14 })
  await page.waitForTimeout(200)
  await scroll('end')
  check('scrolled back to the end by hand, the button goes', await until(page, async () => (await button.count()) === 0))

  // A message of the person's own brings the view back from reading above.
  await scroll(-1500)
  await page.waitForTimeout(200)
  check('scrolled up again', !(await atEnd()))
  await box.fill('my own message')
  await box.press('Enter')
  check('a message of one’s own brings the view back to the latest', await until(page, atEnd))

  // A turn finishing while the person reads its work: its steps fold up into one row, and the
  // view keeps to its question above, not jumping.
  let added = line({ type: 'user', uuid: 'w0', message: { role: 'user', content: 'Working turn' } })
  for (let i = 0; i < 20; i++) {
    added += line({ type: 'assistant', uuid: `wn${i}`, message: { content: [{ type: 'text', text: `Step note ${i}, written as the agent works.

With a second paragraph about it.` }] } })
    added += line({ type: 'assistant', uuid: `wc${i}`, message: { content: [{ type: 'tool_use', id: `wt${i}`, name: 'Read', input: { file_path: `src/work${i}.ts` } }] } })
    added += line({ type: 'user', uuid: `wr${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `wt${i}`, content: 'read' }] } })
  }
  appendFileSync(transcript, added)
  await list.getByText('Step note 19, written as the agent works.').waitFor({ timeout: 10000 })
  await until(page, atEnd)
  const question = () =>
    page.evaluate(() => {
      const el = document.querySelector('.chat-list')
      for (const c of el.children) if (c.textContent.includes('Working turn')) return Math.round(c.offsetTop - el.scrollTop)
      return null
    })
  // Up into the middle of the turn's work, its question above the view.
  check('reading up, the turn’s question is drawn', await scrollUntilDrawn('Working turn', -300))
  await page.evaluate(() => {
    const el = document.querySelector('.chat-list')
    const q = [...el.children].find((c) => c.textContent.includes('Working turn'))
    el.scrollTop = q.offsetTop + 200
    el.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(300)
  const questionBefore = await question()
  check('reading the work of a turn still going', !(await atEnd()) && questionBefore !== null && questionBefore < 0, String(questionBefore))
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'wdone', message: { content: [{ type: 'text', text: 'Turn done.' }] } }))
  await list.getByText('Turn done.').waitFor({ timeout: 10000 })
  const folded = () => page.evaluate(() => [...document.querySelectorAll('.chat-list > *')].find((c) => c.textContent.includes('Working turn'))?.nextElementSibling?.classList.contains('turn-steps') === true)
  await until(page, folded)
  await page.waitForTimeout(300)
  const questionAfter = await question()
  check('its steps fold up as it finishes', (await folded()) && !(await list.getByText('Step note 0, written as the agent works.').isVisible()))
  // Where the turn has become too short to stay put, it is scrolled as far as it goes, its question in view.
  const height = await page.evaluate(() => document.querySelector('.chat-list').clientHeight)
  const stayed = questionAfter !== null && (Math.abs(questionAfter - questionBefore) <= 2 || ((await atEnd()) && questionAfter >= 0 && questionAfter < height))
  check('and the view keeps to its question, without jumping', stayed, `${questionBefore} → ${questionAfter}`)

  // A row opened in an older part of the conversation is still open when it leaves the page and
  // comes back.
  if (await button.isVisible()) await button.click()
  await until(page, atEnd)
  await scroll('top')
  const firstMessage = list.getByText('Question 0', { exact: true })
  await firstMessage.waitFor()
  check('one jump to the top reaches the first message', (await list.evaluate((el) => el.scrollTop)) === 0 && (await firstQuestionInView()) === 0)
  // The first turn with steps, a little further down.
  await scrollUntilDrawn('Question 10', 300)
  const opened = await page.evaluate(() => {
    const row = document.querySelector('.chat-list .turn-steps')
    if (!row) return null
    row.querySelector('summary').click()
    return row.previousElementSibling?.textContent ?? null
  })
  check('an older turn’s steps can be opened', opened !== null, String(opened))
  await button.click()
  await until(page, async () => (await beyondView()) <= 12)
  const rowFor = () =>
    page.evaluate((q) => {
      for (const row of document.querySelectorAll('.chat-list .turn-steps')) if (row.previousElementSibling?.textContent === q) return row.open
      return null
    }, opened)
  check('it leaves the page back at the latest', (await rowFor()) === null)
  await scroll('top')
  await scrollUntilDrawn('Question 10', 300)
  check('and comes back still open', await until(page, async () => (await rowFor()) === true), String(await rowFor()))

  // The oldest call, far back: kept short on the page, it is read again from the file as it opens.
  await scrollUntilDrawn('Question 10', 300)
  const oldest = await page.evaluate(() => {
    const user = [...document.querySelectorAll('.chat-list .chat-user')].find((u) => u.textContent.trim() === 'Question 10')
    let row = user?.nextElementSibling
    while (row && !row.classList.contains('turn-steps')) row = row.nextElementSibling
    if (!row) return false
    row.setAttribute('data-oldest', '')
    if (!row.open) row.querySelector('summary').click()
    return true
  })
  check('the oldest turn’s steps are on the page and open', oldest)
  const oldCall = page.locator('.chat-list .turn-steps[data-oldest] .chat-tool').first()
  check('closed, it holds none of its result (it was kept short)', (await oldCall.locator('.tool-loading').count()) === 1 && !(await oldCall.textContent()).includes('END-OF-RESULT'))
  await oldCall.locator('summary').click()
  check(
    'an old call opened shows all of its result, read again',
    await until(page, async () => /a line of the file[\s\S]*END-OF-RESULT-10$/.test((await oldCall.innerText()).trim()), 10000),
    (await oldCall.innerText()).slice(-120),
  )
  await oldCall.locator('summary').click()
  await button.click()
  await until(page, atEnd)

  // Answering a permission brings the view back to the latest, as one's own message does.
  await box.fill('please ask')
  await box.press('Enter')
  const yes = page.locator('.composer .approval').getByRole('button', { name: 'Yes', exact: true })
  check('the agent asks for a permission', await yes.waitFor({ timeout: 10000 }).then(() => true, () => false))
  await scroll(-1500)
  await page.waitForTimeout(200)
  check('read above meanwhile', !(await atEnd()))
  await yes.click()
  check('answering it brings the view back to the latest', await until(page, atEnd))

  // To another workbench and back, again and again: the view stays where it was read, and at
  // the end when it was there.
  const fromEnd = () => page.evaluate(() => {
    const el = document.querySelector('.chat-list')
    return el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null
  })
  const roundTrip = async () => {
    await page.locator('.workbench-list .workbench', { hasText: 'Elsewhere' }).click()
    await page.waitForTimeout(400)
    await page.locator('.workbench-list .workbench', { hasText: 'Main' }).click()
    await page.locator('.chat-list').waitFor()
    await page.waitForTimeout(600)
  }
  await scroll(-700)
  await page.waitForTimeout(300)
  const readAt = await topBlock()
  for (let i = 0; i < 5; i++) await roundTrip()
  const backAt = await topBlock()
  check('to another workbench and back five times, the view stays where it was read', backAt?.text === readAt?.text && Math.abs(backAt.top - readAt.top) <= 2, `${JSON.stringify(readAt)} → ${JSON.stringify(backAt)}`)
  check('with the button to the latest still there', await button.isVisible())
  await button.click()
  await until(page, atEnd)
  await roundTrip()
  check('and at the end when it was there', await until(page, atEnd), String(await fromEnd()))

  // At the end, a block that grows after it is drawn (a picture loading, a row opened) keeps the
  // view at the end.
  await page.evaluate(() => {
    const blocks = document.querySelector('.chat-list').children
    const last = blocks[blocks.length - 1]
    last.style.paddingBottom = '400px'
  })
  check('a block growing at the end keeps the view at the end', await until(page, atEnd), String(await fromEnd()))

  // Brought to the end, and the end moves on before the page hears of that scroll (a busy
  // start: more arrives, a picture is laid out): it is still following the end.
  await page.evaluate(() => {
    const list = document.querySelector('.chat-list')
    const last = list.children[list.children.length - 1]
    last.style.paddingBottom = '700px'
    list.scrollTop = list.scrollHeight
    last.style.paddingBottom = '1400px'
  })
  await page.waitForTimeout(600)
  check('growth arriving with the scroll to the end does not leave the view behind', (await atEnd()) && !(await button.isVisible()), String(await fromEnd()))

  // Folded (the window closed a while, its page let go) and opened again: the chat is read where
  // it was, and the message box holds what was typed. (On Linux closing the window quits the app.)
  if (process.platform !== 'linux') {
    await page.evaluate(() => {
      document.querySelector('.chat-list').children[document.querySelector('.chat-list').children.length - 1].style.paddingBottom = ''
    })
    await scroll({ fraction: 0.31 })
    await page.waitForTimeout(400)
    const beforeFold = await topBlock()
    await box.fill('kept while folded')
    await page.waitForTimeout(600)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    let gone = false
    for (let i = 0; i < 50 && !gone; i++) {
      gone = (await windows()) === 0
      if (!gone) await new Promise((r) => setTimeout(r, 200))
    }
    check('closed a while, the window is folded', gone)
    const reopened = app.waitForEvent('window')
    await app.evaluate(() => globalThis.oyakataTestTray.open())
    const again = await reopened
    await again.locator('.chat-list').getByText(beforeFold?.text ?? '').first().waitFor({ timeout: 30000 }).catch(() => {})
    await again.waitForTimeout(800)
    const afterFold = await topBlock(again.locator('.chat-list'))
    check('opened again, the chat is read where it was', afterFold?.text === beforeFold?.text && Math.abs(afterFold.top - beforeFold.top) <= 2, `${JSON.stringify(beforeFold)} → ${JSON.stringify(afterFold)}`)
    check('and the message box holds what was typed', (await again.locator('.chat').getByRole('textbox').inputValue()) === 'kept while folded')
  }
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
