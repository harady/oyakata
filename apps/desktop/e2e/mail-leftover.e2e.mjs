// A message from another session, typed into Claude Code's box by an earlier run of the app whose Enter
// was dropped, stays in the box when the app is started again (the agent outlived it). This run knows
// nothing of having typed it: words that start as the app's messages do ("[Oyakata: ...") are the app's,
// and Enter is pressed on them, again if it is not heard; a message sent meanwhile then goes in after them, as its own.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advancePageTime, shortenMainWaits } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('mail-leftover-')
const receiverCwd = join(userData, 'receiver')
const sender = join(userData, 'sender')
mkdirSync(receiverCwd)
mkdirSync(sender)
// How the stand-in draws its box, by the argument: beside (with a picture at its right, on the same
// rows) or unbroken (each row drawn to its end and the next one right after it). Claude Code draws
// both, and the terminal then has every row as the wrapped rest of the one before.
const drawn = ['beside', 'unbroken'].includes(process.argv[2]) ? process.argv[2] : 'plain'
// With the argument go-on: the request to go on (the app's own words as well), left by an earlier run.
// With go-on-former: the same request as the Japanese screen worded it before it named the app Oyakata.
const former = '親方が再起動したため、作業が途中で止まりました。止まったところから続けてください。'
const left = process.argv[2] === 'go-on-former' ? former : process.argv[2] === 'go-on' ? 'Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.' : '[Oyakata: a message from the session "Earlier" (Claude), another agent, not the person you work for.] Left in the box by an earlier run.'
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
  const drawFilled = () => {
    const cols = process.stdout.columns || 80
    const width = ${JSON.stringify(drawn)} === 'beside' ? cols - 14 : cols
    const picture = ['  <( *   \\_// ', '   (###\\___/  ', '    .-||-.    ', '    Parasol   ']
    const words = box ? box.match(new RegExp('.{1,' + Math.min(40, width - 4) + '}', 'g')) : ['']
    const rows = ['─'.repeat(width), ...words.map((row, i) => (i ? '  ' : '❯ ') + row), '─'.repeat(width), '  [model]']
    process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' +
      rows.map((row, i) => row.padEnd(width) + (width < cols ? picture[i % picture.length] : '')).join(''))
  }
  const draw = ${JSON.stringify(drawn)} !== 'plain' ? drawFilled : () => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯ ' +
    (box ? box.match(/.{1,40}/g).join('\r\n  ') :'\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  [model]\r\n')
  draw()
  if (draw === drawFilled) process.stdout.on('resize', draw)
  const settings = args[args.indexOf('--settings') + 1]
  const hooks = JSON.parse(readFileSync(settings, 'utf8')).hooks
  const hook = async (name) => {
    const url = hooks[name]?.[0]?.hooks?.[0]?.url
    if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: name, session_id: args[args.indexOf('--resume') + 1] }) })
  }
  await hook('SessionStart')
  await hook('Stop')
  process.stdin.setRawMode?.(true)
  // The first Enter is not heard (as when the agent is still getting ready): the app presses it again.
  let heard = 0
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
    const parts = input.split('\r')
    input = ''
    for (const [i, part] of parts.entries()) {
      if (i === parts.length - 1) break
      appendFileSync('enters', 'enter\n')
      if (!box || heard++ < 1) continue
      appendFileSync('submitted', box + '\n---\n')
      box = ''
      draw()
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
  const cliFile = join(sender, 'cli-url')
  assert(await until(() => existsSync(cliFile) && readFileSync(cliFile, 'utf8').startsWith('http'), 30_000), 'the sender should start')
  // The stand-in's turns are over at once: one can end while the message is tried in the middle of it,
  // and it is then tried again only after a while (MID_TURN_AGAIN_MS in sessionMail.ts).
  await shortenMainWaits(app, { 10_000: 1_000 })
  const message = 'A word sent while an old message waits in the box.'
  // Answered once it is typed in, or held for a while: meanwhile the screen is looked at.
  const sent = fetch(readFileSync(cliFile, 'utf8'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', 'Receiver', '--message', message] }),
  }).then((r) => r.json())
  const enters = () => (read(receiverCwd, 'enters').match(/enter/g) ?? []).length
  // The waits between (LEFTOVER_ENTER_MS till Enter is pressed again, and MAIL_AFTER_INPUT_MS after
  // each input till a message is typed, in terminalMail.ts) go by the window's clock: it is moved on.
  assert(await until(() => enters() === 1, 30_000), 'Enter should be pressed on the message left in the box')
  await advancePageTime(page, 20_000)
  assert(await until(() => enters() === 2, 30_000), 'its Enter, not heard, should be pressed again: ' + enters())
  assert(await until(() => read(receiverCwd, 'submitted').includes(left)), 'the message left in the box should go: ' + read(receiverCwd, 'submitted'))
  await advancePageTime(page, 5_000)
  assert(await until(() => read(receiverCwd, 'submitted').includes(message), 60_000), 'the message should go in: ' + read(receiverCwd, 'submitted'))
  const answer = await sent
  assert.equal(answer.ok, true, JSON.stringify(answer))
  const messages = read(receiverCwd, 'submitted').split('---').map((m) => m.trim()).filter(Boolean)
  assert.equal(messages.length, 2, 'two messages in all: ' + JSON.stringify(messages))
  assert.equal(messages[0], left, 'the message left in the box goes first, on its own')
  assert(messages[1].endsWith(message) && !messages[1].includes(left), 'the new message goes in on its own: ' + messages[1])
  console.log('The app’s own message left in the box was sent, and the message after it went in on its own.')
} finally {
  await app.close().catch(() => {})
}
