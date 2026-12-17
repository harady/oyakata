// Claude Code takes a paste while it is still getting ready (resuming a long conversation, say) but
// drops an Enter pressed then, which leaves the message in its input box. Sessions cut off mid-turn
// are asked to go on as they resume: Enter is pressed again while the box still holds that message,
// whatever is reported meanwhile and with its view behind another workbench, until it is sent; never
// once someone has typed there (from the paste on), nor while they put words together with an IME.
// A message from another session meanwhile does not go in over it, and goes in as its own message after.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime, advancePageTime } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('unsent-enter-')
const sender = join(userData, 'sender')
// How long a hidden view is kept unused (RELEASE_MS in terminalLifecycle.ts): one whose box still
// holds a message has to be kept for longer.
const RELEASE_MS = 30_000
// The agents hear Enter once the test says they are ready.
const readyFile = join(userData, 'ready')
// The least time between two sessions asked to go on (GO_ON_GAP_MS in packages/core/src/goOn.ts):
// the two in front go first, one after the other, then the one behind. The computer's room is
// given in a file, ample, so that the check does not wait on how busy the computer is.
const GAP_MS = 30_000
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
const receivers = [
  { id: 's-behind', title: 'Behind', cwd: join(userData, 'behind'), conversation: '0b4c5a2e-1f3d-4c6b-9a8e-7d2f1e0c3b4a' },
  { id: 's-typed', title: 'Typed in', cwd: join(userData, 'typed'), conversation: '6e1d2c3b-4a5f-4e6d-8c7b-9a0f1e2d3c4b' },
  { id: 's-composing', title: 'Composing', cwd: join(userData, 'composing'), conversation: '2f3e4d5c-6b7a-4980-a1b2-c3d4e5f60718' },
]
mkdirSync(sender)
for (const { cwd } of receivers) mkdirSync(cwd)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const [kind, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
writeFileSync('cli-url', process.env.OYAKATA_CLI_URL)
if (kind === 'claude') {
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
      appendFileSync('enters', 'paste\n')
      draw()
    }
    // A paste still coming: its line breaks are not Enter.
    if (input.includes('\x1b[200~')) return
    // Keys and Enters, in the order they came.
    const parts = input.split('\r')
    input = ''
    for (const [i, part] of parts.entries()) {
      if (part) appendFileSync('enters', 'key\n')
      if (i === parts.length - 1) break
      const ready = existsSync(${JSON.stringify(readyFile)})
      appendFileSync('enters', (ready ? 'taken' : 'dropped') + '\n')
      if (!ready || !box) continue
      appendFileSync('submitted', pasted + '\n---\n')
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
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-front',
  workbenches: [
    // Two in front, where someone types or puts words together with an IME; one behind another
    // workbench, its view hidden.
    { id: 'wb-front', name: 'Front bench', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [
      { kind: 'pane', id: 'p-front', sessionId: 's-typed', tabs: ['s-typed', 's-sender'] },
      { kind: 'pane', id: 'p-composing', sessionId: 's-composing' },
    ] } },
    { id: 'wb-behind', name: 'Behind bench', layout: { kind: 'pane', id: 'p-behind', sessionId: 's-behind' } },
  ],
  sessions: [
    ...receivers.map(({ id, title, cwd, conversation }, i) => ({ id, title, cwd, vendor: 'claude', createdAt: i + 1, view: 'terminal', vendorSessionId: conversation })),
    { id: 's-sender', vendor: 'shell', cwd: sender, title: 'Sender', createdAt: receivers.length + 1 },
  ],
  settings: { shell: command + 'shell', commands: { claude: "node '" + script + "' claude" } },
}))
// All were at work when the app last went: each is asked to go on as it resumes.
writeFileSync(join(userData, 'working-sessions.json'), JSON.stringify(receivers.map(({ id }) => id)))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: join(userData, 'fake-config'),
  OYAKATA_TEST_SYSTEM_ROOM: roomFile,
} })
const until = async (fn, timeout = 15_000, interval = 100) => {
  const end = Date.now() + timeout
  do {
    if (await fn()) return true
    await new Promise((done) => setTimeout(done, interval))
  } while (Date.now() < end)
  return false
}
const read = (cwd, name) => (existsSync(join(cwd, name)) ? readFileSync(join(cwd, name), 'utf8') : '')
const goOn = 'Please continue from where you left off.'

try {
  const page = await app.firstWindow()
  const [behind, typed, composer] = receivers
  // What a stand-in was given, in order: pastes, keys, and Enters (dropped or taken).
  const given = ({ cwd }) => read(cwd, 'enters').split('\n').filter(Boolean)
  const entersAfter = (list, i) => list.slice(i + 1).filter((x) => x === 'dropped' || x === 'taken')
  await page.locator('.pane .xterm').first().click()
  const waitForTurn = 2 * GAP_MS + 15_000
  const typedPasted = () => given(typed).includes('paste')
  const composerEntered = () => given(composer).includes('dropped')
  // In front, left: someone presses a key as soon as the request is pasted, most often before
  // the Enter that follows it. No Enter is pressed after the key, then or later.
  const typeAfterPaste = async () => {
    assert(await until(typedPasted, waitForTurn, 5), 'the request to go on should be pasted on the left')
    await page.keyboard.press('ArrowLeft')
    assert(await until(() => given(typed).includes('key')), 'the agent received the key')
  }
  // In front, right: its Enter dropped, someone starts putting words together with an IME there.
  let composingFrom = 0
  const composeAfterEnter = async () => {
    assert(await until(composerEntered, waitForTurn), 'the request to go on should be pasted and entered on the right: ' + given(composer).join(', '))
    await page.evaluate(() => document.querySelectorAll('.pane .xterm-helper-textarea')[1].dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })))
    composingFrom = given(composer).length - 1
  }
  // Either visible terminal can be ready first. Act on it before opening the next scheduler slot.
  assert(await until(() => typedPasted() || composerEntered(), waitForTurn, 5), 'a visible terminal should get the first request')
  const [first, second] = typedPasted() ? [typeAfterPaste, composeAfterEnter] : [composeAfterEnter, typeAfterPaste]
  await first()
  // Leave time for the waiting views to report again before the next slot.
  await advanceMainTime(app, GAP_MS - 3_000)
  await second()
  // Let the hidden terminal take the next slot. The dropped Enters and view retention still use
  // the real renderer and stand-in clocks.
  await advanceMainTime(app, GAP_MS)
  // Someone opens the sender's tab (its terminal starts, and writes where to send from).
  await page.getByText('Sender', { exact: true }).first().click()
  const cliFile = join(sender, 'cli-url')
  assert(await until(() => existsSync(cliFile) && readFileSync(cliFile, 'utf8').startsWith('http')))
  const send = async (message) => {
    const sent = await fetch(readFileSync(cliFile, 'utf8'), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', behind.title, '--message', message] }),
    }).then((r) => r.json())
    assert.equal(sent.ok, true, JSON.stringify(sent))
  }
  // Behind: the request to go on is pasted, its Enter not heard yet (the agent is not ready). A
  // message from another session comes meanwhile: it does not go in over the request in the box.
  assert(await until(() => given(behind).includes('paste'), GAP_MS + 20_000), 'the request to go on should be pasted behind')
  const early = 'A word while the request waits in the box.'
  await send(early)
  await new Promise((done) => setTimeout(done, 3000))
  assert.equal(read(behind.cwd, 'submitted').includes(early), false, 'the message should not go in over the request in the box')
  assert.equal(given(behind).filter((x) => x === 'paste').length, 1, 'nothing more should be pasted over the request: ' + given(behind).join(', '))
  // Its view has been hidden for longer than one is kept unused. Those due to go are looked for when
  // another is hidden: the sender's, as someone shows the tab beside it. This one is still in use.
  const views = () => page.locator('.xterm').count()
  const viewsThen = await views()
  await advancePageTime(page, RELEASE_MS + 1_000)
  await page.locator('.pane .tab', { hasText: typed.title }).first().click()
  assert.equal(await views(), viewsThen, 'the view of one whose box still holds a message is kept')
  await page.locator('.pane .tab', { hasText: 'Sender' }).first().click()
  const unheard = () => given(behind).filter((x) => x === 'dropped').length
  const unheardThen = unheard()
  assert(await until(() => unheard() >= Math.max(3, unheardThen + 1), 20_000), `Enter should be pressed again, its view hidden for long: ${given(behind).join(', ')}`)
  // Enter is pressed again until the stand-in, ready at last, takes it.
  writeFileSync(readyFile, '')
  assert(await until(() => read(behind.cwd, 'submitted').includes(goOn), 20_000),
    `the request to go on should be sent once its agent is ready (Enters: ${given(behind).join(', ')})`)
  const enters = given(behind).filter((x) => x !== 'paste')
  const turns = readFileSync(`${roomFile}.turns`, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const order = turns.map(({ sessionId }) => sessionId)
  assert.deepEqual(order.slice(0, 2).sort(), [typed.id, composer.id].sort(), 'the two visible sessions get their turns first')
  assert.deepEqual(order.slice(2), [behind.id], 'the hidden session gets only the last turn')
  assert(turns[1].at - turns[0].at >= GAP_MS && turns[2].at - turns[1].at >= GAP_MS, 'the scheduler leaves a full gap between turns')
  console.log(`The visible sessions were granted their turns first (${order.join(', ')}).`)
  assert(enters.filter((e) => e === 'dropped').length >= 3, `Enter should have been pressed again while it was getting ready: ${enters.join(', ')}`)
  console.log(`The request to go on was sent after ${enters.length - 1} Enters went unheard.`)
  // Then a message from another session goes in, as usual, nothing left in the box, once the app's
  // own Enter is some seconds past (MAIL_AFTER_INPUT_MS in terminalMail.ts).
  await advancePageTime(page, 5_500)
  const message = 'A word after the restart.'
  await send(message)
  assert(await until(() => read(behind.cwd, 'submitted').includes(message), 30_000), 'the message should go in: ' + read(behind.cwd, 'submitted'))
  assert(await until(() => read(behind.cwd, 'submitted').includes(early), 30_000), 'the message that waited should go in too: ' + read(behind.cwd, 'submitted'))
  assert.equal(read(behind.cwd, 'submitted').split(goOn).length - 1, 1, 'the request to go on went in once')
  // Each went in alone, as its own message (never one box holding both).
  const messages = read(behind.cwd, 'submitted').split('---').map((m) => m.trim()).filter(Boolean)
  assert.equal(messages.filter((m) => m.includes(goOn) || m.includes(early) || m.includes(message)).length, 3, 'three messages in all: ' + JSON.stringify(messages))
  assert(messages.every((m) => [goOn, early, message].filter((x) => m.includes(x)).length <= 1), 'no message should hold two: ' + JSON.stringify(messages))
  // In front, its agent ready long since: nothing was entered after someone's key, nor while
  // someone put words together, so nothing was sent from either box.
  const typedIn = given(typed)
  const key = typedIn.indexOf('key')
  assert(key >= 0, 'the key should reach the agent: ' + typedIn.join(', '))
  assert.deepEqual(entersAfter(typedIn, key), [], 'no Enter after someone pressed a key: ' + typedIn.join(', '))
  assert.equal(read(typed.cwd, 'submitted'), '', 'nothing should be sent from the box someone typed in')
  assert.deepEqual(entersAfter(given(composer), composingFrom), [], 'no Enter while someone puts words together: ' + given(composer).join(', '))
  assert.equal(read(composer.cwd, 'submitted'), '', 'nothing should be sent while someone puts words together')
  console.log(`A message from another session went in after it; the boxes someone used were let be (the key came ${typedIn.slice(0, key).some((x) => x === 'dropped') ? 'after' : 'before'} the first Enter).`)
} finally {
  await app.close().catch(() => {})
}
