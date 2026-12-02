// Claude Code takes a paste while it is still getting ready (resuming a long conversation, say) but
// drops an Enter pressed then, which leaves the message in its input box. Sessions cut off mid-turn
// are asked to go on as they resume: Enter is pressed again while the box still holds that message,
// whatever is reported meanwhile and with its view behind another workbench, until it is sent; never
// once someone has typed there. A message from another session then goes in as usual.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('unsent-enter-')
const sender = join(userData, 'sender')
// Longer than a hidden view is kept unused (30 seconds), so the view has to be kept for it.
const READY_MS = 40_000
const receivers = [
  { id: 's-behind', title: 'Behind', cwd: join(userData, 'behind'), conversation: '0b4c5a2e-1f3d-4c6b-9a8e-7d2f1e0c3b4a' },
  { id: 's-typed', title: 'Typed in', cwd: join(userData, 'typed'), conversation: '6e1d2c3b-4a5f-4e6d-8c7b-9a0f1e2d3c4b' },
]
mkdirSync(sender)
for (const { cwd } of receivers) mkdirSync(cwd)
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
  const started = Date.now()
  const rule = '─'.repeat(process.stdout.columns || 80)
  // What the box shows: a paste's words, or Claude Code's stand-in for one of several lines.
  let box = ''
  let pasted = ''
  const draw = () => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯ ' +
    (box || '\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  [model]\r\n')
  draw()
  const settings = args[args.indexOf('--settings') + 1]
  const hooks = JSON.parse(readFileSync(settings, 'utf8')).hooks
  const hook = async (name) => {
    const url = hooks[name]?.[0]?.hooks?.[0]?.url
    if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: name, session_id: args[args.indexOf('--resume') + 1] }) })
  }
  process.stdin.setRawMode?.(true)
  let input = ''
  process.stdin.on('data', async (chunk) => {
    input += chunk.toString()
    for (;;) {
      const start = input.indexOf('\x1b[200~')
      const end = input.indexOf('\x1b[201~')
      if (start < 0 || end < start) break
      pasted = input.slice(start + 6, end)
      const lines = pasted.split(/\r\n|\r|\n/).length
      box = lines > 1 ? '[Pasted text #1 +' + (lines - 1) + ' lines]' : pasted
      input = input.slice(0, start) + input.slice(end + 6)
      draw()
    }
    // A paste still coming: its line breaks are not Enter.
    if (input.includes('\x1b[200~')) return
    for (let at = input.indexOf('\r'); at >= 0; at = input.indexOf('\r')) {
      input = input.slice(at + 1)
      const ready = Date.now() - started >= ${READY_MS}
      appendFileSync('enters', (ready ? 'taken' : 'dropped') + '\n')
      if (!ready || !box) continue
      appendFileSync('submitted', pasted + '\n---\n')
      box = ''
      draw()
      await hook('UserPromptSubmit')
      await hook('Stop')
    }
    input = ''
  })
} else {
  process.stdin.resume()
}
`)
const command = '"' + process.execPath + '" "' + script + '" '
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-front',
  workbenches: [
    // One in front, where someone types; one behind another workbench, its view hidden.
    { id: 'wb-front', name: 'Front bench', layout: { kind: 'pane', id: 'p-front', sessionId: 's-typed', tabs: ['s-typed', 's-sender'] } },
    { id: 'wb-behind', name: 'Behind bench', layout: { kind: 'pane', id: 'p-behind', sessionId: 's-behind' } },
  ],
  sessions: [
    ...receivers.map(({ id, title, cwd, conversation }, i) => ({ id, title, cwd, vendor: 'claude', createdAt: i + 1, view: 'terminal', vendorSessionId: conversation })),
    { id: 's-sender', vendor: 'shell', cwd: sender, title: 'Sender', createdAt: receivers.length + 1 },
  ],
  settings: { shell: command + 'shell', commands: { claude: "node '" + script + "' claude" } },
}))
// Both were at work when the app last went: each is asked to go on as it resumes.
writeFileSync(join(userData, 'working-sessions.json'), JSON.stringify(receivers.map(({ id }) => id)))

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
const goOn = 'Please continue from where you left off.'

try {
  const page = await app.firstWindow()
  const [behind, typed] = receivers
  // In front: the request to go on is pasted, its Enter dropped; then someone types there.
  const rows = page.locator('.pane .xterm-rows').first()
  assert(await until(async () => (await rows.textContent()).includes(goOn) && read(typed.cwd, 'enters').includes('dropped'), 30_000),
    'the request to go on should be pasted into the box in front: ' + await rows.textContent())
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type('x')
  // Behind: Enter is pressed again until the stand-in, ready at last, takes it.
  assert(await until(() => read(behind.cwd, 'submitted').includes(goOn), READY_MS + 20_000),
    `the request to go on should be sent once its agent is ready (Enters: ${read(behind.cwd, 'enters').split('\n').filter(Boolean).join(', ')})`)
  const enters = read(behind.cwd, 'enters').split('\n').filter(Boolean)
  assert(enters.filter((e) => e === 'dropped').length >= 3, `Enter should have been pressed again while it was getting ready: ${enters.join(', ')}`)
  console.log(`The request to go on was sent after ${enters.length - 1} Enters went unheard.`)
  // Then a message from another session goes in, as usual, nothing left in the box.
  await page.getByText('Sender', { exact: true }).first().click()
  const cliFile = join(sender, 'cli-url')
  assert(await until(() => existsSync(cliFile) && readFileSync(cliFile, 'utf8').startsWith('http')))
  const message = 'A word after the restart.'
  const sent = await fetch(readFileSync(cliFile, 'utf8'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', behind.title, '--message', message] }),
  }).then((r) => r.json())
  assert.equal(sent.ok, true, JSON.stringify(sent))
  assert(await until(() => read(behind.cwd, 'submitted').includes(message), 30_000), 'the message should go in: ' + read(behind.cwd, 'submitted'))
  assert.equal(read(behind.cwd, 'submitted').split(goOn).length - 1, 1, 'the request to go on went in once')
  // In front, someone typed after its Enter: their words are never sent by the app.
  await until(() => read(typed.cwd, 'enters').includes('taken'), 5_000)
  assert.equal(read(typed.cwd, 'submitted'), '', 'nothing should be sent from the box someone typed in')
  console.log('A message from another session went in after it; the box someone typed in was let be.')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}
