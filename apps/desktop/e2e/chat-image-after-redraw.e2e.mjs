// End-to-end check of an image sent from the chat to Claude Code once its terminal has been drawn
// again (the app restarted, or a view let go and made again) from the end of a long output. Claude
// Code turns bracketed paste on once, as it starts: drawn from an end that no longer holds that
// switch, the terminal pasted the image path as typed words, which Claude Code keeps as words, and
// the message reached it as a path instead of an image. Hidden like layout.e2e.mjs.
//
// No real agent is started. The stand-in turns bracketed paste on only as it starts, prints more
// than the app keeps of a terminal's output, and, as Claude Code does, takes a path pasted on its
// own in a bracketed paste in as an image, and a path typed as words.
//
//   pnpm build && node e2e/chat-image-after-redraw.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const conversation = '33333333-4444-4555-8666-777777777777'
// More than the app keeps of a terminal's output to draw it again (1 MiB).
const PRINTED_CHARS = 1.5 * 1024 * 1024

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

const userData = tempFolder('chat-image-after-redraw-')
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
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.346 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
const rule = '─'.repeat(process.stdout.columns || 80)
let box = ''
let images = 0
const draw = () => process.stdout.write('\x1b[2J\x1b[HStand-in ready\r\n' + rule + '\r\n❯ ' +
  (box || '\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  [model]\r\n')
process.stdin.setRawMode?.(true)
// Bracketed paste is turned on once, as Claude Code does as it starts.
process.stdout.write('\x1b[?2004h')
// A long session: much more output than is kept to draw the terminal again.
let printed = 0
for (let i = 0; printed < ${PRINTED_CHARS}; i++) {
  const line = '\x1b[2K\x1b[38;5;' + (i % 200) + 'm│ busy output, line ' + i + ' of a long session\x1b[0m\r\n'
  process.stdout.write(line)
  printed += line.length
}
draw()
writeFileSync('printed', String(printed))
const settings = args[args.indexOf('--settings') + 1]
const hooks = settings ? JSON.parse(readFileSync(settings, 'utf8')).hooks : {}
const hook = async (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hook_event_name: name, session_id: ${JSON.stringify(conversation)} }) }).catch(() => {})
}
await hook('SessionStart')
await hook('Stop')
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
    box += png ? '[Image #' + ++images + '] ' : paste
    draw()
  }
  if (input.includes('\x1b[200~')) return
  // Typed, not pasted: a path stays as words.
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
    sessions: [{ id: 's_claude', vendor: 'claude', cwd: work, title: 'Long session', createdAt: 1, view: 'chat', vendorSessionId: conversation }],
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
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('.xterm-rows')].some((rows) => rows.textContent.includes('Stand-in ready')))

try {
  let page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  check('the stand-in prints more than is kept of its output', await until(() => existsSync(join(work, 'printed')), 30_000))
  check('and its screen is drawn', await until(() => shown(page), 30_000))

  // The page is made again, as when the app starts again: its terminal is drawn from the end of
  // the output the app kept, which no longer holds the switch to bracketed paste.
  await page.reload()
  page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  check('the terminal is drawn again', await until(() => shown(page), 30_000))

  const box = page.locator('.composer textarea')
  await box.waitFor({ timeout: 30_000 })
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
  await box.evaluate((el, bytes) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, png)
  check('the image is in the message box', await until(async () => (await page.locator('.composer-attachments li').count()) > 0))
  await box.fill('What is in this picture?')
  await box.press('Enter')
  check('the message reaches Claude Code', await until(() => submitted().length > 0, 20_000), JSON.stringify(submitted()))
  const first = submitted()[0] ?? ''
  check('with the image taken in as an image, not as its path in words', /^\[Image #1\]/.test(first) && !/\.png/i.test(first), JSON.stringify(first))
  check('and the words after it', first.endsWith('What is in this picture?'), JSON.stringify(first))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
