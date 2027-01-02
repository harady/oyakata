// End-to-end check that Enter in an empty message box answers Yes to the permission card above it, once,
// and when it does not. What was allowed is read from the stand-in agent's own record of the answers it
// was given, never from the page. Hidden like layout.e2e.mjs; no real agent.
//
//   pnpm build && node e2e/approve-with-enter.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { sizeFirstWindow } from './windowSize.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
const shotsDir = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shotsDir, { recursive: true })
const project = join(userData, 'projects', 'frontend')
mkdirSync(project, { recursive: true })
mkdirSync(claudeConfig, { recursive: true })

// Writes to its stream what the check puts in its orders, and records each answer and message it is given.
const standIn = `const fs = require('fs')
const path = require('path')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const file = (what) => path.join(process.env.CLAUDE_CONFIG_DIR, what + '-' + process.env.OYAKATA_SESSION_ID)
const note = (what, o) => fs.appendFileSync(file(what), JSON.stringify(o) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
fs.writeFileSync(file('cli'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let done = 0
setInterval(() => {
  let text = ''
  try { text = fs.readFileSync(file('orders'), 'utf8') } catch { return }
  const lines = text.split('\\n').slice(0, -1)
  for (const line of lines.slice(done)) process.stdout.write(line + '\\n')
  done = lines.length
}, 25)
const id = args[args.indexOf('--session-id') + 1] || args[args.indexOf('--resume') + 1]
const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
fs.mkdirSync(dir, { recursive: true })
let last = null
const record = (o) => {
  const uuid = require('crypto').randomUUID()
  fs.appendFileSync(path.join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
let rest = ''
let n = 0
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type === 'control_response') { note('answers', { id: m.response.request_id, answer: m.response.response }); continue }
    if (m.type !== 'user') continue
    note('said', m.message.content)
    record({ type: 'user', message: m.message })
    const message = { id: 'a' + ++n + id, role: 'assistant', content: [{ type: 'text', text: 'Reply number ' + n + ' to read.' }] }
    record({ type: 'assistant', message })
    out({ type: 'assistant', message })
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
  sessions: [chat('s_one', 'First chat'), chat('s_two', 'Second chat'), { id: 's_sh', vendor: 'shell', cwd: project, title: 'Shell', createdAt: 1 }],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.4, 0.4, 0.2], children: [pane('p1', 's_one'), pane('p2', 's_two'), pane('p3', 's_sh')] } },
    { id: 'wb_two', name: 'Other', layout: null },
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
    if (await Promise.resolve().then(fn).catch(() => false)) return true
    await wait(25)
  }
  return false
}
const lines = (what, session) => {
  const file = join(claudeConfig, `${what}-${session}`)
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}
/** The count the app asks for, and how near to it a press still says something on a slow machine. */
const STEADY = 500
const EARLY = 450

const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await sizeFirstWindow(app, 1500, 900)
  const cdp = await page.context().newCDPSession(page)
  // When Enter last went down, as the page heard it.
  await page.evaluate(() => window.addEventListener('keydown', (e) => { if (e.key === 'Enter') globalThis.enterAt = Date.now() }, true))
  const chatOf = (id) => page.locator(`.chat[data-session-id="${id}"]`)
  const boxOf = (id) => chatOf(id).locator('.composer-box textarea')
  const two = boxOf('s_two')
  const one = boxOf('s_one')
  const card = chatOf('s_two').locator('.composer .approval:not(.secret-card)')
  const mark = card.locator('.approval-yes kbd')
  const inBox = (box) => box.evaluate((el) => el === document.activeElement)
  const nowhere = () => page.evaluate(() => { document.activeElement?.blur(); window.getSelection()?.removeAllRanges() })
  const focused = () => page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`)
  const enter = () => page.keyboard.press('Enter')

  let asked = 0
  const order = (session, o) => appendFileSync(join(claudeConfig, `orders-${session}`), JSON.stringify(o) + '\n')
  const send = (session, tool_name, input, more = {}) => {
    const id = `w${++asked}`
    order(session, { type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input, tool_use_id: `toolu_${id}`, ...more } })
    return id
  }
  /** An ordinary one, with what Claude Code says around it. */
  const run = (session = 's_two', words = '') => send(session, 'Bash', { command: `npm run step-${asked + 1}${words}`, description: 'A step' },
    { display_name: 'Bash', description: 'A step', ...(asked % 2 ? { blocked_path: join(project, 'made.txt') } : { decision_reason: 'This command requires approval', decision_reason_type: 'other' }) })
  const takeBack = (session, id) => order(session, { type: 'control_cancel_request', request_id: id })
  const answersTo = (id, session = 's_two') => lines('answers', session).filter((a) => a.id === id)
  const allowedOnce = (id, session) => {
    const got = answersTo(id, session)
    return got.length === 1 && got[0].answer.behavior === 'allow' && got[0].answer.updatedPermissions === undefined
  }
  const shows = (id, where = card) => until(async () => (await where.innerText()).includes(`step-${id.slice(1)}`))
  const marked = () => until(async () => (await mark.count()) === 1, 5000)
  /** A card on screen, the keyboard in the empty box. */
  const raise = async (words) => {
    // The line of a message not read yet goes by itself, which moves the card, and the count starts again.
    await until(async () => (await chatOf('s_two').locator('.chat-sent-card').count()) === 0, 3000)
    await two.fill('')
    await two.focus()
    const id = run('s_two', words)
    if (!(await shows(id))) throw new Error(`the card of ${id} did not come`)
    return id
  }
  const gone = async (id) => {
    takeBack('s_two', id)
    await until(async () => (await card.count()) === 0)
  }
  /** Nothing else stands in the way: once put right, the same card is allowed by Enter. */
  const thenWorks = async (name, id) => {
    const ready = await marked()
    await enter()
    check(`${name}: then ↵ shows and Enter allows it once`, ready && await until(() => allowedOnce(id), 5000), `${ready} ${JSON.stringify(answersTo(id))} ${await focused()}`)
    await until(async () => (await card.count()) === 0)
  }
  /** Enter does not answer while `arrange` lasts, however long; `undo` puts it right. */
  const refuses = async (name, arrange, undo, press = enter) => {
    const id = await raise()
    await arrange(id)
    await wait(STEADY + 400)
    const shown = await mark.count()
    await press()
    await wait(400)
    check(`${name}: no ↵, and Enter does not answer`, shown === 0 && answersTo(id).length === 0, `${shown} ${JSON.stringify(answersTo(id))}`)
    await undo(id)
    await thenWorks(name, id)
  }
  /** Just after `act`, with ↵ there before it, Enter does not answer: the count starts again. */
  const startsAgain = async (name, act, before = async () => {}) => {
    for (let tries = 1; ; tries++) {
      const id = await raise()
      const ready = await marked()
      await before(id)
      await page.evaluate(() => { globalThis.actedAt = Date.now() })
      await act(id)
      await enter()
      const late = await page.evaluate(() => globalThis.enterAt - globalThis.actedAt)
      // Too late to say anything, on a slow machine: once more.
      if (late >= EARLY && tries < 8) {
        await gone(id)
        continue
      }
      await wait(300)
      check(`${name}: Enter just after does not answer`, ready && late < EARLY && answersTo(id).length === 0, `${ready} after ${late} ms ${JSON.stringify(answersTo(id))}`)
      return thenWorks(name, id)
    }
  }

  await until(() => two.isEnabled())
  for (const box of [two, one]) {
    await box.fill('begin')
    await box.press('Enter')
  }
  await until(() => lines('said', 's_two').length === 1 && lines('said', 's_one').length === 1)
  await chatOf('s_two').locator('.chat-list').getByText('Reply number 1 to read.').waitFor()

  // --- It answers ---
  {
    const id = await raise()
    const ready = await marked()
    check('with the box empty, the card’s Yes shows ↵', ready && await inBox(two), await focused())
    check('and its name stays Yes', await card.getByRole('button', { name: 'Yes', exact: true }).isVisible())
    await enter()
    check('Enter allows it, once, and for this time alone', await until(() => allowedOnce(id)), JSON.stringify(answersTo(id)))
    await until(async () => (await card.count()) === 0)
    await page.keyboard.type('go on')
    check('what is typed next is in the box', (await two.inputValue()) === 'go on' && await inBox(two), `${await two.inputValue()} ${await focused()}`)
    const said = lines('said', 's_two').length
    await enter()
    check('and the next Enter sends it', await until(() => lines('said', 's_two').length === said + 1))
  }
  {
    const id = await raise()
    await nowhere()
    await thenWorks('with the keyboard nowhere and one card on screen', id)
  }
  {
    const first = await raise()
    const next = run()
    await marked()
    await enter()
    await enter()
    await wait(300)
    check('two quick presses answer one card, not the next', allowedOnce(first) && answersTo(next).length === 0, JSON.stringify(lines('answers', 's_two').slice(-2)))
    await shows(next)
    await thenWorks('the next card, after a while', next)
  }

  for (const where of ['in the box', 'nowhere']) {
    // The next card comes once the first was answered, under a hand that goes on pressing.
    const first = await raise()
    if (where === 'nowhere') await nowhere()
    await marked()
    await enter()
    const answered = await until(() => allowedOnce(first))
    const next = run()
    for (let i = 0; i < 12; i++) {
      await enter()
      await wait(100)
    }
    check(`with the keyboard ${where}, pressing on after a card was allowed does not answer the next`, answered && answersTo(next).length === 0 && await shows(next))
    await two.fill('')
    await thenWorks(`the next card (${where})`, next)
  }
  {
    // A card that goes by itself under a hand that goes on pressing, with the next one behind it.
    const first = await raise()
    const next = run()
    await nowhere()
    await marked()
    takeBack('s_two', first)
    await shows(next)
    for (let i = 0; i < 12; i++) {
      await enter()
      await wait(100)
    }
    check('with the keyboard nowhere, pressing on as a card goes by itself does not answer the next', !answersTo(first).length && !answersTo(next).length)
    await thenWorks('the next one', next)
  }

  // --- The count starts again ---
  {
    let id = ''
    let late = EARLY
    await page.exposeFunction('cardCame', () => enter())
    for (let tries = 0; tries < 8 && late >= EARLY; tries++) {
      if (id) await gone(id)
      await two.fill('')
      await two.focus()
      await page.evaluate(() => {
        globalThis.enterAt = 0
        const look = new MutationObserver(() => {
          if (!document.querySelector('.composer .approval')) return
          look.disconnect()
          globalThis.actedAt = Date.now()
          void globalThis.cardCame()
        })
        look.observe(document.body, { childList: true, subtree: true })
      })
      id = run()
      await until(() => page.evaluate(() => globalThis.enterAt > 0))
      late = await page.evaluate(() => globalThis.enterAt - globalThis.actedAt)
    }
    await wait(300)
    check('Enter as a card comes does not answer it', late < EARLY && answersTo(id).length === 0, `after ${late} ms`)
    await thenWorks('a card that came under a press', id)
  }
  {
    const first = await raise()
    const next = run()
    await marked()
    await page.evaluate(() => { globalThis.actedAt = Date.now() })
    takeBack('s_two', first)
    await shows(next)
    await enter()
    const late = await page.evaluate(() => globalThis.enterAt - globalThis.actedAt)
    await wait(300)
    check('a card that goes by itself: Enter just after does not answer the next', late < EARLY && !answersTo(next).length && !answersTo(first).length, `after ${late} ms`)
    await thenWorks('the card after one that went by itself', next)
  }
  await startsAgain('a dialog that closed', () => page.keyboard.press('Escape'), async () => {
    await page.keyboard.press(command('Control+,'))
    await page.locator('.modal.settings').waitFor()
    await wait(300)
  })
  const hide = (hidden) => page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await startsAgain('the window back from being hidden', () => hide(false), async () => { await hide(true); await wait(200) })
  await startsAgain('the keyboard back from another window', () => page.evaluate(() => window.dispatchEvent(new Event('focus'))),
    async () => { await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await wait(200) })
  {
    const inFront = (on) => page.evaluate((on) => {
      if (on) delete document.hasFocus
      else document.hasFocus = () => false
      window.dispatchEvent(new Event(on ? 'focus' : 'blur'))
    }, on)
    await inFront(false)
    const id = await raise()
    await wait(STEADY + 400)
    const shown = await mark.count()
    await enter()
    await wait(300)
    check('a card that comes while the keyboard is in another window: no ↵, and Enter does not answer', shown === 0 && answersTo(id).length === 0, `${shown} ${JSON.stringify(answersTo(id))}`)
    await inFront(true)
    await thenWorks('a card that came while the keyboard was in another window', id)
  }
  await startsAgain('a card that moved', async () => {
    await page.evaluate(() => {
      globalThis.moved = false
      window.addEventListener('resize', () => { globalThis.actedAt = Date.now(); globalThis.moved = true }, { once: true })
    })
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      const [width, height] = w.getContentSize()
      w.setContentSize(width, height === 900 ? 820 : 900)
    })
    // (The page hears of it a moment later.)
    await until(() => page.evaluate(() => globalThis.moved), 5000)
  })
  await startsAgain('a card whose words changed', async () => {
    const [request] = (await page.evaluate(() => window.oyakata.pendingApprovals())).filter((r) => r.sessionId === 's_two')
    await page.evaluate(() => { globalThis.actedAt = Date.now() })
    await app.evaluate(({ BrowserWindow }, r) => BrowserWindow.getAllWindows()[0].webContents.send('approval:request', r), { ...request, detail: `${request.detail} --and-more` })
    await until(async () => (await card.innerText()).includes('--and-more'), 400)
  })
  await startsAgain('words taken out of the box', () => two.fill(''), () => two.fill('not yet'))
  await startsAgain('a word of an input method given up', () => cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 }),
    () => cdp.send('Input.imeSetComposition', { text: 'は', selectionStart: 1, selectionEnd: 1 }))
  await startsAgain('a press that did not count', () => page.keyboard.press('Alt+Enter'))
  await startsAgain('the keyboard back in the box', () => two.focus(), () => one.focus())
  {
    const id = await raise()
    await marked()
    await page.keyboard.type('a message')
    await enter()
    await enter()
    await wait(400)
    const waiting = chatOf('s_two').locator('.composer .chat-sent').getByText('a message')
    check('a message sent with Enter pressed twice does not answer a card that was there', answersTo(id).length === 0 && (await two.inputValue()) === '' && await waiting.isVisible(),
      `${JSON.stringify(answersTo(id))} ${await two.inputValue()}`)
    await chatOf('s_two').getByRole('button', { name: 'Cancel queued message' }).click()
    await two.fill('')
    await thenWorks('after a message sent', id)
  }
  {
    await two.fill('')
    await two.focus()
    await page.keyboard.down('Enter')
    const id = run()
    await shows(id)
    for (let i = 0; i < 12; i++) {
      await page.keyboard.down('Enter')
      await wait(90)
    }
    check('Enter held down since before the card does not answer it', answersTo(id).length === 0)
    await page.keyboard.up('Enter')
    await thenWorks('a card under a held key, once let go', id)
  }
  {
    await two.fill('')
    await two.focus()
    const id = run()
    for (let i = 0; i < 14; i++) {
      await enter()
      await wait(110)
    }
    check('Enter pressed again and again does not answer', (await card.count()) === 1 && answersTo(id).length === 0)
    await thenWorks('after many presses', id)
  }

  // --- It does not answer ---
  const takeQueuedBack = async () => {
    const cancel = chatOf('s_two').getByRole('button', { name: 'Cancel queued message' })
    await cancel.first().click()
    await until(async () => (await cancel.count()) === 0)
  }
  const clear = async () => { await two.fill(''); await two.focus() }
  await refuses('a space in the box', () => two.fill(' '), clear)
  await refuses('a file attached', async () => {
    // A long text that is pasted is attached as a file.
    await two.evaluate((el, text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, 'A long line of notes.\n'.repeat(3000))
    await chatOf('s_two').locator('.composer-attachments .attachment-remove').waitFor()
  }, async () => {
    // Enter sent it, as it does: it waits behind the card, and comes back into the box.
    await takeQueuedBack()
    await chatOf('s_two').locator('.composer-attachments .attachment-remove').click()
    await clear()
  })
  await refuses('a quoted message', async () => {
    await chatOf('s_two').locator('.chat-reply-button').first().evaluate((el) => el.click())
    await chatOf('s_two').locator('.composer-reply').waitFor()
    await two.focus()
  }, async () => {
    await chatOf('s_two').getByRole('button', { name: 'Cancel reply' }).click()
    await clear()
  })
  await refuses('a word being put together', () => cdp.send('Input.imeSetComposition', { text: 'は', selectionStart: 1, selectionEnd: 1 }),
    async () => { await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 }); await clear() },
    async () => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    })
  for (const key of ['Shift', 'Control', 'Alt', 'Meta']) {
    const id = await raise()
    await marked()
    await page.keyboard.press(`${key}+Enter`)
    await wait(300)
    check(`${key}+Enter does not answer`, answersTo(id).length === 0)
    await clear()
    await thenWorks(`after ${key}+Enter`, id)
  }
  const row = page.locator('.sidebar button.session[data-session-id="s_two"]')
  await refuses('the keyboard on a row of the sidebar', () => row.focus(), clear, async () => { await page.keyboard.down('Enter'); await page.keyboard.up('Enter') })
  await refuses('the keyboard in the find bar', async () => {
    await page.keyboard.press(command('Control+f'))
    await chatOf('s_two').locator('.terminal-search input').focus()
  }, async () => { await page.keyboard.press('Escape'); await clear() })
  await refuses('the keyboard in a terminal', () => page.locator('.pane[data-pane-id="p3"] .xterm-helper-textarea').focus(), clear)
  await refuses('the keyboard in another chat', () => one.focus(), clear)
  await refuses('the keyboard in the field for a reason', async () => {
    await card.getByRole('button', { name: 'Decline with reason' }).click()
    await card.locator('textarea').focus()
  }, async () => { await page.keyboard.press('Escape'); await wait(100); await clear() })
  await refuses('a menu open', async () => {
    await page.keyboard.press('Alt+m')
    await page.locator('.options-menu').first().waitFor()
    await two.evaluate((el) => el.focus())
    if (!(await page.locator('.options-menu').first().isVisible())) throw new Error('the menu closed')
  }, async () => {
    for (let i = 0; i < 3 && (await page.locator('.options-menu').count()); i++) { await page.keyboard.press('Escape'); await wait(100) }
    await page.mouse.click(700, 300)
    await until(async () => (await page.locator('.options-menu').count()) === 0)
    await clear()
  })
  await refuses('a menu open away from the card', async () => {
    await page.locator('.sidebar button.session[data-session-id="s_one"]').click({ button: 'right' })
    await page.locator('.tab-menu').first().waitFor()
    await two.evaluate((el) => el.focus())
    if (!(await page.locator('.tab-menu').first().isVisible())) throw new Error('the menu closed')
  }, async () => {
    await page.keyboard.press('Escape')
    await wait(100)
    if (await page.locator('.tab-menu').count()) await page.mouse.click(700, 300)
    await until(async () => (await page.locator('.tab-menu').count()) === 0)
    await clear()
  })
  await refuses('something over the card', () => card.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const over = document.createElement('div')
    over.id = 'over'
    over.style.cssText = `position:fixed;z-index:9999;background:#888;left:${r.left}px;top:${r.top}px;width:60px;height:${r.height}px`
    document.body.append(over)
  }), () => page.evaluate(() => document.getElementById('over').remove()))
  await refuses('a card in another workbench', async () => {
    await page.locator('.workbench-list .workbench', { hasText: 'Other' }).first().click()
    await chatOf('s_two').waitFor({ state: 'hidden' })
    await nowhere()
  }, async () => {
    await page.locator('.workbench-list .workbench', { hasText: 'Main' }).first().click()
    await two.waitFor()
    await clear()
  })
  {
    const long = Array.from({ length: 40 }, (_, i) => `\n  && echo part-${i}`).join('')
    const id = await raise(long)
    await wait(STEADY + 400)
    await enter()
    await wait(300)
    check('a command longer than the card shows: no ↵, and Enter does not answer', (await mark.count()) === 0 && answersTo(id).length === 0)
    await card.locator('.approval-detail').evaluate((el) => { el.scrollTop = el.scrollHeight })
    await thenWorks('a long command read to its end', id)
  }
  {
    const id = await raise('x'.repeat(4200))
    await card.locator('.approval-detail').evaluate((el) => { el.scrollTop = el.scrollHeight })
    await wait(STEADY + 400)
    await enter()
    await wait(300)
    check('a command too long for the card to hold is not answered by Enter', (await mark.count()) === 0 && answersTo(id).length === 0)
    await gone(id)
  }
  {
    const sent = ' && echo a\u202eb\u200bc\u00a0d'
    const id = await raise(sent)
    const says = await card.locator('.approval-detail').innerText()
    await captureWindow(app, join(shotsDir, 'approve-codes.png'))
    check('a letter that cannot be seen shows as its code', says.endsWith('echo a<U+202E>b<U+200B>c<U+00A0>d'), JSON.stringify(says))
    await wait(STEADY + 400)
    await enter()
    await wait(300)
    check('with such a code on the card there is no ↵, and Enter does not answer', (await mark.count()) === 0 && answersTo(id).length === 0)
    await card.getByRole('button', { name: 'Yes', exact: true }).click()
    check('its button does, and the command goes back as it was sent', await until(() => allowedOnce(id) && answersTo(id)[0].answer.updatedInput.command.endsWith(sent)), JSON.stringify(answersTo(id)))
    await until(async () => (await card.count()) === 0)
    await clear()
  }
  {
    const id = await raise()
    const other = run('s_one')
    await shows(other, chatOf('s_one').locator('.approval'))
    await nowhere()
    await wait(STEADY + 400)
    const marks = await page.locator('.approval kbd').count()
    await enter()
    await wait(300)
    check('with two cards on screen and the keyboard nowhere, no ↵, and Enter answers neither', marks === 0 && !answersTo(id).length && !answersTo(other, 's_one').length)
    await one.focus()
    const there = await until(async () => (await chatOf('s_one').locator('.approval-yes kbd').count()) === 1, 5000)
    await enter()
    check('with the keyboard in one of them, only its own', there && await until(() => allowedOnce(other, 's_one')) && answersTo(id).length === 0)
    await clear()
    await thenWorks('then the other', id)
  }
  {
    const cli = JSON.parse(readFileSync(join(claudeConfig, 'cli-s_two'), 'utf8'))
    const secret = () => void fetch(cli.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: cli.session, args: ['secret', 'request', '--label=Token', '--reason=For a check'], cwd: project }) }).catch(() => {})
    // Only a press of the person's own ends the wait.
    const press = async () => { await two.click(); await two.fill('') }
    await refuses('another card in the same chat, and its field gone with the keyboard in it', async () => {
      secret()
      const field = chatOf('s_two').locator('.secret-card input')
      await field.waitFor()
      await two.focus()
      await wait(STEADY + 200)
      check('with another card in the chat, no ↵', (await mark.count()) === 0)
      await field.click()
      await page.keyboard.type('ab')
      await page.evaluate(async () => { for (const r of await window.oyakata.pendingSecrets()) await window.oyakata.answerSecret(r.id, null) })
      await until(async () => (await field.count()) === 0)
    }, press)
    // Answered in its own field, or gone and the keyboard brought to the box: a press may still be meant for it.
    for (const [then, slowly] of [['', false], ['F6', false], ['', true], ['F6', true]]) {
      // The answer takes a while on a busy computer: the field is switched off before it goes.
      await app.evaluate(({ ipcMain }, ms) => {
        const handlers = ipcMain._invokeHandlers
        const real = (globalThis.realSecret ??= handlers.get('secret:answer'))
        handlers.set('secret:answer', async (...args) => { await new Promise((r) => setTimeout(r, ms)); return real(...args) })
      }, slowly ? 600 : 0)
      await refuses(`a card with a field answered with Enter${slowly ? ', slowly' : ''}${then && ', then the keyboard moved to the box'}`, async () => {
        secret()
        const field = chatOf('s_two').locator('.secret-card input')
        await field.waitFor()
        await field.click()
        await page.keyboard.type('made-up')
        await enter()
        await until(async () => (await field.count()) === 0)
        for (let i = 0; then && i < 8 && !(await inBox(two)); i++) await page.keyboard.press(then)
        if (then && !(await inBox(two))) throw new Error(`F6 did not reach the box: ${await focused()}`)
      }, press)
    }
  }
  {
    const ids = [await raise(), run()]
    await card.getByRole('button', { name: 'Review pending requests' }).click()
    await two.focus()
    await wait(STEADY + 400)
    await enter()
    await wait(300)
    check('the list of requests is not allowed by Enter', ids.every((id) => !answersTo(id).length) && (await card.locator('kbd').count()) === 0)
    await card.getByRole('button', { name: 'Back', exact: true }).click()
    await clear()
    await marked()
    await enter()
    await wait(300)
    check('back from it, Enter allows the first alone', allowedOnce(ids[0]) && !answersTo(ids[1]).length)
    await shows(ids[1])
    await thenWorks('then the second', ids[1])
  }
  for (const [what, tool, input] of [['a plan', 'ExitPlanMode', { plan: 'Do it step by step' }], ['a question', 'AskUserQuestion', { questions: [{ question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'r' }, { label: 'Blue', description: 'b' }], multiSelect: false }] }]]) {
    await clear()
    const id = send('s_two', tool, input)
    const asks = chatOf('s_two').locator('.plan-card, .question-card')
    await asks.waitFor()
    await wait(STEADY + 400)
    await enter()
    await wait(300)
    check(`${what} is not answered by Enter`, answersTo(id).length === 0 && (await asks.locator('kbd').count()) === 0)
    takeBack('s_two', id)
    await until(async () => (await asks.count()) === 0)
  }
  for (const [what, tool, input, more] of [
    ['a request that gives a reason of its own', 'Bash', { command: 'npm run more', description: 'A step' }, { decision_reason: 'It is not the usual one', decision_reason_type: 'other' }],
    ['a request that reaches out of the folder', 'Bash', { command: 'touch ../made.txt' }, { blocked_path: join(userData, 'made.txt') }],
    ['a request with a field the card does not know', 'Bash', { command: 'npm run more', description: 'A step', a_new_field: 'x' }],
    ['a tool the card does not know', 'ANewTool', { text: 'Do it' }],
    ['a command with a timeout that is no number', 'Bash', { command: 'npm run more', description: 'A step', timeout: 'long' }],
  ]) {
    await clear()
    const id = send('s_two', tool, input, more)
    await card.waitFor()
    await wait(STEADY + 400)
    const shown = await mark.count()
    await enter()
    await wait(300)
    check(`${what} is not answered by Enter`, shown === 0 && answersTo(id).length === 0, `${shown} ${JSON.stringify(answersTo(id))}`)
    await card.getByRole('button', { name: 'Yes', exact: true }).click()
    check(`${what} is answered by its button`, await until(() => allowedOnce(id)))
    await until(async () => (await card.count()) === 0)
  }
  for (const [input, line] of [
    [{ timeout: 600_000 }, 'Timeout: 10m'],
    [{ run_in_background: true }, 'Runs in the background'],
    [{ run_in_background: true, timeout: 5_400_000 }, 'Runs in the background · Timeout: 1h 30m'],
  ]) {
    await clear()
    const asked = { command: 'npm run more', description: 'A step', ...input }
    const id = send('s_two', 'Bash', asked)
    await marked()
    check(`a command's card says: ${line}`, (await card.locator('.approval-detail').innerText()) === 'npm run more' && (await card.getByText(line, { exact: true }).count()) === 1, await card.innerText())
    await enter()
    check(`and Enter allows it as it was asked: ${line}`, await until(() => allowedOnce(id) && JSON.stringify(answersTo(id)[0].answer.updatedInput) === JSON.stringify(asked)), JSON.stringify(answersTo(id)))
    await until(async () => (await card.count()) === 0)
  }
  {
    // The answer held on its way: a second press, and a press after the pointer's, send no other.
    await app.evaluate(({ ipcMain }) => {
      const handlers = ipcMain._invokeHandlers
      const real = handlers.get('approval:answer')
      globalThis.answersSent = 0
      handlers.set('approval:answer', async (...args) => {
        globalThis.answersSent++
        await new Promise((r) => setTimeout(r, 1500))
        return real(...args)
      })
      globalThis.putBack = () => handlers.set('approval:answer', real)
    })
    for (const how of ['Enter', 'the pointer']) {
      await app.evaluate(() => { globalThis.answersSent = 0 })
      const id = await raise()
      await marked()
      if (how === 'Enter') await enter()
      else {
        await card.getByRole('button', { name: 'Yes', exact: true }).click()
        await two.focus()
      }
      await wait(STEADY + 250)
      const shown = await mark.count()
      await enter()
      await until(() => allowedOnce(id))
      await wait(200)
      check(`an answer on its way from ${how} is not sent again by Enter`, shown === 0 && (await app.evaluate(() => globalThis.answersSent)) === 1 && allowedOnce(id))
      await until(async () => (await card.count()) === 0)
    }
    await app.evaluate(() => globalThis.putBack())
  }
  {
    const id = await raise()
    await page.locator('.sidebar .side-turn').click()
    const turns = page.getByRole('dialog', { name: 'Your turn' })
    await turns.getByRole('button', { name: 'Yes', exact: true }).waitFor()
    await wait(STEADY + 400)
    check('the card in Your turn has no ↵', (await page.locator('.approval kbd').count()) === 0)
    await turns.getByRole('button', { name: 'Close', exact: true }).click()
    await clear()
    await thenWorks('after Your turn', id)
  }
  // Sending with Ctrl+Enter, Enter in the box starts a new line.
  const sendWith = async () => {
    await page.keyboard.press(command('Control+,'))
    const settings = page.locator('.modal.settings')
    await settings.waitFor()
    await settings.getByRole('checkbox', { name: /Enter adds a new line/ }).click()
    await page.keyboard.press('Escape')
    await until(async () => (await settings.count()) === 0)
  }
  await sendWith()
  await refuses('Ctrl+Enter as the key that sends', clear, async () => { await sendWith(); await clear() })
  check('no card was ever answered but with Yes', [...lines('answers', 's_one'), ...lines('answers', 's_two')].every((a) => a.answer.behavior === 'allow' && !a.answer.updatedPermissions))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
