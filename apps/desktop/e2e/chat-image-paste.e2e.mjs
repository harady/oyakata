// End-to-end check of a message with an image sent from the chat to Claude Code in its terminal: the
// words and Enter wait until Claude Code has taken the image in, however long it reads it, so the
// image goes with its own message and not with the next one. A press on what is attached opens it.
// Hidden like layout.e2e.mjs.
//
// No real agent is started. The stand-in draws an input box as Claude Code does, and, as Claude Code
// 2.1.346 does with a large image, shows a pasted image path as "[Image #N]" only some time after the
// paste; a path of a file it cannot read as an image goes in as words at once.
//
//   pnpm build && node e2e/chat-image-paste.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const conversation = '22222222-3333-4444-8555-666666666666'
// How long the stand-in takes to read an image: more than the app used to wait before the words.
const READ_IMAGE_MS = 1500

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

const userData = tempFolder('chat-image-paste-')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const claudeConfig = join(userData, 'claude-config')
const projects = join(claudeConfig, 'projects', 'work')
mkdirSync(projects, { recursive: true })
writeFileSync(
  join(projects, `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u0', message: { role: 'user', content: 'Earlier question' } },
    { type: 'assistant', uuid: 'a0', message: { content: [{ type: 'text', text: 'Earlier answer' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.346 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
const rule = '─'.repeat(process.stdout.columns || 80)
let box = ''
let reading = 0
let images = 0
const draw = () => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hStand-in ready\r\n' + rule + '\r\n❯ ' +
  (box || '\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  ' + (reading ? 'Pasting…' : '[model]') + '\r\n')
process.stdin.setRawMode?.(true)
draw()
const settings = args[args.indexOf('--settings') + 1]
const hooks = settings ? JSON.parse(readFileSync(settings, 'utf8')).hooks : {}
const hook = async (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hook_event_name: name, session_id: ${JSON.stringify(conversation)} }) }).catch(() => {})
}
await hook('SessionStart')
await hook('Stop')
appendFileSync('ready', 'ready')
let input = ''
process.stdin.on('data', async (chunk) => {
  input += chunk.toString()
  for (;;) {
    const start = input.indexOf('\x1b[200~')
    const end = input.indexOf('\x1b[201~')
    if (start < 0 || end < start) break
    const paste = input.slice(start + 6, end)
    input = input.slice(0, start) + input.slice(end + 6)
    const file = paste.trim().replace(/^"|"$/g, '')
    const png = /\.png$/i.test(file) && existsSync(file) && readFileSync(file).subarray(0, 4).toString('hex') === '89504e47'
    if (png) {
      reading++
      setTimeout(() => {
        reading--
        box += '[Image #' + ++images + '] '
        draw()
      }, ${READ_IMAGE_MS})
    } else box += paste
    draw()
  }
  if (input.includes('\x1b[200~')) return
  const parts = input.replace(/\x1b\[[IO]/g, '').split('\r')
  input = ''
  const rest = parts.pop()
  let sent = 0
  for (const part of parts) {
    box += part
    if (!box.trim()) continue
    appendFileSync('submitted', box.trim() + '\n---\n')
    box = ''
    sent++
  }
  box += rest
  draw()
  for (; sent > 0; sent--) {
    await hook('UserPromptSubmit')
    await hook('Stop')
  }
})
`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_claude', vendor: 'claude', cwd: work, title: 'Images', createdAt: 1, view: 'chat', vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_claude' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: "node '" + script + "'" } },
  }),
)
const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_CLI_URL: '',
    OYAKATA_SESSION_ID: '',
    CLAUDE_CONFIG_DIR: claudeConfig,
  },
})
const submitted = () => {
  const file = join(work, 'submitted')
  return existsSync(file) ? readFileSync(file, 'utf8').split('---').map((m) => m.trim()).filter(Boolean) : []
}

try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  // A terminal behind the chat need not paint its rows. Wait for the stand-in's
  // startup hooks, before making the first paste.
  check('the stand-in reached its input loop', await until(() => existsSync(join(work, 'ready')), 30_000))
  const box = page.locator('.composer textarea')
  await box.waitFor({ timeout: 30_000 })
  const attach = (name, bytes) =>
    box.evaluate((el, [name, bytes]) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, [name, bytes])
  const attached = () => page.locator('.composer-attachments li').count()

  // An image Claude Code takes a while to read: the words go after it, and Enter after them.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
  await attach('shot.png', png)
  check('the image is in the message box', await until(async () => (await attached()) > 0))

  // A press on what is attached shows it: a picture in the image viewer, a text file in an editor tab.
  // A pasted picture is saved first, under a name of its own.
  await page.getByRole('button', { name: /^Open .*\.png$/ }).click()
  check('a press on an attached picture shows it', await until(async () => (await page.locator('.image-viewer-backdrop').count()) === 1))
  await page.keyboard.press('Escape')
  check('Escape closes it, and it stays attached', await until(async () => (await page.locator('.image-viewer-backdrop').count()) === 0) && (await attached()) === 1)
  const notes = join(work, 'notes.txt')
  writeFileSync(notes, 'Notes to read before sending\n')
  await page.evaluate((path) => window.dispatchEvent(new CustomEvent('oyakata:attach-to-chat', { detail: { sessionId: 's_claude', paths: [path] } })), notes)
  await page.getByRole('button', { name: 'Open notes.txt' }).click()
  check('a press on an attached file opens it in an editor tab', await until(async () => (await page.getByText('Notes to read before sending').count()) > 0))
  await page.locator('.pane .tab', { hasText: 'Images' }).click()
  check('the chat still holds both', await until(async () => (await attached()) === 2), String(await attached()))
  await page.getByRole('button', { name: 'Remove notes.txt' }).click()
  check('a file is taken out again', await until(async () => (await attached()) === 1))
  await box.fill('What is in this picture?')
  await box.press('Enter')
  check('the message reaches Claude Code', await until(() => submitted().length > 0, 20_000), JSON.stringify(submitted()))
  const first = submitted()[0] ?? ''
  check('as one message holding the image and the words', /\[Image #1\]/.test(first) && first.includes('What is in this picture?'), JSON.stringify(submitted()))
  await pause(READ_IMAGE_MS + 1000)
  check('nothing else goes with it', submitted().length === 1, JSON.stringify(submitted()))
  await box.fill('And what about this one?')
  await box.press('Enter')
  check('the next message goes on its own, without the image', await until(() => submitted().length === 2) && submitted()[1] === 'And what about this one?', JSON.stringify(submitted()))

  // A file Claude Code cannot read as an image: it keeps the path as words at once, and the message
  // goes as soon as that shows, without waiting for an image.
  await attach('broken.png', btoa('not an image'))
  check('a file that is not an image is in the message box', await until(async () => (await attached()) > 0))
  await box.fill('Can you open this file?')
  const sentAt = Date.now()
  await box.press('Enter')
  check('a path kept as words goes with its message', await until(() => submitted().length === 3, 10_000) && /\.png/.test(submitted()[2]) && !submitted()[2].includes('[Image #') && submitted()[2].endsWith('Can you open this file?'), JSON.stringify(submitted()))
  check('without waiting long for it', Date.now() - sentAt < 5_000, `${Date.now() - sentAt}ms`)

  // A message that could not go comes back into the box, also when its chat was left and shown again meanwhile.
  await attach('slow.png', png)
  check('another image is in the message box', await until(async () => (await attached()) > 0))
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('draft-attachments:prepare')
    ipcMain.handle('draft-attachments:prepare', () => new Promise((done) => setTimeout(() => done(null), 4000)))
  })
  const sentBefore = submitted().length
  // The file opened beside the chat: brought into the chat's pane, its tab hides the chat.
  if (await page.locator('.pane').count() > 1) {
    await page.locator('.pane .tab', { hasText: 'notes.txt' }).dragTo(page.locator('.pane .tab', { hasText: 'Images' }))
    await until(async () => (await page.locator('.pane').count()) === 1)
    await page.locator('.pane .tab', { hasText: 'Images' }).click()
    await box.waitFor()
  }
  await box.fill('Does this one come back?')
  await box.press('Enter')
  check('the box is empty as the message goes', await until(async () => (await box.inputValue()) === ''))
  await page.locator('.pane .tab', { hasText: 'notes.txt' }).click()
  check('another tab is shown', await until(async () => (await box.count()) === 0))
  await page.locator('.pane .tab', { hasText: 'Images' }).click()
  await box.waitFor()
  check('the chat is shown again before the message comes back', (await box.inputValue()) === '')
  check('the message that could not go is back in the box', await until(async () => (await box.inputValue()) === 'Does this one come back?', 8_000), JSON.stringify(await box.inputValue()))
  check('and was not sent', submitted().length === sentBefore, JSON.stringify(submitted()))
  for (const button of await page.locator('.composer').getByRole('button', { name: /^Remove / }).all()) await button.click()
  check('its image can be taken out again', await until(async () => (await attached()) === 0))

  // Sent while its image is still being saved, and the image cannot be: the message stays in the box.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('draft-attachments:add')
    ipcMain.handle('draft-attachments:add', () => new Promise((done) => setTimeout(() => done(null), 1500)))
  })
  const soFar = submitted().length
  await box.fill('What is wrong here?')
  await attach('lost.png', png)
  await box.press('Enter')
  check('a file that cannot be saved is said to be left out', await until(async () => (await page.getByText('Some draft attachments could not be saved or removed.').count()) === 1))
  await pause(2000)
  check('the message sent with it does not go without it', submitted().length === soFar && (await box.inputValue()) === 'What is wrong here?', JSON.stringify([submitted().slice(soFar), await box.inputValue()]))
  await box.press('Enter')
  check('sent again, it goes as it is', await until(() => submitted().length === soFar + 1) && submitted().at(-1) === 'What is wrong here?', JSON.stringify(submitted()))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
