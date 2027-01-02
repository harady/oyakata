// End-to-end check of Oyakata on a phone: the page is closed until Settings → Phone opens it; it
// is served on this computer only; a phone pairs once with the code in a QR code and lists the
// sessions as they are in the app, following each change; requests without its token, or through
// Tailscale from anyone but the computer's owner, are refused; a phone that asked to be told is
// sent a sealed note when an agent needs the person; a phone removed is let in no more.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The real Tailscale is never asked nor changed: a test run is
// given one that says it runs (OYAKATA_TEST_TAILSCALE). The phone is a window of the phone's size
// with no bridge to the app, which opens the page over HTTP, as a phone's browser does.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createServer, get } from 'node:http'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'web')
mkdirSync(work)
// Docs is in a project of its own, so the phone's list has a heading for each.
const docsSite = join(userData, 'docs-site')
mkdirSync(docsSite)
// A Git repository (with a first commit), so a new session can start in a new worktree of it.
for (const args of [['init', '-q', '-b', 'main'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'first']]) execFileSync('git', args, { cwd: docsSite })
const port = 20000 + Math.floor(Math.random() * 20000)
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const conversation = 'b1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'

// A stand-in for Claude Code: it writes its record of the conversation as Claude Code does, says
// each message back, and asks for permission (with the app's hook) when told to write a file.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
// Told to by the check (a file of this name), it fails to start, as an agent may.
if (existsSync(join(process.env.CLAUDE_CONFIG_DIR, 'fail-to-start'))) process.exit(1)
const id = arg('--resume') ?? arg('--session-id') ?? 'none'
const hooks = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')).hooks ?? {} : {}
const post = (name, body = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...body }) }) : Promise.resolve(null)
}
const file = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project', id + '.jsonl')
let n = Date.now()
const line = (o) => appendFileSync(file, JSON.stringify({ uuid: 'x' + ++n, timestamp: new Date().toISOString(), ...o }) + '\\n')
const say = (text) => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
if (!existsSync(file)) {
  writeFileSync(file, '')
  say('Hello from the agent')
}
// Where the app's command answers, for the check to ask as this session (oyakata item).
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'where-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdout.write('\\x1b[?2004h' + 'stand-in agent ready\\r\\n')
void post('SessionStart')
process.stdin.setRawMode?.(true)
// An image pasted as its path shows in the input box, as Claude Code draws it; the app waits for that.
let boxed = 0
const showImage = () => {
  const rule = '─'.repeat(process.stdout.columns || 80)
  process.stdout.write(rule + '\\r\\n❯ [Image #' + ++boxed + ']\\r\\n' + rule + '\\r\\n')
}
let buf = ''
let boxShown = false
process.stdin.on('data', (d) => {
  // The box is gone once its message is sent.
  if (boxShown && d.toString().includes('\\r')) {
    process.stdout.write('\\x1b[3A\\r\\x1b[J')
    boxShown = false
  }
  if (/^\\x1b\\[200~[^\\r]*\\.(png|jpg)\\x1b\\[201~$/i.test(d.toString())) {
    showImage()
    boxShown = true
  }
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
      const write = /^write (\\S+)$/.exec(text)
      if (text === 'ask me') {
        await post('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] }] } })
        say('Asked which colour')
      } else if (text === 'ask me twice') {
        const options = [{ label: 'Red' }, { label: 'Blue' }]
        await post('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'First colour?', header: 'First', options }, { question: 'Second colour?', header: 'Second', options }] } })
        say('Asked two colours')
      } else if (text === 'change a list') {
        const res = await post('PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: 'list.md', old_string: '- milk\\n- eggs', new_string: '- oat milk, the long kind that does not fit on one line of a phone' } })
        const reply = res ? await res.text() : ''
        say('Decision for list.md: ' + ((reply ? JSON.parse(reply).hookSpecificOutput?.decision : undefined)?.behavior ?? 'none'))
      } else if (text === 'watch the build') {
        const res = await post('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm run build -- --watch', description: 'Watch the build', timeout: 5400000, run_in_background: true } })
        const reply = res ? await res.text() : ''
        say('Decision for the build: ' + ((reply ? JSON.parse(reply).hookSpecificOutput?.decision : undefined)?.behavior ?? 'none'))
      } else if (write) {
        const child = { agent_id: 'notes-helper', agent_type: 'Notes helper' }
        const res = await post('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: write[1], content: 'hello' }, ...(write[1] === 'notes.txt' && { permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] }), ...child })
        const reply = res ? await res.text() : ''
        const d = reply ? JSON.parse(reply).hookSpecificOutput?.decision : undefined
        say('Decision for ' + write[1] + ': ' + (d ? d.behavior : 'none') + (d?.message ? ' — ' + d.message : ''))
      } else {
        // A real agent answers after the person's line, not in the same instant.
        await new Promise((done) => setTimeout(done, 300))
        say('Echo: ' + text)
      }
      // When the turn ended, for the check to put beside what the app shows if they disagree.
      appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'stops.log'), Date.now() + ' Stop\\n')
      await post('Stop')
    })()
  }
})
`,
)
const base = `http://127.0.0.1:${port}`

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_build', vendor: 'claude', cwd: work, title: 'Build', createdAt: 1, lastActiveAt: RECENT + 30, unread: true, vendorSessionId: conversation },
      { id: 's_docs', vendor: 'shell', cwd: docsSite, title: 'Docs', createdAt: 2, lastActiveAt: RECENT + 20 },
      { id: 's_old', vendor: 'shell', cwd: work, title: 'Old', createdAt: 3, archived: true },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: 'oyakata-test-missing-codex', claude: `node '${agent}'` } },
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}
// A stand-in for a phone browser's push service: it keeps what it is sent, and answers as told.
const pushed = []
let pushAnswer = 201
const pushService = createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    pushed.push({ url: req.url, headers: req.headers, body: new Uint8Array(Buffer.concat(chunks)) })
    res.writeHead(pushAnswer).end()
  })
})
await new Promise((done) => pushService.listen(0, '127.0.0.1', done))
const b64u = (bytes) => Buffer.from(bytes).toString('base64url')
// The browser's own keys, as a subscription has them.
const browserKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
const browserPublic = new Uint8Array(await crypto.subtle.exportKey('raw', browserKeys.publicKey))
const authSecret = crypto.getRandomValues(new Uint8Array(16))
const subscription = {
  endpoint: `http://127.0.0.1:${pushService.address().port}/push/phone-1`,
  expirationTime: null,
  keys: { p256dh: b64u(browserPublic), auth: b64u(authSecret) },
}
/** What the browser does with a note: opens it with its own key (RFC 8291). */
async function browserOpens(body) {
  const text = new TextEncoder()
  const salt = body.slice(0, 16)
  const idlen = body[20]
  const sender = await crypto.subtle.importKey('raw', body.slice(21, 21 + idlen), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: sender }, browserKeys.privateKey, 256))
  const hkdf = async (s, ikm, info, n) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8))
  const ikm = await hkdf(authSecret, ecdh, new Uint8Array([...text.encode('WebPush: info\0'), ...browserPublic, ...body.slice(21, 21 + idlen)]), 32)
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12)
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt'])
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + idlen)))
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)))
}

/** A request as a phone (or anyone) sends it: its status, or 0 when nothing answers. */
const ask = async (path, init = {}) => {
  try {
    const res = await fetch(base + path, init)
    return { status: res.status, body: await res.text() }
  } catch {
    return { status: 0, body: '' }
  }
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
    // A push service on this computer, over HTTP (see pushService below).
    OYAKATA_TEST_PUSH: '1',
    OYAKATA_FOLD_AFTER_MS: '1500',
    CLAUDE_CONFIG_DIR: claudeHome,
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
  },
})
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  check('closed until it is opened: nothing answers on its port', (await ask('/')).status === 0)

  // Settings → Phone: open it, serve it over Tailscale, show a pairing code.
  await page.getByRole('button', { name: 'Settings' }).click()
  let modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
  check('opened, the phone’s page is served on this computer', await until(async () => (await ask('/')).status === 200))
  check('and kept on for the next start', saved().settings?.mobile === true || (await until(async () => saved().settings?.mobile === true)))
  check('nothing but its page is served from its folder', (await ask('/index.html')).status === 404 && (await ask('/assets/../../main/index.js')).status === 404)
  {
    const manifest = await ask('/mobile.webmanifest')
    check('it says how to open as an app from the home screen', manifest.status === 200 && JSON.parse(manifest.body || '{}').display === 'standalone', manifest.body.slice(0, 80))
  }
  check('the sessions are refused without a phone’s token', (await ask('/api/sessions')).status === 401)
  // fetch sets Host itself, so these are sent with node:http.
  const asHost = (host) => new Promise((done) => get(`${base}/`, { headers: { host } }, (res) => done(res.resume().statusCode)).on('error', () => done(0)))
  check('asked for under another site’s name, even the page is refused', (await asHost(`attacker.example:${port}`)) === 403)
  check('asked for by the name Tailscale serves, it is answered', (await asHost('desk.example.ts.net')) === 200)
  await modal.getByRole('button', { name: 'Serve over Tailscale' }).click()
  check('served over Tailscale, it says where', await until(async () => (await modal.locator('.mobile-url').innerText()) === 'https://desk.example.ts.net/'))
  await modal.getByRole('button', { name: 'Show a pairing code' }).click()
  const qr = modal.locator('.mobile-qr')
  await qr.waitFor()
  const qrText = await qr.getAttribute('data-text')
  const code = /#pair=([A-Za-z0-9_-]+)$/.exec(qrText ?? '')?.[1]
  check('a pairing code is shown as a QR code for the address Tailscale serves', !!code && qrText.startsWith('https://desk.example.ts.net/#pair='), qrText ?? '')
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-1-settings.png'), Buffer.from(png, 'base64'))
  }
  await modal.getByRole('button', { name: 'Copy link' }).click()
  check('the same code is copied as a link, for another computer', await until(async () => (await app.evaluate(() => globalThis.oyakataTestClipboard)) === qrText))
  check('and it says so', await until(async () => (await modal.getByRole('button', { name: 'Copied', exact: true }).count()) === 1))
  check('a wrong code pairs nothing', (await ask('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'not-the-code-at-all', name: 'Someone' }) })).status === 403)

  // The phone: a window of its size, with no bridge to the app, opens the address with the code.
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.waitForLoadState('domcontentloaded')
  check('the phone pairs, and lists the sessions not put away', await until(async () => (await phone.locator('.phone-session').count()) === 2), String(await phone.locator('.phone-session').count()))
  const rows = async () => (await phone.locator('.phone-session .ps-title').allInnerTexts()).join(',')
  check('last active first', (await rows()) === 'Build,Docs', await rows())
  check('listed by project, a heading for each', (await phone.locator('.phone-project h3').allInnerTexts()).join(',') === 'web,docs-site', (await phone.locator('.phone-project h3').allInnerTexts()).join(','))
  check('with what is unread', (await phone.locator('.phone-session.unread .ps-title').allInnerTexts()).join(',') === 'Build')
  check('the code is taken out of the address', !(await phone.evaluate(() => location.hash)).includes('pair'))
  check('the code works once', (await ask('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Again' }) })).status === 403)
  check('the computer lists the phone paired', await until(async () => (await modal.locator('.mobile-devices li').count()) === 1))
  // The window that stands in for the phone says it is a computer's browser.
  const system = { win32: 'Windows', darwin: 'Mac', linux: 'Linux' }[process.platform]
  check('and calls one on a computer by its system, not a phone', (await modal.locator('.mobile-devices .md-name').innerText()).startsWith(system), await modal.locator('.mobile-devices .md-name').innerText())
  {
    // A second phone leaves by itself; the first goes on.
    const second = await modal.evaluate(() => window.oyakata.mobilePair())
    const paired = JSON.parse((await ask('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: second.code, name: 'Second' }) })).body)
    const its = { headers: { authorization: `Bearer ${paired.token}` } }
    check('unpairing needs the phone’s token', (await ask('/api/unpair', { method: 'POST' })).status === 401)
    check('a phone can unpair itself', (await ask('/api/unpair', { method: 'POST', ...its })).status === 200)
    check('and its token is refused from then on', (await ask('/api/sessions', its)).status === 401)
    check('the computer lists the other phone only', await until(async () => (await modal.locator('.mobile-devices li').count()) === 1))
  }
  {
    // A phone removed on the computer, which cannot save that at first: said, until it is saved.
    const third = await modal.evaluate(() => window.oyakata.mobilePair())
    const paired = JSON.parse((await ask('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: third.code, name: 'Third' }) })).body)
    const inTheWay = join(userData, 'mobile-devices.json.tmp')
    mkdirSync(inTheWay)
    await modal.locator('.mobile-devices li', { hasText: 'Third' }).getByRole('button', { name: 'Remove' }).click()
    const unsaved = modal.getByRole('alert').filter({ hasText: 'could not be saved yet' })
    check('a phone’s removal that is not saved is said', await until(async () => (await unsaved.count()) === 1))
    check('the phone is out already', (await ask('/api/sessions', { headers: { authorization: `Bearer ${paired.token}` } })).status === 401)
    writeFileSync(join(shotsDir, 'mobile-removal-unsaved.png'), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] >= 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    }), 'base64'))
    rmdirSync(inTheWay)
    check('and no longer once it is saved', await until(async () => (await unsaved.count()) === 0, 20_000))
    check('the file has the other phone only', JSON.parse(readFileSync(join(userData, 'mobile-devices.json'), 'utf8')).length === 1)
  }
  {
    // A phone is named on either side, and the computer says which is connected.
    const row = modal.locator('.mobile-devices li')
    const listed = async () => (await row.locator('.md-name').innerText().catch(() => '')).trim()
    check('the computer says the phone is connected', await until(async () => (await row.locator('.md-when').innerText()).includes('Connected'), 20_000))
    await row.locator('button.md-name').click()
    await row.locator('input.md-rename').fill('Given up')
    await row.locator('input.md-rename').press('Escape')
    // Escape closes the settings (as in every field there), and nothing typed is kept.
    await modal.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Settings' }).click()
    await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
    check('Escape leaves the name as it was', await until(async () => !['', 'Given up'].includes(await listed())), await listed())
    await row.locator('button.md-name').click()
    await row.locator('input.md-rename').fill('Work phone')
    await row.locator('.md-when').click()
    check('a name typed on the computer is kept on leaving the box', await until(async () => (await listed()) === 'Work phone'))
    await phone.locator('.phone-gear').click()
    const own = phone.locator('.phone-rename input')
    check('the page’s settings show that name', await until(async () => (await own.inputValue().catch(() => '')) === 'Work phone'))
    await own.fill('Pocket')
    await phone.locator('.phone-rename button').click()
    check('a name typed on the phone shows on the computer', await until(async () => (await listed()) === 'Pocket', 20_000), await listed())
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-phone-settings.png'), Buffer.from(png, 'base64'))
    await phone.goBack().catch(() => {})
    await until(async () => (await phone.locator('.phone-sessions').count()) > 0)
  }
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-2-phone-list.png'), Buffer.from(png, 'base64'))
  }

  // It follows the app: a session renamed there is renamed on the phone.
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .session', { hasText: 'Docs' }).click({ button: 'right' })
  await page.locator('.session-menu .menu-item', { hasText: 'Rename…' }).click()
  const rename = page.locator('.sidebar input')
  await rename.fill('Docs renamed')
  await rename.press('Enter')
  check('a change in the app shows on the phone', await until(async () => (await rows()).includes('Docs renamed')), await rows())

  // A session's chat on the phone: read it, send a message, answer a permission prompt.
  await page.locator('.sidebar .session', { hasText: 'Build' }).click()
  await until(async () => (await phone.locator('.phone-session', { hasText: 'Build' }).locator('.status').innerText()) !== 'Not started', 20_000)
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  const chat = phone.locator('.phone-chat .chat')
  check('a session opens as its chat on the phone, with the conversation so far', await until(async () => (await chat.innerText()).includes('Hello from the agent'), 20_000))
  check('with no files to attach, and no terminal to show', (await phone.locator('.phone-chat .composer-plus, .phone-chat .plus-menu').count()) === 0 && (await phone.getByRole('button', { name: /terminal/i }).count()) === 0)
  check('but a photo to add, for an agent that takes pictures', (await phone.locator('.phone-chat .photo-button').count()) === 1)
  const phoneBox = phone.locator('.phone-chat textarea')
  // The keyboard up (the page made shorter, as the page asks the phone to do): the message box
  // stays in sight, at the bottom.
  const phoneSize = (height) => app.evaluate(({ BrowserWindow }, h) => BrowserWindow.getAllWindows().find((w) => w.getSize()[0] < 500)?.setContentSize(390, h), height)
  await phoneSize(460)
  await phone.waitForTimeout(500)
  const fits = await phone.evaluate(() => {
    const box = document.querySelector('.phone-chat textarea')?.getBoundingClientRect()
    return !!box && box.bottom <= window.innerHeight && box.top > window.innerHeight / 2
  })
  check('with the page made shorter (the keyboard up), the message box stays in sight at the bottom', fits)
  check('the page asks to be made shorter when the keyboard is up', (await phone.evaluate(() => document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '')).includes('interactive-widget=resizes-content'))
  // On its side, with the keyboard up and without, and many lines written: the last one stays in sight.
  const lastLine = () => phone.evaluate(() => {
    const box = document.querySelector('.phone-chat textarea')
    const at = box.getBoundingClientRect()
    return at.top >= 0 && at.bottom <= innerHeight && box.scrollTop + box.clientHeight >= box.scrollHeight - 5
  })
  const headShown = () => phone.locator('.phone-chat > .phone-head').isVisible()
  await phoneSize(71)
  check('on its side with the keyboard up, the message box is in sight, the lines above it away', await until(async () => (await lastLine()) && !(await headShown())))
  await phoneBox.fill(Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join('\n'))
  await phoneBox.press('End')
  await phoneBox.pressSequentially('.')
  check('nor does the line being written leave it when there are many', await until(lastLine))
  await phoneSize(308)
  await phoneBox.pressSequentially('.')
  check('with the keyboard put away, the lines above are back, and the line being written in sight', await until(async () => (await lastLine()) && (await headShown())))
  await phoneSize(844)
  await phoneBox.fill('hello from the phone')
  await phoneBox.press('Enter')
  check('a message sent from the phone reaches the agent, and its answer shows', await until(async () => (await chat.innerText()).includes('Echo: hello from the phone'), 20_000), (await chat.innerText()).slice(-200))
  // As the computer sends it: a folder dropped on the box there goes as its path, before the words.
  const record = (type, content) => appendFileSync(join(claudeHome, 'projects', 'e2e-project', conversation + '.jsonl'), JSON.stringify({ uuid: 'folder-' + type, timestamp: new Date().toISOString(), type, message: { role: type, content } }) + '\n')
  record('user', docsSite + '\nWhat is in this folder?')
  record('assistant', [{ type: 'text', text: 'Looked in the folder' }])
  check('a message sent with a folder shows where the folder is', await until(async () => (await chat.innerText()).includes('Looked in the folder') && (await chat.locator('.chat-user').last().innerText()).includes(docsSite), 20_000), (await chat.innerText()).slice(-300))
  {
    // A photo from the phone's library: too big for one frame of the relay, so it is shrunk before it is sent.
    const big = await phone.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 1400
      canvas.height = 1000
      const ctx = canvas.getContext('2d')
      const image = ctx.createImageData(1400, 1000)
      for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256)
      ctx.putImageData(image, 0, 0)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      let text = ''
      const bytes = new Uint8Array(await blob.arrayBuffer())
      for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
      return btoa(text)
    })
    const bigBytes = Buffer.from(big, 'base64')
    check('the photo to send is bigger than the relay passes', bigBytes.length > 1024 * 1024, String(bigBytes.length))
    await phone.locator('.phone-chat input[type=file]').setInputFiles({ name: 'library.png', mimeType: 'image/png', buffer: bigBytes })
    check('a photo chosen shows small in the box, to take out again', await until(async () => (await phone.locator('.phone-chat .composer-attachments .attachment').count()) === 1, 30_000))
    const attachmentsFolder = join(userData, 'attachments')
    const saved = () => (existsSync(attachmentsFolder) ? readdirSync(attachmentsFolder) : [])
    check('it was shrunk, and the computer has it as a saved picture', await until(async () => saved().length === 1 && statSync(join(attachmentsFolder, saved()[0])).size <= 640 * 1024, 30_000), saved().map((n) => `${n} ${statSync(join(attachmentsFolder, n)).size}`).join())
    await phoneBox.fill('what is in this photo')
    await phoneBox.press('Enter')
    check('sent with words, it reaches the agent as a picture next to them', await until(async () => {
      const text = await chat.innerText()
      return text.includes('what is in this photo') && text.includes('attachments')
    }, 30_000), (await chat.innerText()).slice(-300))
    check('and the box is empty again', await until(async () => (await phone.locator('.phone-chat .composer-attachments .attachment').count()) === 0))
    // The computer takes no path from a phone, a photo it has not been given, or what is not a picture.
    const phoneToken = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
    const asPhone = (body) => ({ method: 'POST', headers: { authorization: `Bearer ${phoneToken}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const photo = (body) => ask('/api/photo', asPhone(body))
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64')
    const sentPhoto = JSON.parse((await photo({ mime: 'image/png', data: png.toString('base64') })).body)
    check('a picture is given an id to name it by, not a path', sentPhoto.ok === true && /^[A-Za-z0-9_-]{16}$/.test(sentPhoto.id), JSON.stringify(sentPhoto))
    check('what is not a picture is refused', (await photo({ mime: 'text/html', data: png.toString('base64') })).status === 400)
    check('a picture too big for one frame is refused', (await photo({ mime: 'image/png', data: Buffer.alloc(700 * 1024, 1).toString('base64') })).status === 413)
    check('a photo needs the phone’s token', (await ask('/api/photo', { method: 'POST', body: '{}' })).status === 401)
    // A file that is not a picture goes the same way: an id, a name made safe, nothing run or opened.
    const file = (body) => ask('/api/file', asPhone(body))
    const sentFile = JSON.parse((await file({ name: '../../notes.txt', data: Buffer.from('hello').toString('base64') })).body)
    check('a file is given an id to name it by, not a path', sentFile.ok === true && /^[A-Za-z0-9_-]{16}$/.test(sentFile.id), JSON.stringify(sentFile))
    check('and is kept under a safe name beside the pasted images', readdirSync(join(userData, 'attachments')).some((n) => /^phone-.*-notes\.txt$/.test(n)), readdirSync(join(userData, 'attachments')).join(','))
    check('a file that runs when opened is refused', (await file({ name: 'setup.exe', data: Buffer.from('MZ').toString('base64') })).status === 400)
    check('a file too big for one frame is refused', (await file({ name: 'big.bin', data: Buffer.alloc(700 * 1024, 1).toString('base64') })).status === 413)
    check('a file needs the phone’s token', (await ask('/api/file', { method: 'POST', body: '{}' })).status === 401)
    const buildId = JSON.parse((await ask('/api/sessions', { headers: { authorization: `Bearer ${phoneToken}` } })).body).sessions.find((x) => x.title === 'Build').id
    const act = (body) => ask('/api/act', asPhone({ session: buildId, act: body }))
    check('a path from a phone is not taken for a photo', (await act({ kind: 'message', text: 'x', photos: ['/etc/passwd'] })).status === 400)
    check('a photo the computer does not have is not sent without it', JSON.parse((await act({ kind: 'message', text: 'x', photos: ['nothingbythisname'] })).body).ok === false)
    // A message that could not be sent keeps its photo, so sending it again is the same message.
    const kept = JSON.parse((await photo({ mime: 'image/png', data: png.toString('base64') })).body).id
    check('a message to a session that is not there is not sent', JSON.parse((await ask('/api/act', asPhone({ session: 'nosuchsession', act: { kind: 'message', text: 'again', photos: [kept] } }))).body).ok === false)
    const again = JSON.parse((await act({ kind: 'message', text: 'again', photos: [kept] })).body)
    check('and its photo is still there to send again', again.ok === true, JSON.stringify(again))
    check('sent, the photo is the message’s: it is not sent twice', JSON.parse((await act({ kind: 'message', text: 'twice', photos: [kept] })).body).ok === false)
    // What cannot be added says so, and at most four go in a message, however they are added.
    await phone.locator('.phone-chat input[type=file]').setInputFiles({ name: 'photo.heic', mimeType: 'image/heic', buffer: Buffer.from('not a picture the page can draw') })
    check('a photo the phone cannot read says it could not be sent', await until(async () => (await phone.locator('.phone-chat .composer-note').allInnerTexts()).some((t) => t.includes('could not be sent')), 20_000))
    await phone.locator('.phone-chat input[type=file]').setInputFiles(Array.from({ length: 5 }, (_, i) => ({ name: `small${i}.png`, mimeType: 'image/png', buffer: Buffer.concat([png, Buffer.from([i])]) })))
    check('at most four go in a message, and it says so', await until(async () => (await phone.locator('.phone-chat .composer-attachments .attachment').count()) === 4 && (await phone.locator('.phone-chat .composer-note').allInnerTexts()).some((t) => t.includes('Up to 4')), 20_000), String(await phone.locator('.phone-chat .composer-attachments .attachment').count()))
    for (let i = 0; i < 4; i++) await phone.locator('.phone-chat .attachment-remove').first().click()
    // A file that is not a picture goes in the box by the same button; one the computer would refuse says so before it is sent.
    await phone.locator('.phone-chat input[type=file]').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('a plan') })
    check('a file that is not a picture goes in the box', await until(async () => (await phone.locator('.phone-chat .composer-attachments .attachment').count()) === 1, 20_000))
    await phone.locator('.phone-chat .attachment-remove').first().click()
    await phone.locator('.phone-chat input[type=file]').setInputFiles({ name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
    check('a kind of file that runs when opened says it is not sent', await until(async () => (await phone.locator('.phone-chat .composer-note').allInnerTexts()).some((t) => t.includes('does not send')), 20_000))
    await phone.locator('.phone-chat input[type=file]').setInputFiles({ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(700 * 1024, 1) })
    check('one too big says how much a phone sends', await until(async () => (await phone.locator('.phone-chat .composer-note').allInnerTexts()).some((t) => t.includes('is over 640 KB')), 20_000))
  }
  {
    // "@" lists the session's folder's files, "/" its commands; the computer supplies them, the page filters.
    writeFileSync(join(work, 'picked-file.txt'), 'x')
    await phoneBox.fill('see @picked')
    const rows = phone.locator('.phone-chat .picker li:not(.picker-heading)')
    check('"@" offers the folder’s files', await until(async () => (await rows.allInnerTexts()).some((t) => t.includes('picked-file.txt')), 20_000), (await rows.allInnerTexts()).join('|'))
    check('a row is as tall as a finger', ((await rows.first().boundingBox())?.height ?? 0) >= 40)
    await rows.filter({ hasText: 'picked-file.txt' }).first().click()
    check('one tapped goes into the message', (await phoneBox.inputValue()).includes('@picked-file.txt'), await phoneBox.inputValue())
    await phoneBox.fill('/')
    check('"/" offers commands', await until(async () => (await phone.locator('.phone-chat .picker li:not(.picker-heading)').count()) > 0, 20_000))
    const phoneToken = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
    const withToken = { headers: { authorization: `Bearer ${phoneToken}` } }
    const buildId = JSON.parse((await ask('/api/sessions', withToken)).body).sessions.find((x) => x.title === 'Build').id
    const asked = await ask(`/api/composer?session=${buildId}&kind=files`, withToken)
    check('the list is the session’s own folder’s', asked.status === 200 && asked.body.includes('picked-file.txt'), asked.body.slice(0, 200))
    check('the list needs the phone’s token', (await ask(`/api/composer?session=${buildId}&kind=files`)).status === 401)
    check('and a session that is not there has none', JSON.parse((await ask('/api/composer?session=nosuchsession&kind=files', withToken)).body).items.length === 0)
    await phoneBox.fill('')
  }
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-3-phone-chat.png'), Buffer.from(png, 'base64'))
  }
  await phoneBox.fill('write notes.txt')
  await phoneBox.press('Enter')
  const card = phone.locator('.phone-chat .approval')
  check('a permission prompt shows on the phone', await card.waitFor({ timeout: 20_000 }).then(() => true, () => false))
  check('the phone names the agent asking', await until(async () => (await card.locator('.prompt-source').allTextContents()).join() === 'Notes helper'))
  {
    // Every choice on the card can be pressed with a finger, and stays on the screen when the
    // command it shows is long (its own box scrolls).
    await card.locator('.approval-detail').first().evaluate((e) => { e.textContent = 'echo ' + 'long-command '.repeat(400) }).catch(() => {})
    const small = await card.locator('button').evaluateAll((all) => all.filter((b) => { const r = b.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5 }).map((b) => b.textContent + ' ' + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height)))
    check('each choice on the phone’s permission card is at least 44px', small.length === 0, small.join(', '))
    const reach = await card.locator('button').evaluateAll((all) => all.filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > innerHeight || r.top < 0 }).length)
    check('and the buttons stay on the screen with a long command', reach === 0, String(reach))
    // The choices as they are laid out, each with the room above it.
    const laid = () => card.locator('.approval-actions button').evaluateAll((all) => all.map((e) => ({ name: e.textContent.trim().slice(0, 12), top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom })).sort((a, b) => a.top - b.top))
    // What allows more than this once is kept 16px from the answers to it, so a slip does not widen it.
    const apart = (all) => all.length === 4 && all[3].top - Math.max(...all.slice(0, 3).map((b) => b.bottom)) >= 15.5
    const upright = await laid()
    // On its side, with many lines written meanwhile.
    await phoneBox.fill(Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join('\n'))
    await phoneSize(308)
    const whole = (name) => card.getByRole('button', { name, exact: true }).evaluate((b) => {
      const r = b.getBoundingClientRect()
      return [r.top + 3, r.bottom - 3].every((y) => document.elementFromPoint(r.left + r.width / 2, y) === b)
    })
    check('on its side, Yes and No can both be pressed whatever is written in the message box', await until(async () => (await whole('Yes')) && (await whole('No'))))
    const side = await laid()
    check('there, what allows more stays below them and apart', apart(side), JSON.stringify(side))
    await phoneSize(844)
    await phoneBox.fill('')
    check('upright, Yes comes first, No right after it, and what allows more last and apart', upright[0].name === 'Yes' && upright[1].name === 'No' && apart(upright), JSON.stringify(upright))
  }
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-4-phone-approval.png'), Buffer.from(png, 'base64'))
  }
  // The computer out of reach as Yes is pressed: nobody can say it was answered, so the card stays.
  await phone.route('**/api/answer', (route) => route.abort())
  await card.getByRole('button', { name: 'Yes', exact: true }).click()
  check('an answer that did not get to the computer is said on the card, which stays', await until(async () =>
    (await card.locator('.composer-note').allInnerTexts()).join() === 'Could not reach the computer. Try again once it is connected.' && (await card.getByRole('button', { name: 'Yes', exact: true }).isEnabled())), await phone.locator('.phone-chat').innerText().then((t) => t.slice(-200)))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-4a-phone-approval-unreached.png'), Buffer.from(png, 'base64'))
  }
  await phone.unroute('**/api/answer')
  await card.getByRole('button', { name: 'Yes', exact: true }).click()
  check('answered on the phone, it reaches the agent', await until(async () => (await chat.innerText()).includes('Decision for notes.txt: allow'), 20_000), (await chat.innerText()).slice(-200))
  check('and the prompt goes', await until(async () => (await card.count()) === 0))
  await phoneBox.fill('change a list')
  await phoneBox.press('Enter')
  await card.waitFor({ timeout: 20_000 })
  const lines = await card.locator('.approval-detail').evaluate((pre) => ({
    text: pre.textContent,
    colored: [...pre.querySelectorAll('.diff-line')].map((e) => [e.className, getComputedStyle(e).backgroundColor, Math.round(e.getBoundingClientRect().width - pre.clientWidth)]),
  }))
  check('on the phone, an edit’s lines are colored apart and the text is the same', lines.text === '- - milk\n- - eggs\n+ - oat milk, the long kind that does not fit on one line of a phone' &&
    lines.colored.map((c) => c[0]).join() === 'diff-line del,diff-line del,diff-line add' && lines.colored[0][1] !== lines.colored[2][1] && lines.colored.every((c) => Math.abs(c[2]) <= 1), JSON.stringify(lines))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-4b-phone-approval-edit.png'), Buffer.from(png, 'base64'))
  }
  await card.getByRole('button', { name: 'No', exact: true }).click()
  check('the edit’s card goes once answered', await until(async () => (await card.count()) === 0))
  await phoneBox.fill('watch the build')
  await phoneBox.press('Enter')
  await card.waitFor({ timeout: 20_000 })
  {
    const how = card.getByText('Runs in the background · Timeout: 1h 30m', { exact: true })
    const [above, box, whole] = [await how.boundingBox(), await card.locator('.approval-detail').boundingBox(), await card.boundingBox()]
    check('on the phone, a command’s card says over the command how it is to run', !!above && above.y + above.height <= box.y && above.x >= whole.x && above.x + above.width <= whole.x + whole.width, JSON.stringify([above, box, whole]))
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-4c-phone-approval-runs.png'), Buffer.from(png, 'base64'))
  }
  await card.getByRole('button', { name: 'Yes', exact: true }).click()
  check('that card goes once answered', await until(async () => (await card.count()) === 0))
  {
    // A question the agent asks in its terminal is answered with keys, which may not get there either.
    await phoneBox.fill('ask me')
    await phoneBox.press('Enter')
    const question = phone.locator('.phone-chat .question-card')
    await question.waitFor({ timeout: 20_000 })
    // Each key goes with an ID of its own: sent again, the computer types it only if it had not come.
    const keysSent = []
    const keysGo = (ok) => phone.route('**/api/act', (route) => {
      keysSent.push(route.request().postDataJSON())
      return ok ? route.fulfill({ json: { ok: true } }) : route.abort()
    })
    await keysGo(false)
    await question.getByRole('button', { name: /Blue/ }).click()
    const tryAgain = 'Could not reach the computer. Try again once it is connected.'
    check('keys that did not get to the computer are not shown as sent, and can be given again', await until(async () =>
      (await question.locator('.composer-note').allInnerTexts()).join() === tryAgain &&
      (await question.getByRole('button', { name: /Blue/ }).isEnabled()) && (await question.getByRole('button', { name: 'Sent' }).count()) === 0), await question.innerText())
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-4c-phone-question-unreached.png'), Buffer.from(png, 'base64'))
    await phone.unroute('**/api/act')
    await keysGo(true)
    await question.getByRole('button', { name: /Blue/ }).click()
    check('given again, the key goes with the ID it had', await until(async () => keysSent.length === 2) &&
      /^[a-f0-9]{32}$/.test(keysSent[0].id) && keysSent[1].id === keysSent[0].id && JSON.stringify(keysSent[1].act) === JSON.stringify(keysSent[0].act), JSON.stringify(keysSent))
    await phone.unroute('**/api/act')
    // Over with it: the stand-in has no selector for keys to answer, so the hook is answered.
    const endQuestion = () => phone.evaluate(async () => {
      const headers = { authorization: `Bearer ${localStorage.getItem('oyakata-phone-token')}` }
      const reader = (await fetch('/api/events', { headers })).body.getReader()
      const first = new TextDecoder().decode((await reader.read()).value)
      await reader.cancel()
      for (const { id } of JSON.parse(first.split('\n')[0]).approvals ?? []) await fetch('/api/answer', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id, answer: { behavior: 'deny' } }) })
    })
    await endQuestion()
    check('and that question is over', await until(async () => (await question.count()) === 0))
    // Lost part way: the first key is taken (said so here, so the stand-in never gets it), the next is lost.
    await phoneBox.fill('ask me twice')
    await phoneBox.press('Enter')
    await question.waitFor({ timeout: 20_000 })
    let keys = 0
    keysSent.length = 0
    await phone.route('**/api/act', (route) => {
      keysSent.push(route.request().postDataJSON())
      return ++keys === 1 ? route.fulfill({ json: { ok: true } }) : route.abort()
    })
    await question.getByRole('button', { name: /Blue/ }).click()
    await question.getByText('Second colour?').waitFor()
    await question.getByRole('button', { name: /Red/ }).click()
    // Left while the keys are on their way: the one lost meanwhile is still told on coming back.
    const openAgain = async () => {
      await phone.goBack().catch(() => {})
      await until(async () => (await phone.locator('.phone-sessions').count()) > 0)
    }
    // Picked, it goes on a moment later: left once the first key is on its way.
    await until(async () => keys === 1)
    await openAgain()
    const leftAt = keys
    check('the chat is left before the second key goes', leftAt === 1 && await until(async () => keys === 2, 20_000), `${leftAt}, then ${keys}`)
    await new Promise((r) => setTimeout(r, 4000))
    check('and no key follows the one that was lost', keys === 2, String(keys))
    await phone.locator('.phone-session', { hasText: 'Build' }).click()
    await question.waitFor()
    check('keys lost part way leave the card open, to be given again', (await question.locator('.composer-note').allInnerTexts()).join() === tryAgain &&
      (await question.getByRole('button', { name: /Red/ }).isEnabled()) && (await question.getByRole('button', { name: 'Sent' }).count()) === 0, await question.innerText())
    await phone.unroute('**/api/act')
    // The same answer again: it goes on from the key that was lost, with the IDs it had.
    const before = keysSent.splice(0)
    await keysGo(true)
    await question.getByText('Second colour?').waitFor()
    await question.getByRole('button', { name: /Red/ }).click()
    check('given again, it goes on from the key that was lost, with its ID', await until(async () => keysSent.length === 2, 20_000) &&
      keysSent[0].id === before[1].id && JSON.stringify(keysSent[0].act) === JSON.stringify(before[1].act) && !before.some((b) => b.id === keysSent[1].id), JSON.stringify({ before, keysSent }))
    await new Promise((r) => setTimeout(r, 4000))
    check('and the key taken before is not sent again', keysSent.length === 2, String(keysSent.length))
    await phone.unroute('**/api/act')
    await endQuestion()
    check('that question is over too', await until(async () => (await question.count()) === 0))
    // The first key of several lost, and another answer given: only once the computer says that key never came.
    await phoneBox.fill('ask me twice')
    await phoneBox.press('Enter')
    await question.waitFor({ timeout: 20_000 })
    keysSent.length = 0
    await keysGo(false)
    await question.getByRole('button', { name: /Blue/ }).click()
    await question.getByText('Second colour?').waitFor()
    await question.getByRole('button', { name: /Red/ }).click()
    check('the first of several keys lost, the card can be given again', await until(async () =>
      (await question.locator('.composer-note').allInnerTexts()).join() === tryAgain &&
      (await question.getByRole('button', { name: /Blue/ }).isEnabled())), await question.innerText())
    await phone.unroute('**/api/act')
    const first = keysSent.splice(0)
    const asked = []
    await phone.route('**/api/message-settle', (route) => {
      asked.push(route.request().postDataJSON())
      return route.fulfill({ json: { outcome: 'not' } })
    })
    await keysGo(true)
    await question.getByRole('button', { name: /Blue/ }).click()
    check('another answer asks first what became of the key lost, then goes with new IDs', await until(async () => keysSent.length === 3, 20_000) &&
      asked.length === 1 && asked[0].id === first[0].id && keysSent.every((k) => !first.some((f) => f.id === k.id)) && first.length === 1 && keysSent[1].act.steps[0].raw === '2',
      JSON.stringify({ first, asked, keysSent }))
    await phone.unroute('**/api/message-settle')
    await phone.unroute('**/api/act')
    await endQuestion()
    // The computer cannot say whether that first key came: of several, the card is not pressed again.
    await phoneBox.fill('ask me twice')
    await phoneBox.press('Enter')
    await question.waitFor({ timeout: 20_000 })
    await keysGo(false)
    await question.getByRole('button', { name: /Blue/ }).click()
    await question.getByText('Second colour?').waitFor()
    await question.getByRole('button', { name: /Red/ }).click()
    await until(async () => (await question.locator('.composer-note').allInnerTexts()).join() === tryAgain)
    await phone.unroute('**/api/act')
    await phone.route('**/api/message-settle', (route) => route.fulfill({ json: { outcome: 'unsure' } }))
    await question.getByRole('button', { name: /Blue/ }).click()
    check('not known whether the first of several keys came, the card stays shut', await until(async () =>
      (await question.locator('.composer-note').allInnerTexts()).join() === 'Could not reach the computer. Answer it on the computer.' &&
      (await question.getByRole('button', { name: /Red/ }).isDisabled())), await question.innerText())
    await phone.unroute('**/api/message-settle')
    await endQuestion()
  }
  await phoneBox.fill('write review.txt')
  await phoneBox.press('Enter')
  const explainDenial = card.getByRole('button', { name: 'Decline with reason' })
  await explainDenial.click()
  await card.getByRole('textbox', { name: 'What should change?' }).fill('Read the file first.')
  await explainDenial.click()
  check('a denial on the phone includes its reason', await until(async () =>
    (await chat.innerText()).includes('Decision for review.txt: deny — The user declined this in Oyakata and said: Read the file first.'), 20_000))
  await phone.goBack().catch(() => {})
  check('back goes to the list', await until(async () => (await phone.locator('.phone-sessions').count()) > 0))

  {
    // Back on the list: the offer of notes comes first and is answered, then, where the browser can
    // install the page, a line offers that once.
    const notes = phone.locator('.phone-push-offer')
    check('notes are offered above the list', await until(async () => (await notes.count()) === 1, 5_000))
    // The browser's question closed with no answer, then refused: each is said in the offer's place.
    await phone.evaluate(() => { Notification.requestPermission = async () => 'default' })
    await notes.locator('.phone-offer-yes').click()
    const said = () => notes.locator('.warn').innerText().catch(() => '')
    check('the question left unanswered, the offer stays and says notes are not on', await until(async () => (await said()).includes('could not be turned on')) && (await notes.locator('.phone-offer-yes').isEnabled()), await said())
    await phone.evaluate(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'denied', configurable: true })
      Notification.requestPermission = async () => 'denied'
    })
    await notes.locator('.phone-offer-yes').click()
    check('refused, it says they are blocked and offers only to close', await until(async () => (await said()).includes('blocked')) && (await notes.locator('.phone-offer-yes').count()) === 0, await said())
    {
      const png = await app.evaluate(async ({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
        w.webContents.invalidate()
        await new Promise((r) => setTimeout(r, 300))
        return (await w.webContents.capturePage()).toPNG().toString('base64')
      })
      writeFileSync(join(shotsDir, 'mobile-notes-blocked.png'), Buffer.from(png, 'base64'))
    }
    // The browser says it as early as it can matter: the offer has been drawn, and is about to listen for it.
    await phone.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true })
      e.prompt = async () => (window.installAsked = (window.installAsked ?? 0) + 1)
      e.userChoice = Promise.resolve({ outcome: 'dismissed' })
      const add = Set.prototype.add
      Set.prototype.add = function (value) {
        if (typeof value === 'function') {
          Set.prototype.add = add
          window.dispatchEvent(e)
        }
        return add.call(this, value)
      }
    })
    await notes.locator('.phone-offer-no').click()
    check('closed, the offer is gone', (await notes.count()) === 0)
    await phone.evaluate(() => { delete Notification.permission; delete Notification.requestPermission })
    const offer = phone.locator('.phone-install-offer')
    check('a browser that can install the page is offered it', await until(async () => (await offer.count()) === 1))
    await offer.locator('.phone-offer-yes').click()
    check('the offer’s button asks the browser', await until(async () => (await phone.evaluate(() => window.installAsked)) === 1))
    await phone.evaluate(() => window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })))
    await offer.locator('.phone-offer-no').click()
    await phone.evaluate(() => window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })))
    check('put away, it is not offered again', (await offer.count()) === 0)
  }

  // A new session from the phone: an agent, a folder worked in lately, and the first message.
  const before = saved().sessions.length
  const shortViewport = await phone.context().newCDPSession(phone)
  await shortViewport.send('Emulation.setDeviceMetricsOverride', { width: 866, height: 180, deviceScaleFactor: 1, mobile: false })
  const shortPage = () => phone.evaluate(() => matchMedia('(max-height: 180px)').matches)
  check('a short page still offers New session outside a chat', await until(async () => await shortPage() &&
    await phone.getByRole('button', { name: 'New session' }).isVisible()), await phone.evaluate(() => innerHeight))
  await phone.getByRole('button', { name: 'New session' }).click()
  check('Back stays available on the short New session page', await shortPage() && await phone.getByRole('button', { name: 'Back', exact: true }).isVisible())
  await shortViewport.send('Emulation.clearDeviceMetricsOverride')
  await shortViewport.detach()
  check('a new session is asked for on the phone with an agent and a recent folder to pick', await phone.locator('.phone-new-form select').count() === 2 && (await phone.locator('.phone-new-form select').nth(1).innerText()).trim().length > 0)
  check('and cannot be started with no message', await phone.getByRole('button', { name: 'Start', exact: true }).isDisabled())
  // Hold a retry's answer until the person has edited the form or opened another one.
  {
    const message = phone.locator('.phone-new-form textarea')
    const start = phone.locator('.phone-start')
    const requests = []
    await phone.route('**/api/new', (route) => { requests.push(route) })
    const take = async () => {
      if (!await until(async () => requests.length > 0)) throw new Error('No start request')
      return requests.shift()
    }
    for (const leave of [false, true]) {
      const original = leave ? 'Before leaving' : 'Before editing'
      await message.fill(original)
      await start.click()
      const first = await take()
      await first.abort()
      const retry = await take()
      if (leave) {
        await phone.locator('.phone-back').click()
        await phone.getByRole('button', { name: 'New session' }).click()
      }
      await message.fill('Next draft')
      await retry.fulfill({ json: { ok: true, sessionId: 's_build' } })
      await phone.waitForTimeout(300)
      check(`a late start after ${leave ? 'going back' : 'editing'} leaves the new draft alone`, await message.isVisible() && await message.inputValue() === 'Next draft' && await start.isEnabled() && !requests.length)
      // Both replies arrived late. Try the same words again, once now and once much later.
      await message.fill(original)
      if (leave) await phone.evaluate(() => { window.realNow = Date.now; Date.now = () => window.realNow() + 6 * 60_000 })
      await start.click()
      const next = await take()
      if (leave) await phone.evaluate(() => { Date.now = window.realNow; delete window.realNow })
      const same = next.request().postDataJSON().once === first.request().postDataJSON().once
      check(leave ? 'a later start gets a new ID after a late success' : 'an immediate retry reuses the ID after a late success', leave ? !same : same)
      await next.fulfill({ json: { ok: false } })
    }
    // Even if the original request reached the computer, pressing Start again must not start it twice.
    await message.fill('Unconfirmed')
    await start.click()
    const pending = await take()
    await message.fill('Another draft')
    await pending.abort()
    await phone.waitForTimeout(600)
    check('editing stops automatic retries without sending the new draft', !requests.length && await start.isEnabled())
    await message.fill('Unconfirmed')
    await start.click()
    const repeated = await take()
    const once = pending.request().postDataJSON().once
    check('asking for the original start again reuses its ID', !!once && repeated.request().postDataJSON().once === once)
    await repeated.fulfill({ json: { ok: false } })
    await phone.unroute('**/api/new')
  }
  await phone.locator('.phone-new-form textarea').fill('hello from a new phone session')
  // The connection goes while it starts, as when the phone's screen goes off: the computer has the request, the phone hears nothing.
  let starts = 0
  await phone.route('**/api/new', async (route) => {
    if (starts++) return route.continue()
    void ask('/api/new', { method: 'POST', headers: { authorization: route.request().headers().authorization, 'content-type': 'application/json' }, body: route.request().postData() })
    await new Promise((r) => setTimeout(r, 500))
    await route.abort()
  })
  await phone.getByRole('button', { name: 'Start', exact: true }).click()
  check('started, the app has a new session in that folder', await until(async () => saved().sessions.length === before + 1 && saved().sessions.at(-1)?.cwd === work && saved().sessions.at(-1)?.vendor === 'claude', 30_000), JSON.stringify(saved().sessions.at(-1)))
  check('and the phone shows it, as its chat, though the connection was lost meanwhile', await until(async () => (await phone.locator('.phone-chat').count()) === 1))
  check('asked again, the computer started one session', starts === 2 && saved().sessions.length === before + 1, `${starts} ${saved().sessions.length - before}`)
  await phone.unroute('**/api/new')
  await phone.goBack().catch(() => {})
  check('back goes to the list again', await until(async () => (await phone.locator('.phone-sessions').count()) > 0))

  // In a folder that is in a Git repository, the same page offers a new worktree (off at first); not in another.
  await phone.getByRole('button', { name: 'New session' }).click()
  const folderPick = phone.locator('.phone-new-form select').nth(1)
  check('a folder that is not in a repository offers no worktree', (await phone.locator('.phone-worktree').count()) === 0)
  await folderPick.selectOption({ label: 'docs-site' })
  check('one in a repository offers it, off at first', await until(async () => (await phone.locator('.phone-worktree input').count()) === 1 && !(await phone.locator('.phone-worktree input').isChecked()), 20_000))
  await phone.locator('.phone-worktree input').check()
  await phone.locator('.phone-new-form textarea').fill('hello in a new worktree')
  const beforeTree = saved().sessions.length
  await phone.getByRole('button', { name: 'Start', exact: true }).click()
  check('started, the session is in a new worktree of that folder', await until(async () => saved().sessions.length === beforeTree + 1 && !!saved().sessions.at(-1)?.worktree && saved().sessions.at(-1)?.cwd !== docsSite, 40_000), JSON.stringify(saved().sessions.at(-1)))
  await phone.goBack().catch(() => {})
  await until(async () => (await phone.locator('.phone-sessions').count()) > 0)

  // The computer's window closed and folded, a message from the phone still reaches the agent: a
  // window is made again, unseen, to send it. (On Linux closing the window quits the app.)
  if (process.platform !== 'linux') {
    const appWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.getSize()[0] >= 800).length)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getSize()[0] >= 800)?.close())
    check('the computer’s window folds once closed a while', await until(async () => (await appWindows()) === 0, 15_000))
    const remade = app.waitForEvent('window')
    await phone.locator('.phone-session', { hasText: 'Build' }).click()
    await phoneBox.fill('after the fold')
    await phoneBox.press('Enter')
    check('with it folded, a message from the phone still reaches the agent', await until(async () => (await phone.locator('.phone-chat').innerText()).includes('Echo: after the fold'), 30_000), (await phone.locator('.phone-chat').innerText()).slice(-120))
    page = await remade
    await page.waitForSelector('.sidebar')
    modal = page.locator('.modal.settings')
    await phone.goBack().catch(() => {})
    await until(async () => (await phone.locator('.phone-sessions').count()) > 0)
  }

  // Its token, and who may use it through Tailscale.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const withToken = (extra = {}) => ({ headers: { authorization: `Bearer ${token}`, ...extra } })
  check('with the phone’s token, the sessions are given', (await ask('/api/sessions', withToken())).status === 200)
  check('through Tailscale, from the computer’s owner, too', (await ask('/api/sessions', withToken({ 'tailscale-user-login': 'Owner@Example.com' }))).status === 200)
  check('but not from anyone else in the tailnet, token or not', (await ask('/api/sessions', withToken({ 'tailscale-user-login': 'guest@example.com' }))).status === 403)
  check('a phone cannot query an arbitrary program', (await ask('/api/agent?vendor=unlisted', withToken())).status === 400)
  const absent = await ask('/api/agent?vendor=codex', withToken())
  check('only the presence result is shared', absent.status === 200 && absent.body === JSON.stringify({ missing: true }))
  const previousCount = saved().sessions.length
  const unavailable = await ask('/api/new', { method: 'POST', ...withToken({ 'content-type': 'application/json' }), body: JSON.stringify({ vendor: 'codex', folder: work, prompt: 'hello' }) })
  check('a phone without the presence check still cannot start a missing agent', unavailable.status === 200
    && JSON.parse(unavailable.body).error === 'Codex is not installed here.' && saved().sessions.length === previousCount)
  const refused = await ask('/api/new', { method: 'POST', ...withToken({ 'content-type': 'application/json' }), body: JSON.stringify({ vendor: 'claude', folder: '/somewhere/else', prompt: 'x' }) })
  check('a new session in a folder the app does not list is refused', refused.status === 200 && refused.body.includes('not available'), refused.body)

  // A chat followed under the same token, held open from outside the page (which would let go of it
  // by itself).
  const build = JSON.parse((await ask('/api/sessions', withToken())).body).sessions.find((s) => s.title === 'Build')
  const followed = await fetch(`${base}/api/chat?session=${build.id}`, withToken())
  const reader = followed.body.getReader()
  let chatEnded = false
  void (async () => {
    while (!(await reader.read()).done);
    chatEnded = true
  })().catch(() => (chatEnded = true))
  await page.waitForTimeout(500)
  check('a chat is followed with the phone’s token', followed.status === 200 && !chatEnded)

  // Told on the phone: it subscribes with the computer's key, and an agent that needs the person
  // sends it a note sealed for its browser alone.
  const asJson = (body) => ({ method: 'POST', ...withToken({ 'content-type': 'application/json' }), body: JSON.stringify(body) })
  const pushKey = JSON.parse((await ask('/api/push', withToken())).body).key
  check('the page is given the computer’s push key', Buffer.from(pushKey ?? '', 'base64url').length === 65, pushKey)
  check('the push key needs the phone’s token', (await ask('/api/push')).status === 401)
  check('something not a subscription is refused', (await ask('/api/push', asJson({ subscription: { ...subscription, endpoint: 'http://push.example.net/x' } }))).status === 400)
  check('the phone subscribes', (await ask('/api/push', asJson({ subscription }))).status === 200)
  const devicesFile = () => JSON.parse(readFileSync(join(userData, 'mobile-devices.json'), 'utf8'))
  check('the subscription is kept with the phone', devicesFile()[0]?.push?.[0]?.endpoint === subscription.endpoint)
  // The computer shows another session (one it shows, the person sees there), and a note on the
  // same session waits a few seconds after the last (the prompt answered above).
  await page.locator('.sidebar .session', { hasText: 'Docs' }).click()
  await page.waitForTimeout(5500)
  await ask('/api/act', asJson({ session: build.id, act: { kind: 'message', text: 'write pushed.txt' } }))
  check('an agent that needs the person sends the phone a note', await until(async () => pushed.length >= 1, 20_000), String(pushed.length))
  const note = pushed[0]
  if (note) {
    check('sealed as Web Push says', note.headers['content-encoding'] === 'aes128gcm' && note.url === '/push/phone-1')
    check('named with the computer’s key', String(note.headers.authorization).startsWith('vapid t=') && String(note.headers.authorization).endsWith(`, k=${pushKey}`))
    const opened = await browserOpens(note.body).catch((e) => ({ error: String(e) }))
    check('the browser opens it, and it says which session', opened.session === build.id && /Build/.test(opened.title ?? ''), JSON.stringify(opened))
    check('the push includes the waiting session in the badge', opened.badge === 1, String(opened.badge))
  }

  // A subscription its push service says is gone is forgotten.
  const approvals = async () => {
    const res = await fetch(`${base}/api/events`, { ...withToken(), signal: AbortSignal.timeout(2000) })
    const reader = res.body.getReader()
    const first = new TextDecoder().decode((await reader.read()).value)
    await reader.cancel().catch(() => {})
    return JSON.parse(first.split('\n')[0]).approvals ?? []
  }
  for (const a of await approvals()) await ask('/api/answer', asJson({ id: a.id, answer: { behavior: 'deny' } }))
  pushAnswer = 410
  await page.waitForTimeout(5500)
  await ask('/api/act', asJson({ session: build.id, act: { kind: 'message', text: 'write gone.txt' } }))
  check('a subscription gone at its push service is forgotten', await until(async () => pushed.length >= 2 && !devicesFile()[0]?.push, 20_000), String(pushed.length))
  for (const a of await approvals()) await ask('/api/answer', asJson({ id: a.id, answer: { behavior: 'deny' } }))
  check('the phone may turn it off itself, too', (await ask('/api/push', asJson({ subscription: { endpoint: subscription.endpoint }, off: true }))).status === 200)

  // The page's side: its service worker, the choice to be told, and a tapped note opening its session.
  const sw = await fetch(`${base}/mobile-sw.js`)
  check('the service worker is served, looked at again each time', sw.status === 200 && sw.headers.get('cache-control') === 'no-cache')
  check('the page registers it', await until(() => phone.evaluate(async () => !!(await navigator.serviceWorker.getRegistration('/'))?.active), 15_000))
  // Offered once above the list (and put away above); it stays in the settings behind the gear.
  await phone.locator('.phone-gear').click()
  check('the settings offer to notify this phone', await until(async () => (await phone.locator('.phone-push input[type=checkbox]').count()) === 1))
  // As in a browser with notes on (Electron has no Web Push), with three notes shown.
  const notesShown = () => phone.evaluate(() => window.notesShown.map((n) => n.data.session).join())
  const badge = () => phone.evaluate(() => window.turnBadge)
  await phone.evaluate(() => {
    Object.defineProperties(navigator, {
      setAppBadge: { value: async (n) => { window.turnBadge = n } },
      clearAppBadge: { value: async () => { window.turnBadge = 'clear' } },
    })
    window.PushManager ??= class {}
    Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true })
    Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => ({ getSubscription: async () => ({}) }), configurable: true })
    const note = (session, shownAt) => ({ data: { session, shownAt }, close() { window.notesShown = window.notesShown.filter((n) => n !== this) } })
    window.notesShown = [note('s_docs', 1), note('s_docs', Date.now() + 3_600_000), note('s_build', 1)]
    ServiceWorkerRegistration.prototype.getNotifications = async () => window.notesShown
  })
  await phone.goBack()
  await phone.locator('.phone-gear').click()
  const about = phone.getByRole('checkbox', { name: 'Show what it is about' })
  check('with notes on, they say what they are about until told not to', await until(() => about.isChecked()))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-6-phone-settings.png'), Buffer.from(png, 'base64'))
  }
  const words = () => phone.evaluate(async () => (await (await (await caches.open('oyakata-phone-notes')).match('/note-words'))?.json())?.body)
  await about.click()
  check('told not to, the service worker has other words to show', await until(async () => (await words()) === 'An agent is waiting for you.') && !(await about.isChecked()), String(await words()))
  await about.click()
  check('and none once told to again', await until(async () => (await words()) === undefined && await about.isChecked()))
  check('and say which computer this is', (await phone.locator('.phone-computer').innerText()).includes('Oyakata'))
  await phone.goBack().catch(() => {})
  await until(async () => (await phone.locator('.phone-sessions').count()) > 0)
  // A session that does not wait for the person (the shell) opens as itself.
  await phone.evaluate(() => (location.hash = 'session=s_docs'))
  check('opened at a session (a tapped note), the page shows it', await until(async () => (await phone.locator('.phone-chat-title').innerText().catch(() => '')) === 'Docs renamed'))
  check('and takes it out of the address', !(await phone.evaluate(() => location.hash)).includes('session'))
  await phone.goBack().catch(() => {})
  await until(async () => (await phone.locator('.phone-sessions').count()) > 0)
  await phone.getByRole('button', { name: 'New session' }).click()
  const draft = phone.locator('.phone-new-form textarea')
  await draft.fill('Keep this draft')
  await phone.evaluate(() => (location.hash = 'session=s_docs'))
  check('a tapped note opens its chat over New session', await until(async () => (await phone.locator('.phone-chat .phone-chat-title').innerText()).includes('Docs renamed')))
  await phone.goBack().catch(() => {})
  check('back returns to the unfinished first message', await until(async () => await draft.isVisible() && (await draft.inputValue()) === 'Keep this draft'))
  await phone.locator('.phone-back').click()

  // "Your turn": the computer shows another session, so one asking for permission waits.
  await ask('/api/act', asJson({ session: build.id, act: { kind: 'message', text: 'write queue.txt' } }))
  const turns = phone.locator('.phone-turns')
  check('a session waiting for the person is in "Your turn" on the phone', await until(async () => (await turns.locator('.turn-title').allInnerTexts()).join() === 'Build', 20_000))
  check('the icon counts the waiting session', await until(async () => (await badge()) === 1))
  check('a note of a session that waits stays, one of a session that does not goes, and one newer than what the page knows stays', await until(async () => (await notesShown()) === 's_docs,s_build'), await notesShown())
  await phone.evaluate(() => (location.hash = 'session=s_build'))
  const asked = turns.locator('.approval')
  check('a note tapped for it stays on the list, open with its request', await until(async () => (await asked.count()) === 1) && (await phone.locator('.phone-chat').count()) === 0)
  await phone.locator('.phone-gear').click()
  await phone.locator('.phone-setting.phone-push').waitFor()
  await phone.evaluate(() => (location.hash = 'session=s_build'))
  check('a note tapped in Settings brings the approval request to the front', await until(async () => (await asked.count()) === 1))
  await phone.getByRole('button', { name: 'New session' }).click()
  await draft.fill('Still writing')
  await phone.evaluate(() => (location.hash = 'session=s_build'))
  check('a waiting session opens over New session', await until(() => asked.isVisible()))
  await phone.goBack().catch(() => {})
  check('back from an approval preserves the first message', await until(async () => await draft.isVisible() && (await draft.inputValue()) === 'Still writing'))
  await phone.locator('.phone-back').click()
  // As with a notification delivered to the open page, add no history entry for the address.
  const notifyBuild = () => phone.evaluate(() => {
    history.replaceState(history.state, '', '#session=s_build')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  writeFileSync(join(docsSite, 'guide.txt'), 'Updated guide')
  for (const screen of ['Chat', 'Changes', 'Files']) {
    await phone.getByRole('button', { name: 'New session' }).click()
    await draft.fill('Another draft')
    await notifyBuild()
    await asked.waitFor()
    await phone.locator('.phone-session', { hasText: 'Docs renamed' }).click()
    await phone.locator('.phone-chat').waitFor()
    if (screen !== 'Chat') {
      await phone.locator(screen === 'Changes' ? '.phone-changes' : '.phone-files-line').click()
      await phone.getByRole('dialog', { name: screen }).waitFor()
    }
    await notifyBuild()
    // Wait for Back to settle: the list can briefly appear before the wrong page returns.
    const visible = await until(async () => await phone.evaluate(() => history.state?.turns) && await asked.isVisible())
    check(`a second approval note over ${screen} shows the request above the draft`, visible)
    if (!visible) throw new Error('The approval was hidden after opening ' + screen)
    await phone.getByRole('button', { name: 'New session' }).click()
    check(`one press returns to the draft after a note over ${screen}`, await until(async () => await draft.isVisible() && await draft.inputValue() === 'Another draft'))
    await phone.locator('.phone-back').click()
  }
  check('Your turn on the phone names the same agent', await until(async () => (await asked.locator('.prompt-source').allTextContents()).join() === 'Notes helper'))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-5-phone-your-turn.png'), Buffer.from(png, 'base64'))
  }
  const readButton = turns.getByRole('button', { name: 'Mark as read' })
  check('a request cannot be marked as read', (await readButton.count()) === 0)
  check('nor does the computer take it from a phone', JSON.parse((await ask('/api/read', asJson({ session: build.id, since: JSON.parse((await ask('/api/sessions', withToken())).body).sessions.find((s) => s.id === build.id).since }))).body).ok === false)
  // The prompt goes before the list says the session works again: whatever the page says in between is written down.
  await turns.evaluate((list) => {
    window.saidWhileAnswering = []
    const note = () => {
      const said = list.querySelector('.turn-note')?.textContent
      if (said && window.saidWhileAnswering.at(-1) !== said) window.saidWhileAnswering.push(said)
    }
    new MutationObserver(note).observe(list, { childList: true, subtree: true, characterData: true })
  })
  await asked.getByRole('button', { name: 'Yes', exact: true }).click()
  // Allowed, the agent finishes its turn, unseen: it waits again, with the way to reply.
  const box = turns.getByRole('textbox', { name: 'Reply to Build' })
  const endShown = await until(async () => (await box.count()) === 1 && (await turns.locator('.turn-last').innerText().catch(() => '')).includes('Decision for queue.txt: allow'), 20_000)
  // When it fails, say what the page shows, what the computer answers for it, and what the agent wrote and when.
  const yourTurnFacts = async () => {
    const asked = await ask(`/api/last?session=${build.id}`, withToken()).then((r) => r.body.slice(-120), (e) => String(e))
    const row = JSON.parse((await ask('/api/sessions', withToken())).body).sessions.find((s) => s.id === build.id)
    const lines = readFileSync(join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`), 'utf8').trim().split('\n').slice(-6)
      .map((l) => { try { const o = JSON.parse(l); return `${o.timestamp ?? 'no time'} ${o.type} ${JSON.stringify(o.message?.content).slice(0, 60)}` } catch { return 'unreadable' } })
    const stops = readFileSync(join(claudeHome, 'stops.log'), 'utf8').trim().split('\n').slice(-3).map((l) => `${new Date(Number(l.split(' ')[0])).toISOString()} Stop`)
    return JSON.stringify({ shown: await turns.innerText().catch(() => 'no list'), asked, status: row?.status, since: row?.since && new Date(row.since).toISOString(), lines, stops })
  }
  check('then, its turn ended, with the end of its answer and a box to reply in', endShown, endShown ? '' : await yourTurnFacts().catch((e) => `facts failed: ${e}`))
  const saidMeanwhile = await phone.evaluate(() => window.saidWhileAnswering.join(' | '))
  check('answered on the phone, it is not told to answer on the computer', !saidMeanwhile.includes('on the computer'), saidMeanwhile)
  await box.fill('thank you')
  await phone.locator('.phone-turns .turn-write button').click()
  check('a reply written there reaches the agent', await until(async () => {
    const res = await ask(`/api/last?session=${build.id}`, withToken())
    return res.body.includes('Echo: thank you')
  }, 20_000))
  // Its turn ended again: marked as read without opening it, with a reply begun.
  check('its turn ended again, it waits again and can be marked as read', await until(async () => (await readButton.count()) === 1 && (await turns.locator('.turn-last').innerText()).includes('Echo: thank you'), 20_000))
  await box.fill('for later')
  const computerUnread = page.locator('.sidebar .session.unread', { hasText: 'Build' })
  const unreadBefore = await computerUnread.count()
  await phone.waitForTimeout(600)
  await readButton.click()
  check('marked as read, it leaves the list, and no chat opens', await until(async () => (await turns.count()) === 0) && (await phone.locator('.phone-chat').count()) === 0)
  check('marking the last turn as read clears the icon', await until(async () => (await badge()) === 'clear'))
  check('it is read on the computer too', unreadBefore === 1 && await until(async () => (await computerUnread.count()) === 0), String(unreadBefore))
  await page.evaluate((id) => window.oyakata.setUnread(id, true), build.id)
  check('marked as unread on the computer, it is back with the reply begun', await until(async () => (await box.inputValue({ timeout: 500 })) === 'for later') && await readButton.isEnabled())
  // Looked at on the computer, its note goes from the phone.
  await phone.evaluate(() => window.notesShown.push({ data: { session: 's_build', shownAt: 1 }, close() { window.notesShown = window.notesShown.filter((n) => n !== this) } }))
  await page.locator('.sidebar .session', { hasText: 'Build' }).first().click()
  check('looked at on the computer, its note goes from the phone', await until(async () => !(await notesShown()).includes('s_build')), await notesShown())

  // An item's question, asked by a session, waits in "Your turn" on the phone too, and is answered there.
  const whereFile = join(userData, 'claude-home', `where-${build.id}.json`)
  check('the session can use the app’s command', await until(async () => existsSync(whereFile), 20_000))
  const where = JSON.parse(readFileSync(whereFile, 'utf8'))
  const asBuild = async (...args) => (await fetch(where.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: where.session, args }) })).json()
  await asBuild('item', 'add', 'Release 2.0')
  const askedItem = await asBuild('item', 'ask', '1', 'Ship it tonight?', '--choice', 'Tonight', '--choice', 'Tomorrow', '--recommend', '2', '--detail', 'All checks passed.')
  check('an item asks the person', askedItem.ok, askedItem.message)
  const itemRow = turns.locator('li', { hasText: 'Release 2.0' })
  check('its question is in "Your turn" on the phone, with its choices', await until(async () => (await itemRow.locator('.item-question').innerText().catch(() => '')) === 'Ship it tonight?' &&
    (await itemRow.locator('.item-choices button').allInnerTexts()).join('|') === 'Tonight|Tomorrow · Recommended', 20_000), await turns.innerText().catch(() => 'no list'))
  check('the icon includes item questions', await until(async () => (await badge()) === Number(await turns.locator('.turn-count').innerText())))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-6-phone-item-question.png'), Buffer.from(png, 'base64'))
  }
  // Open: the conversation on the phone, with the question quoted in the box, as on the computer.
  await itemRow.getByRole('button', { name: 'Open', exact: true }).click()
  const phoneBand = phone.locator('.phone-chat .composer-reply')
  check('a question’s Open shows the chat on the phone, the question quoted', await until(async () => (await phoneBand.count()) === 1 && (await phoneBand.locator('b').innerText()) === 'Replying to a question' &&
    (await phoneBand.locator('.composer-reply-words').getAttribute('title')) === '#1 Release 2.0\nShip it tonight?', 20_000), await phone.locator('.phone-chat').innerText().catch(() => 'no chat'))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-6-phone-item-open.png'), Buffer.from(png, 'base64'))
  }
  await phoneBand.locator('button').click()
  await phone.locator('.phone-back').click()
  check('(back in the list)', await until(async () => (await itemRow.count()) === 1))
  // Its note tapped while another chat is open: the chat closes, and the question is shown in "Your turn".
  await phone.evaluate(() => (location.hash = 'session=s_docs'))
  check('(another chat open)', await until(async () => (await phone.locator('.phone-chat-title').innerText().catch(() => '')) === 'Docs renamed'))
  await phone.evaluate(() => (location.hash = 'item=1'))
  check('a note of the question tapped then shows it in "Your turn", the chat closed', await until(async () => (await phone.locator('.phone-chat').count()) === 0 &&
    (await turns.locator('li.open', { hasText: 'Release 2.0' }).count()) === 1) && !(await phone.evaluate(() => location.hash)).includes('item'))
  const itemsFile = () => JSON.parse(readFileSync(join(userData, 'items.json'), 'utf8')).items
  const firstAskAt = itemsFile()[0]?.ask?.at
  await itemRow.locator('.item-choices button', { hasText: 'Tomorrow' }).click()
  check('a choice tapped there reaches the session that asked', await until(async () => (await ask(`/api/last?session=${build.id}`, withToken())).body.includes('Tomorrow'), 20_000))
  const itemsKept = () => JSON.parse(readFileSync(join(userData, 'items.json'), 'utf8')).items
  check('and is kept on the item, which is in progress again', await until(async () => itemsKept()[0]?.answer?.text === 'Tomorrow' && itemsKept()[0]?.state === 'active' && JSON.stringify(itemsKept()[0]?.log).includes('The answer was sent')))
  check('and the question leaves "Your turn" on the phone', await until(async () => (await turns.locator('li', { hasText: 'Release 2.0' }).count()) === 0))
  const again = JSON.parse((await ask('/api/item-answer', asJson({ n: 1, answer: { choice: 0 } }))).body)
  check('a second answer to it is refused, saying so', again.ok === false && /answered or taken back already/.test(again.error), JSON.stringify(again))
  // Asked again: an answer chosen on the page as it showed the earlier question does not go to the new one.
  await new Promise((r) => setTimeout(r, 20))
  check('the item asks again', (await asBuild('item', 'ask', '1', 'Which branch?', '--choice', 'main', '--choice', 'next')).ok)
  const stale = JSON.parse((await ask('/api/item-answer', asJson({ n: 1, answer: { choice: 0 }, at: firstAskAt }))).body)
  check('an answer to the earlier question is refused for the new one', typeof firstAskAt === 'number' && stale.ok === false && itemsFile()[0]?.ask?.question === 'Which branch?' && !itemsFile()[0]?.answer?.text?.includes('main'), JSON.stringify(stale))
  // The session that asked has ended since: it is started to take the answer, and what is told is whether it went.
  const statusOf = async () => JSON.parse((await ask('/api/sessions', withToken())).body).sessions.find((s) => s.id === build.id)?.status
  const endBuild = async () => {
    await ask('/api/act', asJson({ session: build.id, act: { kind: 'message', text: 'quit' } }))
    return until(async () => (await statusOf()) === 'exited', 20_000)
  }
  check('(the session that asked ends)', await endBuild(), String(await statusOf()))
  const branchRow = turns.locator('li', { hasText: 'Release 2.0' })
  await until(async () => (await branchRow.locator('.item-question').innerText().catch(() => '')) === 'Which branch?', 20_000)
  if (!(await branchRow.locator('.item-choices').count())) await branchRow.locator('.turn-pick').click()
  // The connection goes while it starts, as when the phone's screen goes off: the computer has the answer, the phone hears nothing.
  let cut = 0
  await phone.route('**/api/item-answer', async (route) => {
    if (cut++) return route.continue()
    void ask('/api/item-answer', { method: 'POST', headers: { authorization: route.request().headers().authorization, 'content-type': 'application/json' }, body: route.request().postData() })
    await new Promise((r) => setTimeout(r, 1000))
    await route.abort()
  })
  await branchRow.locator('.item-choices button', { hasText: 'next' }).click()
  const logOf = () => JSON.stringify(itemsFile()[0]?.log ?? [])
  check('answered while it was not running, it is started and the answer reaches it', await until(async () => (await ask(`/api/last?session=${build.id}`, withToken())).body.includes('next'), 60_000))
  check('the item says it was started to take it, then that it was sent', await until(async () => /started to take the answer.*The answer was sent/.test(logOf()), 20_000), logOf())
  check('and the question leaves "Your turn" on the phone once it went, though the connection was lost meanwhile', await until(async () => (await branchRow.count()) === 0, 20_000), await turns.innerText().catch(() => 'no list'))
  check('asked again, the computer gave the answer once', cut === 2 && (logOf().match(/The answer was sent/g) ?? []).length === 2, `${cut} ${logOf()}`)
  await phone.unroute('**/api/item-answer')
  // Once more, the session failing to start: the phone keeps the question, saying the answer did not go.
  check('the item asks once more', (await asBuild('item', 'ask', '1', 'Which tag?', '--choice', 'v2', '--choice', 'v2.0')).ok)
  writeFileSync(join(claudeHome, 'fail-to-start'), '')
  check('(the session that asked ends again)', await endBuild(), String(await statusOf()))
  const tagRow = turns.locator('li', { hasText: 'Release 2.0' })
  await until(async () => (await tagRow.locator('.item-question').innerText().catch(() => '')) === 'Which tag?', 20_000)
  if (!(await tagRow.locator('.item-choices').count())) await tagRow.locator('.turn-pick').click()
  await tagRow.locator('.item-choices button', { hasText: 'v2.0' }).click()
  check('when the started session cannot take it, the phone keeps the question and says the answer did not go', await until(async () => /could not be reached/.test(await tagRow.locator('.item-note.error').innerText().catch(() => '')), 120_000), await turns.innerText().catch(() => 'no list'))
  const lastTwo = () => (itemsFile()[0]?.log ?? []).slice(-2).map((e) => e.what).join(' | ')
  check('and the item says it was started to take it, then that it could not be sent', /started to take the answer \| The answer could not be sent/.test(lastTwo()), lastTwo())
  rmSync(join(claudeHome, 'fail-to-start'))

  // An item a bot did for the person shows in "Your turn" on the phone once done, and is marked read there.
  const helper = (await page.evaluate(() => window.oyakata.createBot({ name: 'Helper', role: '', projects: [], vendor: 'claude' }))).bot
  const helperRow = page.locator('.side-section.bots button.workbench.bot', { hasText: 'Helper' })
  await until(async () => (await helperRow.count()) === 1)
  await helperRow.click()
  const helperWhere = join(claudeHome, `where-${helper.homeSessionId}.json`)
  check('a bot’s conversation with the person can use the app’s command', await until(async () => existsSync(helperWhere), 30_000))
  const hw = JSON.parse(readFileSync(helperWhere, 'utf8'))
  const asHelper = async (...args) => (await fetch(hw.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: hw.session, args }) })).json()
  const summaryN = Number((await asHelper('item', 'add', 'Weekly summary')).message?.match(/item (\d+)/)?.[1])
  const summary = () => itemsFile().find((i) => i.n === summaryN)
  // A note of it tapped before the list has it: it is put in front once the list does.
  await phone.evaluate((n) => (location.hash = `item=${n}`), summaryN)
  await new Promise((r) => setTimeout(r, 500))
  const longResult = 'Sent to the team, with the numbers for each project and what changed since last week. ' + 'The rest is in the shared notes.'
  check('it adds an item asked for there, and marks it done', (await asHelper('item', 'done', String(summaryN), '--result', longResult)).ok && summary()?.doneUnseen === true, JSON.stringify(summary()))
  const doneRow = turns.locator('li', { hasText: 'Weekly summary' })
  check('done, it is in "Your turn" on the phone, in front as its note was tapped', await until(async () => (await doneRow.locator('.turn-meta').innerText().catch(() => '')).includes('Done') && (await doneRow.getAttribute('class')) === 'open', 20_000), await turns.innerText().catch(() => 'no list'))
  check('the icon counts it', await until(async () => (await badge()) === Number(await turns.locator('.turn-count').innerText())))
  const listed = JSON.parse((await ask('/api/sessions', withToken())).body)
  check('the list carries the start of how it ended only', listed.done?.[0]?.cut === true && [...listed.done[0].result].length === 100 && listed.done[0].result.endsWith('…'), JSON.stringify(listed.done))
  check('opened, it shows how it ended in full', await until(async () => (await doneRow.locator('.turn-done').innerText().catch(() => '')) === longResult), await doneRow.innerText().catch(() => 'no row'))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-7-phone-item-done.png'), Buffer.from(png, 'base64'))
  }
  // Done again while its row is open: the newer ending is the one open, and the older one is not read for it.
  const firstEnding = summary().closedAt
  await asHelper('item', 'set', String(summaryN), '--active')
  await asHelper('item', 'done', String(summaryN), '--result', 'Sent again, with the late numbers.')
  check('done again while open, its newer ending is the one open', await until(async () => (await doneRow.getAttribute('class')) === 'open' && (await doneRow.locator('.turn-done').innerText().catch(() => '')) === 'Sent again, with the late numbers.', 20_000), await doneRow.innerText().catch(() => 'no row'))
  const olderRead = JSON.parse((await ask('/api/item-done', asJson({ n: summaryN, at: firstEnding }))).body)
  check('its older ending is not read for it', olderRead.ok === false, JSON.stringify(olderRead))
  await new Promise((r) => setTimeout(r, 600))
  const olderEnding = JSON.parse((await ask('/api/item-seen', asJson({ n: summaryN, at: summary().closedAt - 1 }))).body)
  check('marked read for an ending other than the one shown, it stays unseen', olderEnding.ok === false && summary()?.doneUnseen === true, JSON.stringify(olderEnding))
  // Marked read right after the screenshot and while other rows may move: it goes.
  await doneRow.getByRole('button', { name: 'Mark as read' }).click()
  check('marked read on the phone, it leaves "Your turn" and is seen on the computer', await until(async () => (await doneRow.count()) === 0 && !summary()?.doneUnseen), (await doneRow.innerText({ timeout: 500 }).catch(() => 'no row')) + ' ' + JSON.stringify(summary()?.log.slice(-2)))
  // Another, its note shown on the phone, marked read on the computer: its note goes.
  const notesN = Number((await asHelper('item', 'add', 'Tidy the notes')).message?.match(/item (\d+)/)?.[1])
  await asHelper('item', 'done', String(notesN), '--result', 'Tidied')
  await until(async () => (await turns.locator('li', { hasText: 'Tidy the notes' }).count()) === 1, 20_000)
  await phone.evaluate((n) => window.notesShown.push({ data: { item: n, shownAt: 1 }, close() { window.notesShown = window.notesShown.filter((x) => x !== this) } }), notesN)
  const tidy = itemsFile().find((i) => i.n === notesN)
  await page.evaluate(([n, at]) => window.oyakata.itemSeen(n, at), [notesN, tidy.closedAt])
  // Past the items a phone is sent in full: its note opens it, and is not taken away.
  const past = []
  for (let i = 0; i <= 100; i++) {
    const n = Number((await asHelper('item', 'add', `Batch ${i}`)).message?.match(/item (\d+)/)?.[1])
    await asHelper('item', 'done', String(n), '--result', `Batch ${i} is done`)
    past.push(n)
  }
  const lastN = past.at(-1)
  await until(async () => JSON.parse((await ask('/api/sessions', withToken())).body).doneRest?.some((r) => r.n === lastN), 20_000)
  await phone.evaluate((n) => window.notesShown.push({ data: { item: n, shownAt: 1 }, close() { window.notesShown = window.notesShown.filter((x) => x !== this) } }), lastN)
  await phone.evaluate((n) => (location.hash = `item=${n}`), lastN)
  const lastRow = turns.locator('li', { hasText: 'Batch 100' })
  check('one past those sent in full opens from its note, saying how it ended', await until(async () => (await lastRow.getAttribute('class').catch(() => '')) === 'open' && (await lastRow.locator('.turn-done').innerText().catch(() => '')) === 'Batch 100 is done', 20_000), await turns.innerText().catch(() => 'no list'))
  check('and its note stays', await phone.evaluate((n) => window.notesShown.some((x) => x.data.item === n), lastN))
  // Marked read, then done again with another ending, its new note opens the new ending, marked read in turn.
  await new Promise((r) => setTimeout(r, 600))
  await lastRow.getByRole('button', { name: 'Mark as read' }).click()
  await until(async () => !itemsFile().find((i) => i.n === lastN)?.doneUnseen)
  await asHelper('item', 'set', String(lastN), '--active')
  await asHelper('item', 'done', String(lastN), '--result', 'Batch 100 is done again')
  await until(async () => JSON.parse((await ask('/api/sessions', withToken())).body).doneRest?.some((r) => r.n === lastN), 20_000)
  await phone.evaluate((n) => (location.hash = `item=${n}`), lastN)
  check('done again, its new note opens its new ending', await until(async () => (await lastRow.getAttribute('class').catch(() => '')) === 'open' && (await lastRow.locator('.turn-done').innerText().catch(() => '')) === 'Batch 100 is done again', 20_000), await lastRow.innerText().catch(() => 'no row'))
  await new Promise((r) => setTimeout(r, 600))
  await lastRow.getByRole('button', { name: 'Mark as read' }).click()
  check('and is marked read', await until(async () => !itemsFile().find((i) => i.n === lastN)?.doneUnseen), JSON.stringify(itemsFile().find((i) => i.n === lastN)?.log.slice(-2)))
  // The same with the computer's answer to "Mark as read" late: what was opened meanwhile stays open.
  const lastIs = async (result) => (await lastRow.getAttribute('class').catch(() => '')) === 'open' && (await lastRow.locator('.turn-done').innerText().catch(() => '')) === result
  const lastDone = async (result) => {
    await asHelper('item', 'set', String(lastN), '--active')
    await asHelper('item', 'done', String(lastN), '--result', result)
  }
  await phone.evaluate(() => {
    const real = window.fetch
    const gate = () => { let open; const p = new Promise((r) => (open = r)); return { p, open } }
    window.seenGates = { send: null, answer: null, gate }
    window.fetch = async (url, init) => {
      if (!String(url).includes('/api/item-seen')) return real(url, init)
      const { send, answer } = window.seenGates
      await send?.p
      const res = await real(url, init)
      await answer?.p
      window.seenAnswered = (window.seenAnswered ?? 0) + 1
      return res
    }
    window.seenGates.answer = gate()
  })
  await lastDone('Batch 100, third time')
  await phone.evaluate((n) => (location.hash = `item=${n}`), lastN)
  await until(() => lastIs('Batch 100, third time'), 20_000)
  await new Promise((r) => setTimeout(r, 600))
  await lastRow.getByRole('button', { name: 'Mark as read' }).click()
  await until(async () => !itemsFile().find((i) => i.n === lastN)?.doneUnseen)
  await lastDone('Batch 100, fourth time')
  await phone.evaluate((n) => (location.hash = `item=${n}`), lastN)
  check('with the answer to "Mark as read" late, the note of a newer ending opens it', await until(() => lastIs('Batch 100, fourth time'), 20_000), await lastRow.innerText().catch(() => 'no row'))
  await phone.evaluate(() => window.seenGates.answer.open())
  await until(() => phone.evaluate(() => window.seenAnswered === 1))
  await new Promise((r) => setTimeout(r, 700))
  check('and the answer does not close it', await lastIs('Batch 100, fourth time'), await lastRow.innerText().catch(() => 'no row'))
  // The note tapped while the list still has the ending just read: the newer one opens once the list has it.
  await phone.evaluate(() => Object.assign(window.seenGates, { send: window.seenGates.gate(), answer: null }))
  await lastRow.getByRole('button', { name: 'Mark as read' }).click()
  await phone.evaluate((n) => (location.hash = `item=${n}`), lastN)
  await until(() => phone.evaluate(() => location.hash === ''))
  await new Promise((r) => setTimeout(r, 300))
  await phone.evaluate(() => window.seenGates.send.open())
  await until(() => phone.evaluate(() => window.seenAnswered === 2))
  check('marked read, its row goes though its note was tapped', await until(async () => (await lastRow.count()) === 0), await lastRow.innerText({ timeout: 500 }).catch(() => 'no row'))
  await lastDone('Batch 100, fifth time')
  check('a note tapped before the list has its newer ending opens that once it comes', await until(() => lastIs('Batch 100, fifth time'), 20_000), await lastRow.innerText().catch(() => 'no row'))
  check('marked read on the computer, its note on the phone goes', await until(async () => !(await phone.evaluate((n) => window.notesShown.some((x) => x.data.item === n), notesN)), 20_000))

  // Removed on the computer, the phone is let in no more, and keeps nothing of the computer's sessions.
  await phone.evaluate(() => {
    for (const key of ['oyakata.sentCards', 'oyakata.cutReplies', 'oyakata.chatDrafts']) localStorage.setItem(key, JSON.stringify({ s_left: [{ text: 'Words left' }] }))
    localStorage.setItem('oyakata.diffView', '{"wrap":false}')
  })
  await page.getByRole('button', { name: 'Settings' }).click()
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await modal.locator('.mobile-devices li').getByRole('button', { name: 'Remove' }).click()
  check('a phone removed is let in no more', await until(async () => (await ask('/api/sessions', withToken())).status === 401))
  check('the chat it was following ends', await until(async () => chatEnded))
  check('and says it is not paired', await until(async () => (await phone.locator('.phone-note').innerText()).includes('not paired'), 20_000))
  const left = await phone.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('oyakata')))
  check('nothing of the sessions is left on the phone, and how diffs are shown is', left.includes('oyakata.diffView') && !left.some((k) => /seen|sentCards|cutReplies|chatDrafts|token|comments|messages/.test(k)), left.join())

  // Closed again: nothing answers.
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).uncheck()
  check('closed, nothing answers on its port', await until(async () => (await ask('/')).status === 0))
} finally {
  await app.close().catch(() => {})
  pushService.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
