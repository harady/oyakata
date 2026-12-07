// A message of the app's own is left unsent in Claude Code's box (typed while its screen could not be
// read), and then someone types there: Enter goes first, so the message is sent on its own, and their
// words stay in the box apart from it, even when the program is slow to draw its screen again.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('mail-leftover-typing-')
const receiverCwd = join(userData, 'receiver')
const sender = join(userData, 'sender')
mkdirSync(receiverCwd)
mkdirSync(sender)
const left = '[Oyakata: a message from the session "Earlier" (Claude), another agent, not the person you work for.] Left in the box.'
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
writeFileSync('cli-url', process.env.OYAKATA_CLI_URL)
if (kind === 'claude') {
  const rule = '─'.repeat(process.stdout.columns || 80)
  let box = ${JSON.stringify(left)}
  const draw = () => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯ ' +
    (box ? box.match(/.{1,40}/g).join('\r\n  ') :'\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  [model]\r\n')
  // Raw from before anything can be typed: a terminal still reading by lines would turn Enter into \n.
  process.stdin.setRawMode?.(true)
  draw()
  const settings = args[args.indexOf('--settings') + 1]
  const hooks = JSON.parse(readFileSync(settings, 'utf8')).hooks
  const hook = async (name) => {
    const url = hooks[name]?.[0]?.hooks?.[0]?.url
    if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: name, session_id: args[args.indexOf('--resume') + 1] }) })
  }
  await hook('SessionStart')
  await hook('Stop')
  // Reads, and so draws again, only after they have finished typing, as a program busy for a while
  // does: the screen still shows the message through every key, and only one Enter may go ahead.
  await new Promise((done) => setTimeout(done, 5000))
  let input = ''
  process.stdin.on('data', async (chunk) => {
    input += chunk.toString()
    for (;;) {
      const start = input.indexOf('\x1b[200~')
      const end = input.indexOf('\x1b[201~')
      if (start < 0 || end < start) break
      box += input.slice(start + 6, end)
      input = input.slice(0, start) + input.slice(end + 6)
      draw()
    }
    if (input.includes('\x1b[200~')) return
    if (!input.includes('\r')) {
      box += input.replace(/\x1b\[[IO]/g, '')
      input = ''
      return draw()
    }
    // One read can hold several keys: the words before an Enter are in the box when it is pressed.
    const parts = input.replace(/\x1b\[[IO]/g, '').split('\r')
    input = ''
    const after = parts.pop()
    let sent = 0
    for (const part of parts) {
      box += part
      appendFileSync('enters', 'enter\n')
      if (!box) continue
      appendFileSync('submitted', box + '\n---\n')
      box = ''
      sent++
    }
    box += after
    draw()
    for (; sent > 0; sent--) {
      await hook('UserPromptSubmit')
      await hook('Stop')
    }
  })
} else {
  process.stdin.resume()
}
`)
const command = '"' + process.execPath + '" "' + script + '" '
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [
    { kind: 'pane', id: 'p-receiver', sessionId: 's-receiver' },
    { kind: 'pane', id: 'p-sender', sessionId: 's-sender' },
  ] } }],
  sessions: [
    { id: 's-receiver', title: 'Receiver', cwd: receiverCwd, vendor: 'claude', createdAt: 1, view: 'terminal', vendorSessionId: '6e1d2c3b-4a5f-4e6d-8c7b-9a0f1e2d3c4b' },
    { id: 's-sender', vendor: 'shell', cwd: sender, title: 'Sender', createdAt: 2 },
  ],
  settings: { shell: command + 'shell', commands: { claude: "node '" + script + "' claude" } },
}))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: join(userData, 'fake-config'),
} })
const until = async (fn, timeout = 15_000) => {
  const end = Date.now() + timeout
  do {
    if (await fn()) return true
    await new Promise((done) => setTimeout(done, 100))
  } while (Date.now() < end)
  return false
}
const read = (cwd, name) => (existsSync(join(cwd, name)) ? readFileSync(join(cwd, name), 'utf8') : '')

try {
  const page = await app.firstWindow()
  const textarea = page.locator('.pane .xterm-helper-textarea').first()
  await textarea.waitFor({ state: 'attached', timeout: 30_000 })
  assert(await until(async () => (await page.locator('.pane .xterm-rows').first().innerText()).includes('Left in the box'), 30_000), 'the box should show the message')
  await textarea.focus()
  await page.keyboard.type('my own words', { delay: 30 })
  await new Promise((done) => setTimeout(done, 1500))
  await page.keyboard.press('Enter')
  assert(await until(() => read(receiverCwd, 'submitted').includes('my own words')), 'their words should be sent: ' + read(receiverCwd, 'submitted'))
  const messages = read(receiverCwd, 'submitted').split('---').map((m) => m.trim()).filter(Boolean)
  assert.deepEqual(messages, [left, 'my own words'], 'the left message and their words go apart: ' + JSON.stringify(messages))
  console.log('The message left in the box was sent on its own before someone’s words.')
} finally {
  await app.close().catch(() => {})
}
