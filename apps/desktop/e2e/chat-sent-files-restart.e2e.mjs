// End-to-end check of files sent with a message that the agent had not read when the app closed: after a restart the
// message shows as not delivered, and goes back into the box with its files; one of a picture alone is shown too; a
// file that is gone by then is said, not attached. Hidden like layout.e2e.mjs.
//
// No real agent is started: the Claude Code stand-in logs what it is given and writes none of it into the conversation.
//
//   pnpm build && node e2e/chat-sent-files-restart.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const conversation = '11111111-2222-4333-8444-555555555555'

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
const note = join(work, 'note.txt')
writeFileSync(note, 'hello')
const picture = join(work, 'dot.png')
writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
const log = join(userData, 'received.log')
const env = { CLAUDE_CONFIG_DIR: join(userData, 'claude-config') }
const folder = join(env.CLAUDE_CONFIG_DIR, 'projects', 'work')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, `${conversation}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: 'Earlier' } }) + '\n')
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'user') appendFileSync(${JSON.stringify(log)}, JSON.stringify(m.message.content).slice(0, 2000) + '\\n')
  }
})
setInterval(() => {}, 1000)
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
const start = async () => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: { ...process.env, ...env, [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  await page.clock.install()
  return { app, page }
}
const received = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0)
const chips = (page) => page.locator('.composer-attachments > li')
const attach = async (page, paths) => {
  await page.evaluate((p) => window.dispatchEvent(new CustomEvent('oyakata:attach-to-chat', { detail: { sessionId: 's_chat', paths: p } })), paths)
  await until(async () => (await chips(page).count()) === paths.length)
}
const send = async (page, words, n) => {
  const box = page.locator('.composer textarea')
  await box.fill(words)
  await box.press('Enter')
  return until(async () => received() === n && (await chips(page).count()) === 0)
}

let { app, page } = await start()
try {
  await attach(page, [note, picture])
  check('a message with two files reaches the agent', await send(page, 'look at these two', 1))
  await attach(page, [picture])
  check('so does a picture alone', await send(page, '', 2))
  check('both wait above the box', await until(async () => (await page.locator('.chat-sent-card').count()) === 2))
} finally {
  await closeApp(app)
}

;({ app, page } = await start())
try {
  const cards = page.locator('.chat-sent-card')
  const words = cards.filter({ hasText: 'look at these two' })
  const alone = cards.filter({ hasNotText: 'look at these two' })
  const shown = await until(async () => {
    await page.clock.fastForward(2_000)
    return (await cards.count()) === 2 && (await words.innerText()).includes('Not delivered?') && (await alone.innerText()).includes('Not delivered?')
  }, 30000)
  check('after a restart, both show as not delivered, the picture alone too', shown, JSON.stringify(await cards.allInnerTexts()))
  await words.getByRole('button', { name: 'Put back in the box' }).click()
  check('put back, the words are in the box', (await page.locator('.composer textarea').inputValue()) === 'look at these two')
  check('with both files', await until(async () => (await chips(page).count()) === 2), `${await chips(page).count()} attached`)
  for (const remove of (await page.locator('.attachment-remove').all()).reverse()) await remove.click()
  await page.locator('.composer textarea').fill('')
  await until(async () => (await chips(page).count()) === 0)
  await alone.getByRole('button', { name: 'Put back in the box' }).click()
  check('the picture alone goes back too', await until(async () => (await chips(page).count()) === 1), `${await chips(page).count()} attached`)
  for (const remove of await page.locator('.attachment-remove').all()) await remove.click()
  await until(async () => (await chips(page).count()) === 0)
  check('nothing was sent again', received() === 2, `${received()}`)
  // One more, whose file is gone before the next start.
  await attach(page, [note])
  check('a third message reaches the agent', await send(page, 'and the note', 3))
} finally {
  await closeApp(app)
}
rmSync(note)

;({ app, page } = await start())
try {
  const lost = page.locator('.chat-sent-card', { hasText: 'and the note' })
  await until(async () => {
    await page.clock.fastForward(2_000)
    return (await lost.innerText()).includes('Not delivered?')
  }, 30000)
  await lost.getByRole('button', { name: 'Put back in the box' }).click()
  check('a file that is gone is said, not attached', await until(async () => (await page.locator('.composer').getByText('Some draft attachments could not be saved or removed.').count()) === 1 && (await chips(page).count()) === 0), `${await chips(page).count()} attached`)
  // Only what is put back is looked for: a file added by its path otherwise shows as before.
  await attach(page, [join(work, 'elsewhere.bin')])
  check('another file added by its path shows as before', (await chips(page).count()) === 1, `${await chips(page).count()} attached`)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
