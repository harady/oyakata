// End-to-end check of an agent asking for a secret in a chat: the request shows a card in the chat,
// the session is marked as waiting for the person, what is typed goes to a file only the person can
// read and the agent is told its path alone, and the value is in no conversation record or saved
// state. Declining answers "do not ask again" and clears the mark. Hidden like layout.e2e.mjs.
//
// No real agent is started: a Claude Code stand-in writes down how it was started (its arguments,
// its --mcp-config file and the address it was given for `oyakata`), and the check makes the call
// the agent's tool would make.
//
//   pnpm build && node e2e/secret-card.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const conversation = '22222222-3333-4444-8555-666666666666'
const SECRET = 'sk-test-9f8e7d6c5b4a-never-in-the-chat'

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const log = join(userData, 'started.json')
const config = join(userData, 'claude-config')
const folder = join(config, 'projects', 'work')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, `${conversation}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: 'Earlier question' } }) + '\n')

const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const at = args.indexOf('--mcp-config')
writeFileSync(${JSON.stringify(log)}, JSON.stringify({
  args,
  url: process.env.OYAKATA_CLI_URL,
  session: process.env.OYAKATA_SESSION_ID,
  mcp: at >= 0 ? JSON.parse(readFileSync(args[at + 1].replace(/^["']|["']$/g, ''), 'utf8')) : null,
  settings: args.includes('--settings') ? readFileSync(args[args.indexOf('--settings') + 1].replace(/^["']|["']$/g, ''), 'utf8') : null,
}))
process.stdin.resume()
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
  { mode: 0o755 },
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: 'claude' } },
  }),
)

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: {
    ...process.env,
    CLAUDE_CONFIG_DIR: config,
    [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''),
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_KEEP_SESSIONS: '0',
  },
})

/** Every file under `dir`, but those under `skip`. */
const files = (dir, skip) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (skip && p.startsWith(skip)) return []
    if (e.isDirectory()) return files(p, skip)
    return [p]
  })

try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  check('Claude Code is started', await until(() => existsSync(log), 30000))
  const started = JSON.parse(readFileSync(log, 'utf8'))
  check('it is given the tool through --mcp-config', started.args.includes('--mcp-config') && !!started.mcp?.mcpServers?.oyakata, JSON.stringify(started.args))
  check('and the tool does not replace the agent\'s own servers', !started.args.includes('--strict-mcp-config'))
  check('the tool is allowed in the session\'s own settings', String(started.settings).includes('mcp__oyakata__request_secret'), String(started.settings).slice(0, 200))

  // The call the agent's tool makes: it waits for the answer.
  const ask = (label, reason = 'To deploy the app') =>
    fetch(started.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: started.session, args: ['secret', 'request', `--label=${label}`, `--reason=${reason}`, '--url=https://example.com/keys'], cwd: work }),
    }).then((r) => r.json())

  const answer = ask('Deploy key')
  const card = page.locator('.secret-card')
  check('a card shows in the chat', await until(async () => card.isVisible(), 20000))
  const text = await card.innerText()
  check('it names what is asked and why', text.includes('Deploy key') && text.includes('To deploy the app') && text.includes('https://example.com/keys'), text)
  check('the words in the empty field can be read to their end', await card.locator('input').evaluate((el) => {
    const style = getComputedStyle(el)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    return pen.measureText(el.placeholder).width <= el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  }))
  check('the field hides what is typed', (await card.locator('input').getAttribute('type')) === 'password')
  check('the session is marked as waiting for the person', await until(async () => (await page.locator('.st-needs-approval').count()) > 0, 10000))
  mkdirSync(join(appDir, '..', '..', '.scratch', 'e2e'), { recursive: true })
  const shoot = async (name) => {
    const shot = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.invalidate()
      await new Promise((done) => setTimeout(done, 300))
      return (await contents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(appDir, '..', '..', '.scratch', 'e2e', name), Buffer.from(shot, 'base64'))
  }
  await shoot('secret-card-asking.png')

  await card.locator('input').fill(SECRET)
  await card.getByRole('button', { name: 'Save securely' }).click()
  const saved = await answer
  check('the agent is answered', saved.ok === true, JSON.stringify(saved))
  check('with a file path and not the value', !String(saved.message).includes(SECRET) && /[\\/]secrets[\\/]/.test(String(saved.message)), String(saved.message))
  const path = String(saved.message).match(/(?:[A-Za-z]:)?[^\s"'`]*[\\/]secrets[\\/][^\s"'`]+/)?.[0]?.replace(/[.,;:)]+$/, '')
  check('the file holds the value', !!path && existsSync(path) && readFileSync(path, 'utf8').trim() === SECRET, String(path))
  if (process.platform !== 'win32' && path) check('and only the person can read it', (statSync(path).mode & 0o077) === 0, (statSync(path).mode & 0o777).toString(8))
  check('the card is gone and the mark is back', await until(async () => !(await card.isVisible()) && (await page.locator('.st-needs-approval').count()) === 0, 10000))
  const keepOut = join(userData, 'secrets')
  const leaked = files(userData, keepOut).filter((f) => {
    try {
      return readFileSync(f, 'utf8').includes(SECRET)
    } catch {
      return false
    }
  })
  check('the value is in no record, state or log', leaked.length === 0, leaked.join(', '))
  check('and not on screen once given', !(await page.locator('body').innerText()).includes(SECRET))

  // Declining.
  const refused = ask('Another key')
  check('a second card shows', await until(async () => card.isVisible(), 20000))
  // "Your turn" shows the same card, and it is answered from there.
  await page.locator('.sidebar .side-turn').click()
  const box = page.getByRole('dialog', { name: 'Your turn' })
  check('"Your turn" shows the card, not a note to answer in a terminal',
    await until(async () => (await box.locator('.secret-card').isVisible()) && !(await box.innerText()).includes('terminal'), 10000), await box.innerText())
  await shoot('secret-card-your-turn.png')
  await box.locator('.secret-card').getByRole('button', { name: 'Decline' }).click()
  const declined = await refused
  await page.keyboard.press('Escape')
  check('declining tells the agent not to ask again', /not ask again/i.test(String(declined.message)), JSON.stringify(declined))
  check('and the card and the mark are gone', await until(async () => !(await card.isVisible()) && (await page.locator('.st-needs-approval').count()) === 0, 10000))

  // Long steps: one under another, and the field stays in view below them.
  const steps = Array.from({ length: 30 }, (_, i) => `${i + 1}. Step number ${i + 1}`).join('\n')
  const long = ask('A key with steps', steps)
  check('a card with long steps shows', await until(async () => card.isVisible(), 20000))
  const reason = card.locator('.secret-reason')
  check('each step is on a line of its own', (await reason.innerText()).includes('1. Step number 1\n2. Step number 2'), await reason.innerText())
  check('the steps scroll in their own space', await reason.evaluate((el) => el.scrollHeight > el.clientHeight))
  check('and the field stays in view', await card.locator('input').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return r.height > 0 && r.bottom <= window.innerHeight
  }))
  await shoot('secret-card-steps.png')
  await card.getByRole('button', { name: 'Decline' }).click()
  await long

  const coded = ask('Key\u200b one', 'Open \u202ethe page ⚠️')
  check('a card with such letters shows', await until(async () => card.isVisible(), 20000))
  const shown = await card.innerText()
  check('each is shown as its code, and emoji stay', shown.includes('Key<U+200B> one') && shown.includes('Open <U+202E>the page ⚠️'), shown)
  await card.getByRole('button', { name: 'Decline' }).click()
  await coded
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
