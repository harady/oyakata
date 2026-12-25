// End-to-end check of writing from a phone to a session that is not running: one in no pane, so not
// started since the app opened, and one whose agent ended. There is no Restart to press on a phone:
// the page says so, and the message starts the session and reaches its agent. A session started on
// the phone shows its first message at once. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-starts-session.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, with a stand-in for Claude Code; the phone is a window of the
// phone's size with no bridge to the app, which opens the page over HTTP.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'web')
mkdirSync(work)
// A Git repository with a first commit, for a session in a new worktree of it.
for (const args of [['init', '-q', '-b', 'main'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'first']]) execFileSync('git', args, { cwd: work })
// A branch of its own, one commit on, to start a worktree from.
for (const args of [['switch', '-q', '-c', 'next'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'on next'], ['switch', '-q', 'main']]) execFileSync('git', args, { cwd: work })
const port = 20000 + Math.floor(Math.random() * 20000)
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
// A second account, used last in another project.
const secondHome = join(userData, 'claude-second')
mkdirSync(join(secondHome, 'projects', 'e2e-project'), { recursive: true })
const api = join(userData, 'api')
mkdirSync(api)
const apiKey = process.platform === 'win32' ? api.replaceAll('\\', '/').toLowerCase() : api
const conversation = 'd1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
const at = new Date().toISOString()
writeFileSync(
  join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u1', timestamp: at, cwd: work, message: { role: 'user', content: 'Earlier' } },
    { type: 'assistant', uuid: 'a1', timestamp: at, cwd: work, message: { content: [{ type: 'text', text: 'Said earlier' }], stop_reason: 'end_turn' } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)

// A stand-in for Claude Code: it writes its record of the conversation as Claude Code does, says
// each message back, takes a while to start, and ends when told to quit. With "ask-trust" in its
// folder, it first asks whether to trust the folder under a rule, as Claude Code 2.1.357 does, its
// arrow on the choice the file names, writes down what it is sent meanwhile, and closes the
// question itself a while later.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'started.jsonl'), JSON.stringify({ args, cwd: process.cwd() }) + '\\n')
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const id = arg('--resume') ?? arg('--session-id') ?? randomUUID()
const hooks = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')).hooks ?? {} : {}
const post = (name, body = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...body }) }) : Promise.resolve(null)
}
const file = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project', id + '.jsonl')
let n = Date.now()
const line = (o) => appendFileSync(file, JSON.stringify({ uuid: 'x' + ++n, timestamp: new Date().toISOString(), ...o }) + '\\n')
const say = (text) => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
// One that cannot start: it ends at once.
if (existsSync(join(process.env.CLAUDE_CONFIG_DIR, 'cannot-start'))) process.exit(1)
if (!existsSync(file)) writeFileSync(file, '')
await new Promise((r) => setTimeout(r, 2500))
const askFile = join(process.env.CLAUDE_CONFIG_DIR, 'ask-trust')
let asking = existsSync(askFile) ? readFileSync(askFile, 'utf8').trim() : ''
const arrow = (n) => (asking === n ? '❯' : ' ')
process.stdout.write('\\x1b[?2004h' + (asking ? '─'.repeat(60) + '\\r\\n Trust this folder?\\r\\n ' + process.cwd() + '\\r\\n\\r\\n Files here can run code without asking.\\r\\n\\r\\n ' + arrow('1') + ' First choice\\r\\n ' + arrow('2') + ' Second choice\\r\\n\\r\\n enter to confirm · esc to cancel\\r\\n' : 'stand-in agent ready\\r\\n'))
if (asking) setTimeout(() => {
  asking = ''
  process.stdout.write('\\x1b[2J\\x1b[H' + 'stand-in agent ready\\r\\n')
}, 8000)
void post('SessionStart')
process.stdin.setRawMode?.(true)
let buf = ''
process.stdin.on('data', (d) => {
  if (asking) return appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'asked-input.txt'), d)
  buf += d.toString()
  let at
  while ((at = buf.search(/\\r/)) >= 0) {
    const text = buf.slice(0, at).replace(/\\x1b\\[20[01]~/g, '').trim()
    buf = buf.slice(at + 1)
    if (!text) continue
    if (text === 'quit') process.exit(0)
    void (async () => {
      await post('UserPromptSubmit', { prompt: text })
      line({ type: 'user', message: { role: 'user', content: text } })
      say('Echo: ' + text)
      await post('Stop')
    })()
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_build', vendor: 'claude', cwd: work, title: 'Build', createdAt: 1, lastActiveAt: Date.now() - 60_000, vendorSessionId: conversation, view: 'chat' }, { id: 's_api', vendor: 'shell', cwd: api, title: 'Api', createdAt: 0, archived: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    // New sessions in a terminal, as the stand-in runs.
    settings: { mobile: true, allowSkippingPermissions: false, defaultSessionView: 'terminal', commands: { codex: 'oyakata-test-missing-codex', claude: `node '${agent}'` }, trustedFolders: [work, api], accounts: { claude: [{ name: 'Second', folder: secondHome }] }, rememberedAccounts: { [apiKey]: { claude: secondHome } } },
  }),
)

// A scheduled task of Claude Code's, run by hand below: it starts in a terminal, as sessions do here.
writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({
  tasks: [{ id: 'sched-terminal', name: 'Terminal run', enabled: false, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'claude', cwd: work, prompt: 'scheduled words', createdAt: Date.now() }],
  runs: {},
  checkedAt: {},
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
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
    OYAKATA_MOBILE_PORT: String(port),
    CLAUDE_CONFIG_DIR: claudeHome,
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
  },
})
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  // The page may open a moment after the window.
  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  const row = phone.locator('.phone-session', { hasText: 'Build' })
  await row.waitFor()
  const status = () => row.locator('.status').innerText()
  check('a session in no pane is not started', (await status()).includes('Not started'), await status())

  await row.click()
  const chat = phone.locator('.phone-chat .chat')
  const box = phone.locator('.phone-chat textarea')
  check('its chat says a message starts it', await until(async () => (await phone.locator('.composer-note').innerText()).includes('Your message starts it again')) && (await box.isEnabled()))
  await shot('mobile-starts-session-1-stopped.png')
  await box.fill('first words')
  await box.press('Enter')
  check('the message shows as waiting at once', await until(async () => (await chat.innerText()).includes('first words'), 3_000))
  check('and reaches the agent once it runs', await until(async () => (await chat.innerText()).includes('Echo: first words'), 40_000), (await chat.innerText()).replace(/\s+/g, ' ').slice(-200))
  check('once', (await chat.innerText()).split('Echo: first words').length === 2)
  check('in its own conversation', (await chat.innerText()).includes('Said earlier'))

  // Its agent ends.
  await box.fill('quit')
  await box.press('Enter')
  check('its agent ended, the chat says a message starts it', await until(async () => (await phone.locator('.composer-note').innerText()).includes('Your message starts it again'), 20_000), (await phone.locator('.phone-chat').innerText()).replace(/\s+/g, ' '))
  await box.fill('second words')
  await box.press('Enter')
  await box.fill('third words')
  await box.press('Enter')
  check('a message starts it again', await until(async () => (await chat.innerText()).includes('Echo: second words'), 40_000), (await chat.innerText()).replace(/\s+/g, ' ').slice(-200))
  check('and one sent while it starts comes after', await until(async () => (await chat.innerText()).includes('Echo: third words'), 20_000))
  const order = await chat.innerText()
  check('not before', order.indexOf('Echo: second words') < order.indexOf('Echo: third words'), order.replace(/\s+/g, ' ').slice(-200))

  // Stopped on the computer, in the Resource manager.
  await page.evaluate(() => window.oyakata.endProcess('s_build'))
  check('stopped on the computer, the chat says a message starts it', await until(async () => (await phone.locator('.composer-note').innerText()).includes('Your message starts it again'), 20_000), (await phone.locator('.phone-chat').innerText()).replace(/\s+/g, ' '))
  await box.fill('fourth words')
  await box.press('Enter')
  check('and a message does, in the same conversation', await until(async () => (await chat.innerText()).includes('Echo: fourth words'), 40_000) && (await chat.innerText()).includes('Said earlier'), (await chat.innerText()).replace(/\s+/g, ' ').slice(-200))
  await phone.goBack()

  // A session started on the phone: its first message is there while the agent starts.
  await phone.locator('.phone-new').click()
  const pick = phone.locator('.phone-new-form select').first()
  await pick.selectOption('codex')
  await phone.locator('.phone-new-form textarea').fill('keep this draft')
  await phone.locator('.phone-new-form .agent-next').waitFor()
  check('a missing CLI on the computer blocks starting on the phone', await phone.locator('.phone-start').isDisabled()
    && await phone.getByRole('link', { name: 'Setup guide' }).isVisible())
  await pick.selectOption('claude')
  await phone.locator('.phone-new-form textarea').fill('hello there')
  await phone.locator('.phone-start').click()
  check('a session started on the phone opens its chat', await until(async () => (await phone.locator('.phone-chat .chat').count()) === 1, 20_000), (await phone.locator('.phone').innerText()).replace(/\s+/g, ' '))
  const now = (await chat.innerText()).replace(/\s+/g, ' ')
  check('with the first message in it, before the agent has it', now.includes('hello there') && !now.includes('Echo') && !now.includes('No messages yet'), now.slice(0, 200))
  await shot('mobile-starts-session-2-starting.png')
  check('then its answer', await until(async () => (await chat.innerText()).includes('Echo: hello there'), 40_000))
  check('and nothing left waiting', await until(async () => (await phone.locator('.chat-sent-card').count()) === 0))
  await phone.goBack()

  // An agent that ends as it starts: what was written is back in the box, and the chat says it did not go.
  const note = async () => (await phone.locator('.composer-note').allInnerTexts()).join(' / ')
  const cannotStart = join(claudeHome, 'cannot-start')
  await row.click()
  await until(async () => (await chat.innerText()).includes('Echo: third words'))
  await box.fill('quit')
  await box.press('Enter')
  await until(async () => (await note()).includes('Your message starts it again'), 20_000)
  writeFileSync(cannotStart, '')
  await box.fill('words not lost')
  await box.press('Enter')
  check('a message whose agent does not start is back in the box', await until(async () => (await box.inputValue()) === 'words not lost', 30_000), await box.inputValue())
  check('which says it was not sent', await until(async () => (await note()).includes('could not be sent')), await note())
  check('and shows it nowhere else', await until(async () => (await phone.locator('.chat-sent-card', { hasText: 'words not lost' }).count()) === 0))
  await shot('mobile-starts-session-3-not-sent.png')
  rmSync(cannotStart)
  await box.press('Enter')
  check('sent again, it goes', await until(async () => (await chat.innerText()).includes('Echo: words not lost'), 40_000))
  check('once, and nothing says otherwise', (await chat.innerText()).split('Echo: words not lost').length === 2 && !(await note()).includes('could not be sent'))
  await phone.goBack()

  writeFileSync(cannotStart, '')
  await phone.locator('.phone-new').click()
  await phone.locator('.phone-new-form select').first().selectOption('claude')
  await phone.locator('.phone-new-form textarea').fill('a new one')
  await phone.locator('.phone-start').click()
  check('nor is the first message of a new session', await until(async () => (await box.inputValue()) === 'a new one' && (await note()).includes('could not be sent'), 40_000), (await phone.locator('.phone').innerText()).replace(/\s+/g, ' '))

  // Claude Code asks whether to trust the folder, under a rule, first: the first message waits until
  // the question is closed, and nothing goes into it meanwhile.
  rmSync(cannotStart)
  await phone.goBack()
  writeFileSync(join(claudeHome, 'ask-trust'), '2')
  const askedInput = join(claudeHome, 'asked-input.txt')
  await phone.locator('.phone-new').click()
  await phone.locator('.phone-new-form select').first().selectOption('claude')
  await phone.locator('.phone-new-form textarea').fill('after the question')
  await phone.locator('.phone-start').click()
  await until(async () => (await phone.locator('.phone-chat .chat').count()) === 1, 20_000)
  check('a first message from the phone does not reach the agent while it asks about the folder', !(await until(async () => (await chat.innerText()).includes('Echo: after the question'), 7_000)) && !existsSync(askedInput), existsSync(askedInput) ? JSON.stringify(readFileSync(askedInput, 'utf8')) : '')
  check('and reaches it once the question is closed, once', await until(async () => (await chat.innerText()).includes('Echo: after the question'), 40_000) && (await chat.innerText()).split('Echo: after the question').length === 2 && !existsSync(askedInput), (await chat.innerText()).replace(/\s+/g, ' ').slice(-200))
  rmSync(join(claudeHome, 'ask-trust'))
  writeFileSync(cannotStart, '')

  // In a new worktree: no window shows it, and its agent starts all the same.
  rmSync(cannotStart)
  await phone.goBack()
  await phone.locator('.phone-new').click()
  await phone.locator('.phone-new-form select').first().selectOption('claude')
  await phone.locator('.phone-new-form input[type=checkbox]').check()
  await phone.locator('.phone-new-form textarea').fill('in a new worktree')
  await phone.locator('.phone-start').click()
  check('a session started in a new worktree answers too', await until(async () => (await chat.innerText()).includes('Echo: in a new worktree'), 40_000), (await phone.locator('.phone').innerText()).replace(/\s+/g, ' '))
  await phone.goBack()

  // With options: folded at first, the computer's words and defaults, and only what may be chosen there.
  await phone.locator('.phone-new').click()
  const form = phone.locator('.phone-new-form')
  await form.locator('select').first().selectOption('claude')
  await form.locator('textarea').fill('with options')
  const options = form.locator('.phone-start-options')
  check('the options are folded at first', !(await options.locator('select').count()) && (await options.innerText()).trim() === 'Options' && !(await options.getAttribute('open')), await options.innerText())
  await options.locator('summary').click()
  const field = (name) => options.locator('label, .so-branch', { hasText: new RegExp(`^\\s*${name}`) }).locator('select')
  check('opened, they are read from the computer', await until(async () => (await field('Model').count()) === 1, 40_000), (await options.innerText()).replace(/\s+/g, ' '))
  const modes = await field('Permissions').locator('option').evaluateAll((all) => all.map((o) => o.value))
  check('no mode that never asks, which the settings forbid', modes.includes('plan') && !modes.includes('bypassPermissions'), modes.join(' '))
  check('no branch to choose without a new worktree', (await field('Create from').count()) === 0)
  await form.locator('input[type=checkbox]').check()
  await field('Model').selectOption('opus')
  await field('Effort').selectOption('high')
  await field('Create from').selectOption('next')
  await shot('mobile-starts-session-4-options.png')
  // One slipped into the list all the same is refused by the computer, which starts nothing.
  await field('Permissions').evaluate((select) => select.add(new Option('Bypass', 'bypassPermissions')))
  await field('Permissions').selectOption('bypassPermissions')
  await phone.locator('.phone-start').click()
  check('a mode the settings forbid is refused by the computer', await until(async () => (await form.locator('.warn').innerText()).includes('permission mode is not available')), (await form.innerText()).replace(/\s+/g, ' '))
  await field('Permissions').selectOption('plan')
  check('chosen anew, the refusal is gone', (await form.locator('.warn').count()) === 0)
  await options.locator('summary').click()
  const said = await options.locator('summary').innerText()
  check('folded again, what is chosen is still said', ['high', 'Plan mode', 'next'].every((word) => said.includes(word)), said)
  await shot('mobile-starts-session-5-options-folded.png')
  await phone.locator('.phone-start').click()
  check('it starts and answers', await until(async () => (await chat.innerText()).includes('Echo: with options'), 40_000), (await phone.locator('.phone').innerText()).replace(/\s+/g, ' '))
  const last = JSON.parse(readFileSync(join(claudeHome, 'started.jsonl'), 'utf8').trim().split('\n').at(-1))
  const given = (name) => last.args[last.args.indexOf(name) + 1]
  check('with the model, effort and mode chosen', given('--model') === 'opus' && given('--effort') === 'high' && given('--permission-mode') === 'plan', last.args.join(' '))
  const subject = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: last.cwd, encoding: 'utf8' }).trim()
  check('in a worktree of the branch chosen', last.cwd !== work && subject === 'on next', subject)

  // The account: said before it starts, its project's unless another is chosen there.
  await phone.goBack()
  await phone.locator('.phone-new').click()
  const account = form.getByRole('combobox', { name: 'Account', exact: true })
  await form.getByRole('combobox', { name: 'Agent', exact: true }).selectOption('codex')
  check('an agent with one account shows none', (await account.count()) === 0)
  await form.getByRole('combobox', { name: 'Agent', exact: true }).selectOption('claude')
  const accountSaid = () => account.locator('option:checked').innerText()
  check('a project where none was chosen has the default account', (await accountSaid()) === 'Default account', await accountSaid())
  await form.getByRole('combobox', { name: 'Folder', exact: true }).selectOption(api)
  check('another has the one last chosen there', (await accountSaid()) === 'Second', await accountSaid())
  // Each account has models of its own: what was chosen for one is not sent for another.
  await options.locator('summary').click()
  await until(async () => (await field('Model').count()) === 1, 40_000)
  await field('Model').selectOption('opus')
  await account.selectOption({ label: 'Default account' })
  check('another account starts from its own default model', await until(async () => (await field('Model').count()) === 1 && (await field('Model').inputValue()) === '', 40_000) && !(await options.locator('.so-said').count()))
  // Start on the default account, then switch before the computer replies.
  let pending
  await phone.route('**/api/new', (route) => { pending = route }, { times: 1 })
  await form.locator('textarea').fill('keep after switching accounts')
  await phone.locator('.phone-start').click()
  if (!await until(async () => !!pending)) throw new Error('No start request')
  await account.selectOption({ label: 'Second' })
  check('switching accounts releases Start immediately', await phone.locator('.phone-start').isEnabled())
  const response = phone.waitForResponse('**/api/new')
  await pending.fulfill({ json: { ok: true, sessionId: 's_late' } })
  await (await response).finished()
  await phone.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  check('the late reply leaves the message on the chosen account',
    await form.isVisible() && await accountSaid() === 'Second' && await form.locator('textarea').inputValue() === 'keep after switching accounts')
  await form.locator('textarea').fill('on the second account')
  await shot('mobile-starts-session-6-account.png')
  await phone.locator('.phone-start').click()
  check('it starts and answers', await until(async () => (await chat.innerText()).includes('Echo: on the second account'), 40_000), (await phone.locator('.phone').innerText()).replace(/\s+/g, ' '))
  const startedThere = existsSync(join(secondHome, 'started.jsonl')) ? readFileSync(join(secondHome, 'started.jsonl'), 'utf8') : ''
  check('with that account', startedThere.includes(JSON.stringify(api).slice(1, -1)), startedThere)

  // A scheduled run in a terminal, Claude Code asking whether to trust the folder under a rule first:
  // its prompt waits until the question is closed, and nothing goes into it meanwhile.
  rmSync(askedInput, { force: true })
  writeFileSync(join(claudeHome, 'ask-trust'), '1')
  const conversations = join(claudeHome, 'projects', 'e2e-project')
  const scheduledGot = async () => readdirSync(conversations).some((name) => readFileSync(join(conversations, name), 'utf8').includes('"content":"scheduled words"'))
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('sched-terminal'))
  check('a scheduled run in a terminal does not give its prompt while the agent asks about the folder', !(await until(scheduledGot, 7_000)) && !existsSync(askedInput), existsSync(askedInput) ? JSON.stringify(readFileSync(askedInput, 'utf8')) : '')
  check('and gives it once the question is closed', await until(scheduledGot, 40_000) && !existsSync(askedInput))
  rmSync(join(claudeHome, 'ask-trust'))
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
