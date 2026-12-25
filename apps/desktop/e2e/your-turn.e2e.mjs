// End-to-end check of "Your turn": the sessions waiting for the person, counted at the top of the
// sidebar and answered one after another in one box.
//
//   pnpm build && node e2e/your-turn.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The Claude Code sessions run a stand-in that posts the app's
// hooks when a file next to it says so, and writes down what is typed to it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { giveCue, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(join(userData, 'claude-home', 'projects', 'stand-in'), { recursive: true })
mkdirSync(join(userData, 'codex-home'), { recursive: true })
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// The conversation the first session's hooks name: what "Your turn" shows the end of.
const conversations = { s_main: '11111111-1111-4111-8111-111111111111', s_first: '22222222-2222-4222-8222-222222222222', s_second: '33333333-3333-4333-8333-333333333333' }
writeFileSync(
  join(userData, 'claude-home', 'projects', 'stand-in', `${conversations.s_first}.jsonl`),
  [
    { type: 'user', timestamp: new Date(RECENT).toISOString(), message: { role: 'user', content: 'Which name should the helper have?' } },
    { type: 'assistant', timestamp: new Date(RECENT).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Two names fit. Which one should I use?' }] } },
  ].map((line) => JSON.stringify(line)).join('\n') + '\n',
)

const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const post = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (!url) return ''
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: ${JSON.stringify(conversations)}[process.env.OYAKATA_SESSION_ID], ...extra }) }).catch(() => null)
  return res ? res.text() : ''
}
const cue = process.env.OYAKATA_E2E_CUE_DIR + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  // Hold this prompt on screen through the next edit, until Enter reaches the terminal.
  if (what === 'filled') draw('Filled', 'x')
  if (what === 'empty') draw('Empty', '')
  if (what === 'turn') {
    void post('UserPromptSubmit')
    setTimeout(() => void post('Stop'), 300)
  }
  if (what === 'ask') {
    void post('UserPromptSubmit')
    setTimeout(async () => {
      writeFileSync(cue + '.decision', await post('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'pnpm build' }, agent_id: 'build-helper', agent_type: 'Builder' }))
    }, 300)
  }
}, 150)
process.stdin.setRawMode?.(true)
const rule = '\\u2500'.repeat(32)
const draw = (label, text) => process.stdout.write('\\x1b[2J\\x1b[H' + label + '\\r\\n' + rule + '\\r\\n\\u276f ' + text + '\\r\\n' + rule)
process.stdin.on('data', (d) => {
  appendFileSync(cue + '.typed', d)
  const keys = d.toString()
  if (keys.includes('\\x1b[3~')) draw('Cleared', '')
  if (keys.includes('\\x1b[A')) draw('History', 'recalled')
  if (keys.includes('\\r')) process.stdout.write('\\x1b[2J\\x1b[Hready\\r\\n')
})
`,
)
const cueDir = join(userData, 'cues')
mkdirSync(cueDir, { recursive: true })
const cue = (sessionId, what) => giveCue(join(cueDir, sessionId), what)
const read = (name) => (existsSync(join(cueDir, name)) ? readFileSync(join(cueDir, name), 'utf8') : '')

const claude = (id, title, at) => ({ id, vendor: 'claude', cwd: repo, title, createdAt: at, lastActiveAt: RECENT + at })
// Two runs of a scheduled task, of the last two days.
const nights = [1, 2].map((n) => new Date().setHours(12, 0, 0, 0) - n * 86_400_000)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [claude('s_main', 'Main work', 1), claude('s_first', 'First to wait', 2), claude('s_second', 'Second to wait', 3), ...nights.map((createdAt, i) => ({ ...claude(`s_night_${i}`, 'Nightly look', 4 + i), createdAt, scheduledTask: 'sched-nightly' }))],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_main', tabs: ['s_main', 's_first', 's_second'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${agent}'` } },
  }),
)

// The second was made for a scheduled task, whose next runs are skipped after it asks (and one was before).
const skippedRun = (n) => ({ taskId: 'sched-morning', dueAt: RECENT + n, at: n ? Date.now() + 3_600_000 : RECENT, status: 'skipped-running' })
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({
    tasks: [{ id: 'sched-morning', name: 'Second to wait', enabled: false, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'claude', cwd: repo, prompt: 'Look.', createdAt: 1 }],
    runs: { 'sched-morning': [{ taskId: 'sched-morning', dueAt: RECENT, at: RECENT, status: 'started', sessionId: 's_second' }, skippedRun(0), skippedRun(1), skippedRun(2), skippedRun(3)] },
    checkedAt: {},
    waiting: {},
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 8000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    CODEX_HOME: join(userData, 'codex-home'),
    OYAKATA_E2E_CUE_DIR: cueDir.replace(/\\/g, '/'),
  },
})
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
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  const tab = (title) => page.locator('.pane .tab', { hasText: title })
  const drawn = (word) => until(page, async () => (await page.locator('.pane .xterm-rows').allTextContents()).join('').includes(word))
  // Each starts when first shown; then back to the first, so the others are out of sight.
  for (const title of ['First to wait', 'Second to wait', 'Main work']) {
    await tab(title).click()
    await page.waitForTimeout(1500)
    if (title === 'First to wait') {
      const box = page.locator('.pane .xterm-helper-textarea').first()
      await box.press('Enter')
      await box.press('x')
      cue('s_first', 'filled')
      check('the typed character is visible before Backspace', await drawn('Filled'))
      await box.press('Backspace')
      await box.press('Enter')
      await box.press('x')
      await box.press('ArrowLeft')
      await box.press('Delete')
      check('Delete clears the visible prompt', await drawn('Cleared'))
      await box.press('Enter')
      check('empty submissions reached the terminal', await until(page, async () => read('s_first.typed').split('\r').length >= 4))
    }
  }
  const nightly = await page.locator('.sidebar .session', { hasText: 'Nightly look' }).locator('.s-day').allInnerTexts()
  const dayText = (at) => new Date(at).toLocaleDateString('en-US', { ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }), month: 'numeric', day: 'numeric' })
  check('two runs of one name say the day each ran', nightly.sort().join() === nights.map(dayText).sort().join(), nightly.join(' | '))
  const turn = page.locator('.sidebar .side-turn')
  check('nothing waits, so there is no "Your turn"', (await turn.count()) === 0)

  const region = page.locator('.session-announcements[role="status"][aria-live="polite"][aria-atomic="true"]')
  check('one empty, visually hidden status region is ready before any announcement',
    await region.count() === 1 && await region.evaluate(el => getComputedStyle(el).clipPath === 'inset(50%)' && !el.textContent))
  await region.evaluate(el => {
    window.sessionMessages = []
    new MutationObserver(() => {
      if (el.textContent) window.sessionMessages.push(el.textContent)
    }).observe(el, { childList: true, subtree: true, characterData: true })
  })
  const announced = () => page.evaluate(() => window.sessionMessages.join('|'))
  const windowTitle = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())
  const initialTitle = await windowTitle()
  await page.evaluate(() => window.oyakata.notePrompt('s_main', 'terminal'))
  cue('s_main', 'turn')
  // A hook alone is also sent for automatic work, including unprefixed prompts.
  cue('s_first', 'turn')
  await page.locator('.sidebar .session.unread', { hasText: 'First to wait' }).waitFor()
  check('empty Enter, including before Backspace is echoed, leaves automatic work unclaimed', await turn.count() === 0)
  check('the visible session finished', await until(page, async () => (await tab('Main work').getAttribute('title')).includes('Done')))
  await page.waitForTimeout(500)
  check('neither visible nor automatic work is announced', await announced() === '', await announced())
  for (const edit of [false, true]) {
    await tab('First to wait').click()
    await turn.waitFor({ state: 'hidden' })
    const history = page.locator('.pane .xterm-helper-textarea').first()
    const start = read('s_first.typed').length
    await history.press('ArrowUp')
    check('Up recalls a prompt without typing any new text', await drawn('recalled'))
    // The stand-in leaves the recalled text on screen until Enter, even after Backspace.
    if (edit) await history.press('Backspace')
    await history.press('Enter')
    check('the history submission reaches the terminal', await until(page, async () => {
      const keys = read('s_first.typed').slice(start)
      return edit ? /[\x7f\x08]\r/.test(keys) : keys.includes('\r')
    }))
    await tab('Main work').click()
    cue('s_first', 'turn')
    check(edit ? 'editing history before the redraw still counts' : 'a reply to a prompt from history is counted',
      await until(page, async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1')))
    const expected = edit ? 'First to wait finished.|First to wait finished.' : 'First to wait finished.'
    check('each new completion is announced once, even with identical wording', await until(page, async () => await announced() === expected), await announced())
  }
  const beforeTurn = read('s_first.typed')
  cue('s_second', 'ask')
  check('and so is a request for approval', await until(page, async () => (await turn.innerText()).includes('2')), await turn.innerText())

  const expectedMessages = 'First to wait finished.|First to wait finished.|Your turn in Second to wait.'
  check('the request names its session once', await until(page, async () => await announced() === expectedMessages), await announced())
  await turn.click()
  const box = page.getByRole('dialog', { name: 'Your turn' })
  const titles = () => box.locator('.turn-title').allInnerTexts()
  check('the longest waiting comes first', await until(page, async () => (await titles()).join() === 'First to wait,Second to wait'), (await titles()).join())
  const metas = () => box.locator('.turn-meta').allInnerTexts()
  check('the one that asks says how many runs of its task were skipped meanwhile', await until(page, async () => (await metas())[1]?.endsWith(' · 3 runs skipped since') && !(await metas())[0].includes('skipped')), (await metas()).join(' | '))
  check('the first is open with the end of its last answer', await until(page, async () => (await box.locator('.turn-last').innerText()).includes('Which one should I use?')))
  await shot('your-turn-1-reply.png')
  check('showing the reply adds no announcement or reply text and leaves the window title alone',
    await announced() === expectedMessages && await windowTitle() === initialTitle, await announced())

  // Marked read without opening it: only a finished turn can be, and what was written stays.
  const reply = box.getByRole('textbox', { name: 'Reply to First to wait' })
  const markRead = box.getByRole('button', { name: 'Mark as read', exact: true })
  check('only the finished turn can be marked as read, not the request', (await markRead.count()) === 1 && (await box.locator('.turn-list > li', { hasText: 'First to wait' }).getByRole('button', { name: 'Mark as read' }).count()) === 1)
  await reply.fill('Use the first')
  await markRead.click()
  check('marked as read, it leaves and the next one opens', await until(page, async () => (await titles()).join() === 'Second to wait' && (await box.locator('.turn-list > li.open .approval').count()) === 1), (await titles()).join())
  check('its tab was not opened, nor anything sent', (await tab('Main work').getAttribute('class')).includes('on') && read('s_first.typed') === beforeTurn)
  await page.keyboard.press('Escape')
  check('Escape closes the box', await until(page, async () => (await box.count()) === 0))
  await page.locator('.sidebar .project .session', { hasText: 'First to wait' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Mark as unread' }).click()
  check('marked as unread in the sidebar, it waits again', await until(page, async () => (await turn.innerText()).includes('2')), await turn.innerText())
  await turn.click()
  check('in its place, with the reply begun', await until(page, async () => (await titles()).join() === 'First to wait,Second to wait' && (await reply.inputValue()) === 'Use the first'), (await titles()).join())
  // Marking one that is not open leaves the open one as it is, and the keyboard in the box.
  await box.locator('.turn-pick', { hasText: 'Second to wait' }).click()
  await markRead.click()
  check('marking another row keeps the open one', await until(page, async () => (await titles()).join() === 'Second to wait' && (await box.locator('.turn-list > li.open').innerText()).includes('Second to wait')))
  check('and the keyboard stays in the box', await box.evaluate((el) => el.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  check('and Escape still closes the box', await until(page, async () => (await box.count()) === 0))
  await page.locator('.sidebar .project .session', { hasText: 'First to wait' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Mark as unread' }).click()
  await until(page, async () => (await turn.innerText()).includes('2'))
  await turn.click()
  await until(page, async () => (await titles()).length === 2)

  await reply.fill('Use the first name')
  // Type again in the same event loop turn, before the session can acknowledge the reply.
  await reply.evaluate((field) => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Next reply')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  check('the reply is typed to that session', await until(page, async () => read('s_first.typed').includes('Use the first name')), JSON.stringify(read('s_first.typed')))
  check('and the next one opens', await until(page, async () => (await titles()).join() === 'Second to wait'), (await titles()).join())
  const bold = (title) => page.locator('.sidebar .project .session.unread', { hasText: title })
  check('the reply it answered is read: its row is bold no more', await until(page, async () => (await bold('First to wait').count()) === 0))
  check('one that still asks is bold', (await bold('Second to wait').count()) === 1)
  const allow = box.locator('.approval').getByRole('button', { name: 'Yes', exact: true })
  check('Your turn names the agent asking to build', await until(page, async () => (await box.locator('.approval .prompt-source').allTextContents()).join() === 'Builder'))
  check('with its request and the buttons to answer it', await until(page, async () => (await allow.count()) === 1))
  check('and, as it runs in a terminal, the way to it', (await box.getByText('Show terminal').count()) === 1)
  await shot('your-turn-2-approval.png')
  await allow.click()
  check('allowing it reaches the agent', await until(page, async () => read('s_second.decision').includes('"allow"')), read('s_second.decision'))
  check('nor is the one that was allowed', await until(page, async () => (await bold('Second to wait').count()) === 0))
  check('nothing is left', await until(page, async () => (await box.innerText()).includes('Nothing is waiting for you.')), await box.innerText())
  await page.keyboard.press('Escape')
  check('and the sidebar stops offering it', await until(page, async () => (await turn.count()) === 0))

  // From the jump palette too.
  cue('s_first', 'turn')
  await until(page, async () => (await turn.count()) === 1)
  await page.keyboard.press(command('Control+j'))
  const palette = page.getByRole('dialog', { name: 'Jump to a session' })
  await palette.locator('.palette-turn').waitFor()
  await page.keyboard.press(command('Control+Enter'))
  check('Ctrl+Enter in the jump palette opens it', await until(page, async () => (await box.count()) === 1 && (await palette.count()) === 0))
  check('the next reply survived the previous send', (await reply.inputValue()) === 'Next reply')
  await box.locator('.turn-row').getByRole('button', { name: 'Open', exact: true }).click()
  check('"Open" shows the session in its pane', await until(page, async () => (await box.count()) === 0 && (await tab('First to wait').getAttribute('class')).includes('on')))

  // What the session answers afterwards, to another session, is not what "Your turn" shows.
  const terminal = page.locator('.pane .xterm-helper-textarea').first()
  cue('s_first', 'empty')
  check('the prompt is empty before typing', await drawn('Empty'))
  await terminal.press('x')
  await terminal.press('Enter')
  check('the terminal received x and Enter', await until(page, async () => read('s_first.typed').endsWith('x\r')))
  await tab('Main work').click()
  cue('s_first', 'turn')
  check('the reply is counted even before the terminal echoes x', await until(page, async () => (await turn.count()) === 1))
  const later = new Date(Date.now() + 60_000).toISOString()
  appendFileSync(
    join(userData, 'claude-home', 'projects', 'stand-in', `${conversations.s_first}.jsonl`),
    [
      // As Claude Code writes them: some lines, with no time of their own, among the others.
      { type: 'last-prompt' },
      { type: 'user', timestamp: later, message: { role: 'user', content: 'An errand from another session' } },
      { type: 'mode' },
      { type: 'assistant', timestamp: later, message: { role: 'assistant', content: [{ type: 'text', text: 'The errand is done.' }] } },
      { type: 'session-owner' },
    ].map((line) => JSON.stringify(line)).join('\n') + '\n',
  )
  await turn.click()
  check('it shows the answer to you, not the later one', await until(page, async () => (await box.locator('.turn-last').innerText()).includes('Which one should I use?')), await box.locator('.turn-last').innerText().catch(() => ''))
  // A reply not sent yet outlives the page.
  await reply.fill('Half a reply')
  await page.reload()
  await page.waitForSelector('.pane .xterm')
  await turn.click()
  check('a reply begun is there after the page is loaded again', await until(page, async () => (await reply.inputValue()) === 'Half a reply'), await reply.inputValue().catch(() => 'no box'))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
