// End-to-end check of the phone's page with an Oyakata of another version on the computer, as when a
// relay serves the page: what an older app cannot do is not offered (a photo, the changes, writing
// to a session that is not running), the rest works, and the settings say why; the page offers it
// once the app is updated, without being opened again. When the two are too far apart, the page says
// which of them to bring up to date.
//
//   pnpm build && node e2e/mobile-versions.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs. The phone reaches the app through a server of this check, which
// stands in for the other versions: it takes out of the answers what they did not say, and does not
// know the addresses they did not have (0.1.7 to 0.1.9, the first a relay's page has met).

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer, request } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const port = 20000 + Math.floor(Math.random() * 20000)

// A repository with a change, and a conversation in it.
const work = join(userData, 'web')
mkdirSync(work)
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: work, windowsHide: true })
git('init', '-q', '-b', 'main')
writeFileSync(join(work, 'README.md'), 'one\n')
git('add', 'README.md')
git('commit', '-q', '-m', 'first')
writeFileSync(join(work, 'README.md'), 'two\n')
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const conversation = 'e1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
writeFileSync(
  join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Hello' } },
    { type: 'assistant', uuid: 'c1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'list everything' } }] } },
    { type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: Array.from({ length: 2000 }, (_, i) => `row ${i}.`).join('\n') }] } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Said earlier' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)
const agent = join(userData, 'stand-in-claude.mjs')
const terminal = join(userData, 'terminal.mjs')
const fakeKey = 'a1b2'.repeat(16)
writeFileSync(terminal, `
import { appendFileSync, existsSync } from 'node:fs'
if (process.argv.includes('models') || process.argv.includes('--version')) process.exit(0)
const name = process.argv[2]
process.stdout.write('\\x1b[2J\\x1b[H' + name + ' ready\\r\\nFiles checked: 12\\r\\nChecks passed: 12\\r\\n')
process.stdin.setRawMode(true)
process.stdin.on('data', (data) => {
  appendFileSync(new URL('./' + name + '.input', import.meta.url), data)
  if (data.includes(13)) process.stdout.write('Message received\\r\\n')
})
const timer = setInterval(() => {
  if (!existsSync(new URL('./' + name + '.update', import.meta.url))) return
  clearInterval(timer)
  process.stdout.write('Progress: 10%\\rProgress: 100%\\r\\n/cli/${fakeKey}\\r\\n')
  const later = setInterval(() => {
    if (!existsSync(new URL('./' + name + '.resume', import.meta.url))) return
    clearInterval(later)
    process.stdout.write('Build complete\\r\\n')
  }, 100)
}, 100)
`)
const terminals = [
  { id: 's_docs', vendor: 'shell', title: 'Docs' },
  { id: 's_build', vendor: 'antigravity', title: 'Build' },
]
writeFileSync(agent, `console.log(process.argv[2] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_web', vendor: 'claude', cwd: work, title: 'Web', createdAt: 1, lastActiveAt: Date.now() - 3_600_000, vendorSessionId: conversation },
      ...terminals.map((s) => ({ ...s, cwd: work, createdAt: 2 })),
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: {
      mobile: true,
      shell: `"${process.execPath}" "${terminal}" Docs`,
      commands: { claude: `node '${agent}'`, antigravity: `node "${terminal}" Build` },
      quickCommands: {
        quick_web: { folder: work, name: 'Check layout', command: 'Review the latest layout', previewUrl: 'http://localhost:3000' },
        quick_all: { global: true, name: 'Summarize', command: 'Summarize this change' },
        quick_elsewhere: { folder: join(userData, 'api'), name: 'Other project', command: 'Look at the API' },
      },
    },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
  return false
}

const SINCE_017 = ['/api/photo', '/api/changes', '/api/composer', '/api/chat-older', '/api/chat-detail', '/api/device', '/api/unpair']
const unsaid = (snapshot) => {
  const { can: _can, way: _way, computer: _computer, ...rest } = snapshot
  return rest
}
// Finished turns nobody has looked at, as long as they are not marked as read (here: the app has no such sessions).
let finished = ['First', 'Second', 'Third, with a title longer than its row']
let reads = []
let readWorks = true
let lastSaid = null
const waiting = (snapshot) => ({ ...snapshot, sessions: [...snapshot.sessions, ...finished.map((title, i) => ({ ...snapshot.sessions[0], id: `s_${title}`, title, status: 'waiting', unread: true, since: title.length * 1000 + i }))] })
const APPS = {
  'this one': { unknown: [], says: (s) => s },
  '0.1.7': { unknown: SINCE_017, says: unsaid },
  '0.1.8': { unknown: SINCE_017.slice(2), says: unsaid },
  '0.1.9': { unknown: ['/api/device', '/api/unpair'], says: unsaid },
  '0.1.12': { unknown: ['/api/terminal'], says: (s) => ({ ...s, can: s.can.filter((c) => c !== 'quick-commands' && !c.startsWith('terminal-')) }) },
  'without terminals': { unknown: ['/api/terminal'], says: (s) => ({ ...s, can: s.can.filter((c) => !c.startsWith('terminal-')) }) },
  'read-only terminals': { unknown: [], says: (s) => ({ ...s, can: s.can.filter((c) => c !== 'terminal-message') }) },
  '0.1.10, turns waiting': { unknown: ['/api/read'], says: (s) => waiting({ ...s, can: s.can.filter((c) => c !== 'mark-read') }) },
  'this one, turns waiting': { unknown: [], says: (s) => waiting(s) },
  'a much later one': { unknown: [], says: (s) => ({ ...s, way: { now: 9, oldestPage: 9 } }) },
}
let current = APPS['0.1.7']
let asked = []
const open = new Set()
/** The computer cannot be reached: what follows it ends, and nothing new does. */
let cut = false
let rejectLine = false
let terminalPosts = 0
const proxy = createServer((req, res) => {
  const url = new URL(req.url, 'http://phone')
  asked.push(url.pathname)
  if (url.pathname === '/api/terminal' && req.method === 'POST') {
    terminalPosts++
    if (rejectLine) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":false}')
  }
  if (url.pathname === '/api/composer') asked.push(url.searchParams.get('kind'))
  if (cut && url.pathname === '/api/events') return res.destroy()
  if (current.unknown.includes(url.pathname)) return res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Not found"}')
  if (url.pathname === '/api/read') {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => {
      const { session } = JSON.parse(body)
      reads.push(session)
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: readWorks }))
      if (!readWorks) return
      finished = finished.filter((title) => `s_${title}` !== session)
      for (const stream of open) stream.write(`${JSON.stringify({ ...lastSaid, snapshot: current.says(lastSaid.snapshot) })}\n`)
    })
    return
  }
  const up = request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (from) => {
    res.writeHead(from.statusCode, from.headers)
    if (url.pathname !== '/api/events') return from.pipe(res)
    open.add(res)
    res.on('close', () => open.delete(res))
    let rest = ''
    from.setEncoding('utf8')
    from.on('data', (data) => {
      rest += data
      for (let at; (at = rest.indexOf('\n')) >= 0; rest = rest.slice(at + 1)) {
        const line = JSON.parse(rest.slice(0, at))
        if (line.kind === 'snapshot') lastSaid = line
        res.write(`${JSON.stringify(line.kind === 'snapshot' ? { ...line, snapshot: current.says(line.snapshot) } : line)}\n`)
      }
    })
    from.on('end', () => res.end())
  })
  up.on('error', () => res.destroy())
  res.on('close', () => up.destroy())
  req.pipe(up)
})
/** The app on the computer is of this version from now on: it was closed and opened again. */
const become = (version) => {
  current = APPS[version]
  asked = []
  for (const res of open) res.destroy()
}
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${proxy.address().port}`

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome },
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
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  const chat = phone.locator('.phone-chat')
  const box = chat.locator('textarea')
  const photo = chat.locator('.photo-button')
  const changes = phone.locator('.phone-changes')
  const note = async () => (await phone.locator('.composer-note').allInnerTexts()).join(' / ')

  // What the box's lists have to offer, and the long result of a call, which is sent once its row is opened.
  const files = () => phone.evaluate(() => window.oyakata.composerFiles('', 's_web').then((list) => list.length))
  const row = chat.locator('details.chat-tool', { hasText: 'list everything' }).first()
  const openRow = async () => {
    // With what it is folded into.
    await row.evaluate((el) => {
      for (let at = el; at; at = at.parentElement?.closest('details')) if (!at.open) at.querySelector('summary').click()
    })
    return row.innerText()
  }

  // 0.1.7.
  await phone.locator('.phone-session .ps-title', { hasText: 'Web' }).click()
  check('with an older app, the conversation is there', await until(async () => (await chat.innerText()).includes('Said earlier')))
  await phone.waitForTimeout(1000)
  check('no photo is offered', (await photo.count()) === 0)
  check('nor the changes', (await changes.count()) === 0)
  check('nor to write to a session that is not running', !(await box.isEnabled()) && (await box.getAttribute('placeholder')).includes('is not running') && !(await note()).includes('Your message'), await box.getAttribute('placeholder'))
  check('beyond finding that out, the app is not asked for what it does not know', !asked.some((p) => ['/api/photo', '/api/chat-detail'].includes(p)), [...new Set(asked)].join(' '))
  await shot('mobile-versions-1-older.png')
  await phone.goBack()
  await phone.locator('.phone-gear').click()
  check('the settings say that the app is older', await until(async () => (await phone.locator('.phone-computer').innerText()).includes('older than this page')))
  await shot('mobile-versions-2-settings.png')
  await phone.goBack()

  // Updated to 0.1.8, which knows of photos and changes but does not say so.
  become('0.1.8')
  await phone.locator('.phone-session .ps-title', { hasText: 'Web' }).click()
  check('updated, it offers what there is then: the changes', await until(async () => (await changes.count()) === 1))
  check('and photos', (await photo.count()) === 1)
  check('but not yet to write to a session that is not running', !(await box.isEnabled()))

  check('a long result says what it takes to see it', await until(async () => (await openRow()).includes('Update Oyakata on the computer')), (await openRow()).slice(0, 120))
  check('nor a list to pick from, which it does not have', (await files()) === 0)

  // Updated to 0.1.9, which has the lists and a conversation's parts, and does not say so either.
  become('0.1.9')
  check('updated again, a message can name a file from the list', await until(async () => (await files()) > 0))
  check('and a long result opens in full', await until(async () => (await openRow()).includes('row 99.')), (await openRow()).slice(0, 120))
  check('still not to write to a session that is not running', !(await box.isEnabled()))
  check('what it had is still there', (await photo.count()) === 1 && (await changes.count()) === 1)

  become('0.1.12')
  check('updated again, it offers the rest, with the chat open', await until(() => box.isEnabled()) && (await note()).includes('Your message starts it again'), await note())
  check('and what it had', (await photo.count()) === 1 && (await changes.count()) === 1)
  await box.fill('/')
  const choices = chat.locator('.picker [role=option]')
  check('an older app still offers slash commands', await until(async () => await choices.count() > 0))
  await shot('mobile-quick-before.png')
  check('it is never asked for saved lines', !asked.includes('quick-commands') && !(await chat.innerText()).includes('Check layout'))

  // Updated while the picker is open.
  const savedLines = phone.waitForResponse((res) => res.url().includes('kind=quick-commands')).then((res) => res.json()).catch(() => null)
  become('this one')
  const layout = choices.filter({ hasText: 'Check layout' })
  check('the project and global quick commands appear', await until(() => layout.isVisible()) && await choices.filter({ hasText: 'Summarize this change' }).isVisible())
  check('another project stays out', !(await chat.innerText()).includes('Other project'))
  const list = (await savedLines)?.items
  check('only the names and lines reached the phone', list?.length === 2 && list.every((item) => Object.keys(item).sort().join() === 'command,name'))
  await shot('mobile-quick-after.png')
  await box.fill('/latest')
  check('a word in the saved line finds it', await until(async () => await choices.count() === 1 && await layout.isVisible()))
  await layout.click({ timeout: 5000 })
  check('a tap inserts the line without sending it', (await box.inputValue()).trim() === 'Review the latest layout' && !asked.includes('/api/act'))
  await shot('mobile-quick-draft.png')
  await box.fill('')
  await phone.goBack()
  await phone.locator('.phone-gear').click()
  await phone.locator('.phone-computer').waitFor()
  check('the settings say nothing of it any more', !(await phone.locator('.phone-computer').innerText()).includes('older'))
  await phone.goBack()

  // Finished turns: an app that cannot mark them as read is not asked to.
  const turnRows = phone.locator('.phone-turns .turn-list > li')
  const readButtons = phone.locator('.phone-turns').getByRole('button', { name: 'Mark as read' })
  become('0.1.10, turns waiting')
  check('with an app that cannot mark a turn as read, that is not offered', await until(async () => (await turnRows.count()) === 3) && (await readButtons.count()) === 0)
  become('this one, turns waiting')
  check('updated, it is, on each finished turn', await until(async () => (await readButtons.count()) === 3))
  await shot('mobile-versions-4-mark-read.png')
  readWorks = false
  await phone.waitForTimeout(600)
  await readButtons.first().click()
  check('one that could not be marked says so, and can be tried again', await until(async () => (await phone.locator('.phone-turns .warn').innerText()).includes('could not be marked')) && await readButtons.first().isEnabled() && (await turnRows.count()) === 3)
  await shot('mobile-versions-5-mark-read-failed.png')
  readWorks = true
  reads = []
  // Tapped twice in the same place: the second tap lands on the row that came up into it.
  const taps = await phone.evaluate(async () => {
    const button = () => [...document.querySelectorAll('.phone-turns .turn-list > li:first-child button')].find((b) => b.textContent === 'Mark as read')
    const title = () => document.querySelector('.phone-turns .turn-title')?.textContent
    const first = title()
    button().click()
    await new Promise((r) => setTimeout(r, 0))
    button().click()
    for (const end = Date.now() + 5000; title() === first && Date.now() < end; ) await new Promise((r) => setTimeout(r, 5))
    button().click()
    return [first, title()]
  })
  await phone.waitForTimeout(700)
  check('tapped twice in a row, only the one tapped is marked as read', reads.length === 1 && reads[0] === `s_${taps[0]}` && taps[1] !== taps[0] && (await turnRows.count()) === 2, `${taps} / ${reads}`)
  await readButtons.first().click()
  check('a moment later the next one can be', await until(async () => (await turnRows.count()) === 1) && reads.length === 2, reads.join())

  // Out of reach: what is there stays, faint, and nothing that would be sent can be pressed.
  const answer = phone.locator('.phone-answer textarea')
  const newSession = phone.getByRole('button', { name: 'New session' })
  check('within reach, a turn can be answered', (await answer.isEnabled()) && (await readButtons.first().isEnabled()) && (await newSession.isEnabled()))
  cut = true
  for (const res of open) res.destroy()
  check('out of reach, it says when it last saw the computer', await until(async () => (await phone.locator('.phone-lost').innerText()).includes('Last seen at')))
  check('and nothing can be sent', (await answer.isDisabled()) && (await readButtons.first().isDisabled()) && (await newSession.isDisabled()) && (await turnRows.count()) === 1)
  await shot('mobile-versions-6-out-of-reach.png')
  cut = false
  check('back within reach, it can again', await until(async () => (await phone.locator('.phone-lost').count()) === 0 && (await answer.isEnabled()) && (await newSession.isEnabled()), 40_000))

  // Which computer: named under the title, when the app says.
  const named = phone.locator('.phone-computer-name')
  check('the list names the computer it is connected to (a check’s is made up, not this computer’s)', (await named.innerText()) === 'Test PC', await named.innerText())
  become('0.1.7')
  check('an app that does not say its name has no such line', await until(async () => (await phone.locator('.phone-session').count()) === 3 && (await named.count()) === 0))
  become('this one')
  check('and it comes back with one that does', await until(async () => (await named.count()) === 1))

  // Too far apart.
  become('a much later one')
  check('with an app that no longer talks with this page, it says to reload', await until(async () => (await phone.locator('.phone [role="alert"]').innerText()).includes('too old for Oyakata on the computer')) && (await phone.getByRole('button', { name: 'Reload' }).count()) === 1)
  check('and lists nothing it may not understand', (await phone.locator('.phone-session').count()) === 0)
  await shot('mobile-versions-3-too-old.png')
  become('without terminals')
  await phone.getByRole('button', { name: 'Reload' }).click()
  check('reloaded as a page that does, it works', await until(async () => (await phone.locator('.phone-session').count()) === 3))
  const count = (title, text) => [title + ' ready', 'Files checked: 12', 'Checks passed: 12'].filter((line) => text.includes(line)).length
  const desktop = () => page.locator('.pane .xterm-rows').allTextContents().then((lines) => lines.join(' '))
  for (const { title, vendor } of terminals) {
    await page.locator('.sidebar .session', { hasText: title }).first().click()
    check(vendor + ' shows the three sample lines on the computer', await until(async () => count(title, await desktop()) === 3))
    await phone.locator('.phone-session', { hasText: title }).click()
    await chat.locator('.phone-note').waitFor({ timeout: 5000 })
    check(vendor + ' with an older computer shows the note without asking for a terminal', count(title, await chat.innerText()) === 0 && !asked.includes('/api/terminal'))
    await shot('mobile-terminal-' + vendor + '-before.png')
    if (vendor === 'shell') await phone.goBack()
  }
  become('read-only terminals')
  for (const { title, vendor } of [...terminals].reverse()) {
    if (vendor === 'shell') await phone.locator('.phone-session', { hasText: title }).click()
    const output = chat.locator('.phone-terminal pre')
    const shown = async () => (await output.allTextContents()).join('')
    check(vendor + ' shows all three lines on the paired phone', await until(async () => count(title, await shown()) === 3), count(title, await shown()) + '/3')
    check(vendor + ' is read only and needs no refresh button', await chat.locator('textarea, input, [contenteditable=true], .phone-terminal button').count() === 0 && !asked.includes('/api/act') && terminalPosts === 0)
    await shot('mobile-terminal-' + vendor + '-after.png')
    if (vendor === 'antigravity') {
      writeFileSync(join(userData, title + '.update'), '')
      check('the computer printed another line', await until(async () => (await desktop()).includes('Progress: 100%')))
      check('the new line appears as redrawn without a tap', await until(async () => (await shown()).includes('Progress: 100%')) && !(await shown()).includes('Progress: 10%'))
      const masked = async () => (await shown()).includes('/cli/(hidden)') && !(await shown()).includes(fakeKey)
      check('the automatic update hides the session key', await masked())
      // Background throttling is off in the test window. Simulate the page going out of sight.
      const visible = (show) => phone.evaluate((show) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: show ? 'visible' : 'hidden' })
        Object.defineProperty(document, 'hidden', { configurable: true, value: !show })
        document.dispatchEvent(new Event('visibilitychange'))
      }, show)
      const reads = () => asked.filter((path) => path === '/api/terminal').length
      await visible(false)
      const before = reads()
      writeFileSync(join(userData, title + '.resume'), '')
      check('the computer keeps printing in the background', await until(async () => (await desktop()).includes('Build complete')))
      await phone.waitForTimeout(3500)
      check('a hidden page stops reading', reads() === before && !(await shown()).includes('Build complete'))
      await visible(true)
      check('on return the phone catches up with the key still hidden', await until(async () => (await shown()).includes('Build complete')) && await masked())
      await shot('mobile-terminal-follow.png')
    }
    await phone.goBack()
  }
  become('this one')
  // Leave the agent out of view so its reply remains unread even if it finishes immediately.
  await page.locator('.sidebar .session', { hasText: 'Docs' }).first().click()
  for (const { title, vendor } of terminals) {
    await phone.locator('.phone-session', { hasText: title }).click()
    const send = chat.locator('.phone-terminal').getByRole('button', { name: 'Send', exact: true })
    const file = join(userData, title + '.input')
    const typed = () => existsSync(file) ? readFileSync(file, 'utf8') : ''
    const line = vendor === 'shell' ? 'echo Ready' : 'Review the build'
    await box.waitFor()
    check(vendor + ' starts with an empty draft', await box.inputValue() === '' && await send.isDisabled())
    const before = terminalPosts
    await box.fill(line)
    await box.press('Enter')
    check(vendor + ' typing and Enter send nothing', await send.isDisabled() && typed() === '' && terminalPosts === before)
    await box.fill(line)
    await shot('mobile-terminal-message-' + vendor + '.png')
    if (vendor === 'shell') {
      rejectLine = true
      await send.click()
      await chat.locator('.composer [role=alert]').waitFor()
      check('a rejected send keeps the line for review', await box.inputValue() === line && typed() === '' && terminalPosts === before + 1)
      rejectLine = false
    }
    const attempts = terminalPosts
    await send.click()
    check(vendor + ' shows the reply and clears the draft', await until(async () => (await chat.innerText()).includes('Message received') && await box.inputValue() === ''))
    if (vendor !== 'shell') {
      check('a phone terminal line claims its turn', await until(async () => {
        const s = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.title === title)
        return s?.personPending || s?.personReply
      }))
    }
    check(vendor + ' gets the line and one Enter exactly once', typed() === line + '\r' && terminalPosts === attempts + 1 && !asked.includes('/api/act'))
    await phone.goBack()
  }
  check('an unpaired reader gets no terminal', (await fetch(base + '/api/terminal?session=s_docs')).status === 401)
  check('an unpaired writer cannot send', (await fetch(base + '/api/terminal?session=s_docs', { method: 'POST', body: JSON.stringify({ text: 'hello' }) })).status === 401)
  const submit = (id, text) => phone.evaluate(async ({ id, text }) => {
    const res = await fetch('/api/terminal?session=' + id, { method: 'POST', headers: { authorization: 'Bearer ' + localStorage.getItem('oyakata-phone-token'), 'content-type': 'application/json' }, body: JSON.stringify({ text }) })
    return res.ok ? (await res.json()).ok : res.status
  }, { id, text })
  check('a chat and an unknown session reject terminal input', await submit('s_web', 'hello') === false && await submit('s_unknown', 'hello') === false)
  check('the computer rejects pasted keys and extra lines', await submit('s_docs', '\x1b[A') === 400 && await submit('s_docs', 'one\ntwo') === 400)
  const screen = (id) => phone.evaluate(async (id) => {
    const res = await fetch('/api/terminal?session=' + id, { headers: { authorization: 'Bearer ' + localStorage.getItem('oyakata-phone-token') } })
    return (await res.json()).text
  }, id)
  check('a chat and an unknown session have no terminal to read', await screen('s_web') === null && await screen('s_unknown') === null)
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await app.close().catch(() => {})
  proxy.closeAllConnections()
  proxy.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
