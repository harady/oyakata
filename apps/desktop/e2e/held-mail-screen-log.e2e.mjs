// Held mail that finds no input box on a Claude screen for a minute tells the app's log, once,
// what the screen shows instead: its last lines with the words hidden, its size, and where and
// how it is drawn. So the cause of a message that stays out can be found the next time.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shortenMainWaits } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('held-screen-log-')
const sender = join(userData, 'sender')
const receiver = join(userData, 'receiver')
mkdirSync(sender)
mkdirSync(receiver)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { readFileSync, writeFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.337 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
writeFileSync('cli-url', process.env.OYAKATA_CLI_URL)
if (kind === 'claude') {
  // At rest, but its screen shows no input box: only its last answer and its status line.
  process.stdout.write('\x1b[2J\x1b[HReceiver ready\r\n\r\nPrivate words of the answer\r\n\r\n  [model] ctx: 19%')
  const hooks = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks
  const hook = async (name) => {
    const url = hooks[name]?.[0]?.hooks?.[0]?.url
    if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: name, session_id: args[args.indexOf('--session-id') + 1] }) })
  }
  await hook('UserPromptSubmit')
  await hook('Stop')
}
process.stdin.resume()
`)
const command = '"' + process.execPath + '" "' + script + '" '
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'split', id: 'n', direction: 'row', sizes: [0.5, 0.5], children: [
    { kind: 'pane', id: 'p-receiver', sessionId: 's-receiver' }, { kind: 'pane', id: 'p-sender', sessionId: 's-sender' },
  ] } }],
  sessions: [
    { id: 's-receiver', vendor: 'claude', cwd: receiver, title: 'Receiver', createdAt: 1, view: 'terminal' },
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
const logFile = join(userData, 'logs', 'main.log')
const told = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '').split('\n').filter((l) => l.includes('Held mail found no input box'))

try {
  const page = await app.firstWindow()
  await page.locator('.sidebar .session').filter({ has: page.getByText('Receiver', { exact: true }) }).locator('.status[title="Done"]').waitFor({ timeout: 30_000 })
  const cliFile = join(sender, 'cli-url')
  assert(await until(() => existsSync(cliFile) && readFileSync(cliFile, 'utf8').startsWith('http')), 'the sender started')
  await page.clock.install()
  // The command's own wait is seen to its end (ANSWER_WITHIN_MS in sessionMail.ts), and what is held
  // is tried again more often (AGAIN_MS there).
  await shortenMainWaits(app, { 7_000: 1_500, 2_000: 500 })
  const sent = await fetch(readFileSync(cliFile, 'utf8'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', 'Receiver', '--message', 'Wait for the box.'] }),
  }).then((r) => r.json())
  assert.equal(sent.ok, true, JSON.stringify(sent))
  assert.doesNotMatch(sent.message, /^Sent/, 'the message is held: ' + sent.message)
  // Tried again several times; nothing is told within the first minute.
  await new Promise((done) => setTimeout(done, 2_000))
  assert.deepEqual(told(), [], 'nothing is told before a minute')
  await page.clock.fastForward(61_000)
  assert(await until(() => told().length > 0), 'the log is told after a minute without an input box')
  const [line] = told()
  console.log(line)
  assert.match(line, / warn Held mail found no input box on the screen of s-receiver for \d+ s \(claude, waiting; \d+x\d+, normal screen, cursor at \d+,\d+; shown; looked after here; not drawn anew; drawn; last output \d+ s ago\)/)
  assert.match(line, /Its last lines, words hidden: \["x×8 x×5","x×7 x×5 xx xxx x×6","  \[x×5\] xxx: xx%"\]/)
  assert.doesNotMatch(line, /Private|Receiver ready|answer/, 'no words of the screen')
  assert.doesNotMatch(line, /For the log/, 'without the mark')
  assert.match(line, /\(page \d+, 1 windows open\)$/)
  // Once in an idle period, however long it stays held.
  await page.clock.fastForward(61_000)
  await new Promise((done) => setTimeout(done, 2_000))
  assert.equal(told().length, 1, 'told once')
  console.log('Held mail with no input box told the log once what the screen shows instead.')
} finally {
  await app.close().catch(() => {})
}
