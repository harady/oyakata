// End-to-end check of a long conversation in the chat: only its end is on the page, older parts
// come in as the person scrolls up, the view keeps to what is being read, and a button brings it
// back to the latest. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs, with a stand-in agent and a conversation written for the test.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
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
  text += line({ type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Answer ${t}.\n\nA second paragraph, so that each answer takes some room on the page.` }] } })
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
  const onPage = () => page.evaluate(() => document.querySelector('.chat-list').children.length)
  const scroll = (to) =>
    page.evaluate((to) => {
      const el = document.querySelector('.chat-list')
      el.scrollTop = to === 'top' ? 0 : to === 'end' ? el.scrollHeight : el.scrollTop + to
      el.dispatchEvent(new Event('scroll'))
    }, to)
  const atEnd = () => page.evaluate(() => {
    const el = document.querySelector('.chat-list')
    return el.scrollHeight - el.scrollTop - el.clientHeight < 60
  })
  // The block at the top of the view: its text and how far down the view it starts.
  const topBlock = () =>
    page.evaluate(() => {
      const el = document.querySelector('.chat-list')
      for (const c of el.children) if (c.offsetTop + c.offsetHeight > el.scrollTop) return { text: c.textContent.slice(0, 40), top: Math.round(c.offsetTop - el.scrollTop) }
      return null
    })
  const button = page.getByRole('button', { name: 'Jump to the latest' })

  check('a long conversation opens at its end', await atEnd())
  const kept = await onPage()
  check('with only its end on the page', kept <= 90 && kept >= 40, String(kept))
  check('and no button to the latest while at it', (await button.count()) === 0)
  const box = page.locator('.chat').getByRole('textbox')
  await box.click()
  await box.pressSequentially('half a thought')

  // Up to the top of what is on the page: the blocks before come in, and the view stays on what was read.
  await scroll('top')
  await page.waitForTimeout(300)
  check('scrolled up, a button to the latest shows', await button.isVisible())
  const before = await topBlock()
  await until(page, async () => (await onPage()) > kept)
  check('the blocks before come in near the top', (await onPage()) > kept, `${kept} → ${await onPage()}`)
  const after = await page.evaluate((t) => {
    const el = document.querySelector('.chat-list')
    for (const c of el.children) if (c.textContent.startsWith(t)) return Math.round(c.offsetTop - el.scrollTop)
    return null
  }, before.text)
  check('and the view stays on the block that was being read', after !== null && Math.abs(after - before.top) <= 2, `${before.top} → ${after}`)
  await shot('chat-scroll-1-reading.png')

  // New messages while reading above: the view does not move.
  await scroll(400)
  await page.waitForTimeout(200)
  const reading = await topBlock()
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'new1', message: { content: [{ type: 'text', text: 'A new answer arrives.' }] } }))
  await list.getByText('A new answer arrives.').waitFor({ timeout: 10000 })
  await page.waitForTimeout(200)
  const still = await topBlock()
  check('a new message does not move the view while reading above', still?.text === reading?.text && Math.abs(still.top - reading.top) <= 2, `${JSON.stringify(reading)} → ${JSON.stringify(still)}`)
  check('nor bring the button away', await button.isVisible())

  // The button: back to the latest, following again, the keyboard left in the box.
  await button.click()
  check('the button brings the view back to the latest', await until(page, atEnd))
  check('and goes', await until(page, async () => (await button.count()) === 0))
  check('the older blocks leave the page again', await until(page, async () => (await onPage()) <= kept + 1), String(await onPage()))
  check('the keyboard stays in the message box, with what was typed', await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA') && (await box.inputValue()) === 'half a thought')
  appendFileSync(transcript, line({ type: 'assistant', uuid: 'new2', message: { content: [{ type: 'text', text: 'Followed again.' }] } }))
  await list.getByText('Followed again.').waitFor({ timeout: 10000 })
  check('and new messages are followed again', await until(page, atEnd))

  // Scrolling all the way down by hand follows again too.
  await scroll(-1500)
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
  await until(page, async () => (await onPage()) > kept)
  const opened = await page.evaluate(() => {
    const row = document.querySelector('.chat-list .turn-steps')
    if (!row) return null
    row.querySelector('summary').click()
    return row.previousElementSibling?.textContent ?? null
  })
  check('an older turn’s steps can be opened', opened !== null, String(opened))
  await button.click()
  await until(page, async () => (await onPage()) <= kept + 1)
  const rowFor = () =>
    page.evaluate((q) => {
      for (const row of document.querySelectorAll('.chat-list .turn-steps')) if (row.previousElementSibling?.textContent === q) return row.open
      return null
    }, opened)
  check('it leaves the page back at the latest', (await rowFor()) === null)
  for (let i = 0; i < 6 && (await rowFor()) === null; i++) {
    await scroll('top')
    await page.waitForTimeout(400)
  }
  check('and comes back still open', (await rowFor()) === true, String(await rowFor()))

  // The oldest call, far back: kept short on the page, it is read again from the file as it opens.
  for (let i = 0; i < 12 && !(await page.locator('.chat-list .chat-user-text', { hasText: /^Question 10$/ }).count()); i++) {
    await scroll('top')
    await page.waitForTimeout(400)
  }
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
  // it was, and the message box holds what was typed.
  await page.evaluate(() => {
    document.querySelector('.chat-list').children[document.querySelector('.chat-list').children.length - 1].style.paddingBottom = ''
  })
  await scroll(-4000)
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
  const afterFold = await again.evaluate(() => {
    const el = document.querySelector('.chat-list')
    if (!el) return null
    for (const c of el.children) if (c.offsetTop + c.offsetHeight > el.scrollTop) return { text: c.textContent.slice(0, 40), top: Math.round(c.offsetTop - el.scrollTop) }
    return null
  })
  check('opened again, the chat is read where it was', afterFold?.text === beforeFold?.text && Math.abs(afterFold.top - beforeFold.top) <= 2, `${JSON.stringify(beforeFold)} → ${JSON.stringify(afterFold)}`)
  check('and the message box holds what was typed', (await again.locator('.chat').getByRole('textbox').inputValue()) === 'kept while folded')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
