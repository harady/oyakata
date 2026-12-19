// An idle terminal behind another workbench can get a replay with no input box.
// Rebuild that hidden view from the live terminal once and let the held message retry.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { advanceMainTime, shortenMainWaits } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('held-screen-')
const sender = join(userData, 'sender')
const receivers = [
  { id: 's-receiver', title: 'Receiver', cwd: join(userData, 'receiver'), firstReplay: 'Incomplete replay' },
  { id: 's-empty', title: 'Receiver without color', cwd: join(userData, 'empty'), firstReplay: '' },
]
mkdirSync(sender)
for (const { cwd } of receivers) mkdirSync(cwd)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, String.raw`
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

const [kind, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
writeFileSync('cli-url', process.env.OYAKATA_CLI_URL)
if (kind === 'claude') {
  const plain = basename(process.cwd()) === 'empty'
  const example = 'Try "fix typecheck errors"'
  const drawn = plain ? example : '\x1b[2m' + example + '\x1b[22m'
  const draw = (text = drawn, position = 3) => {
    const rule = '─'.repeat(process.stdout.columns || 80)
    // Claude Code with NO_COLOR draws the example as ordinary text, then puts the cursor before it.
    process.stdout.write('\x1b[2J\x1b[H\x1b[?2004hReceiver ready\r\n' + rule + '\r\n❯\u00a0' + text + '\r\n' + rule + '\r\n  [model]\x1b[3;' + position + 'H')
  }
  draw()
  const settings = args[args.indexOf('--settings') + 1]
  const hooks = JSON.parse(readFileSync(settings, 'utf8')).hooks
  const hook = async (name) => {
    const url = hooks[name]?.[0]?.hooks?.[0]?.url
    if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: name, session_id: args[args.indexOf('--session-id') + 1] }) })
  }
  await hook('UserPromptSubmit')
  await hook('Stop')
  process.stdin.setRawMode?.(true)
  let input = ''
  process.stdin.on('data', (chunk) => {
    input += chunk.toString()
    if (input.includes('\x1b[201~\r')) {
      appendFileSync('submitted', input + '\n')
      input = ''
      void hook('UserPromptSubmit').then(() => hook('Stop')).then(draw)
    } else if (plain && (input === '\x03' || input === '\x7f' || input === '\x08')) {
      rmSync('draft', { force: true })
      input = ''
      draw()
    } else if (plain && input === 'x') {
      writeFileSync('draft', input)
      input = ''
      draw('x', 4)
    } else if (plain && input === example) {
      // Someone typed the same words and moved to the start: the screen looks exactly like a hint.
      writeFileSync('draft', input)
      input = ''
      draw()
    }
  })
} else {
  process.stdin.resume()
}
`)
const command = '"' + process.execPath + '" "' + script + '" '
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb-receiver',
  workbenches: [
    { id: 'wb-receiver', name: 'Receiving bench', layout: { kind: 'pane', id: 'p-receiver', sessionId: receivers[0].id, tabs: receivers.map(({ id }) => id) } },
    { id: 'wb-sender', name: 'Sending bench', layout: { kind: 'pane', id: 'p-sender', sessionId: 's-sender' } },
  ],
  sessions: [
    ...receivers.map(({ id, title, cwd }, i) => ({ id, title, cwd, vendor: 'claude', createdAt: i + 1, view: 'terminal' })),
    { id: 's-sender', vendor: 'shell', cwd: sender, title: 'Sender', createdAt: receivers.length + 1 },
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
    // A read that throws (its screen is not there yet, while the pane changes) is a not-yet, not the end.
    if (await Promise.resolve().then(fn).catch(() => false)) return true
    await new Promise((done) => setTimeout(done, 100))
  } while (Date.now() < end)
  return false
}

try {
  const page = await app.firstWindow()
  const rows = page.locator('.pane .xterm-rows')
  assert(await until(async () => (await rows.textContent({ timeout: 5_000 })).includes('Receiver ready'), 30_000),
    'the stand-in should show its prompt: ' + await rows.textContent())
  for (const { title } of receivers) {
    await page.locator('.sidebar .session').filter({ has: page.getByText(title, { exact: true }) }).locator('.status[title="Done"]').waitFor()
  }
  await page.clock.install()
  // A command whose message is held answers sooner (ANSWER_WITHIN_MS in sessionMail.ts), and what is
  // held is tried again more often (AGAIN_MS there).
  await shortenMainWaits(app, { 7_000: 1_500, 2_000: 500 })
  await page.getByText('Sending bench', { exact: true }).first().click()
  const cliFile = join(sender, 'cli-url')
  assert(await until(() => existsSync(cliFile) && readFileSync(cliFile, 'utf8').startsWith('http')))
  // The background view is released after it has been idle for five minutes.
  await page.clock.fastForward(5 * 60_000 + 5_000)
  assert.equal(await page.locator('.xterm').count(), 1)
  await app.evaluate(({ BrowserWindow, ipcMain }, fixtures) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    const original = contents.send
    const byId = new Map(fixtures.map(({ id, firstReplay }) => [id, { firstReplay, replays: 0, writesAtRecovery: undefined, size: undefined, writes: [] }]))
    globalThis.heldScreenTest = byId
    ipcMain.on('pty:write', (_e, id, data) => byId.get(id)?.writes.push(data))
    contents.send = function (channel, ...args) {
      const seen = channel === 'pty:data' ? byId.get(args[0]) : undefined
      if (seen) {
        if (args[2]) {
          seen.replays++
          if (seen.replays === 1) args[1] = '\x1b[?2004h\x1b[2J\x1b[H' + seen.firstReplay
          if (seen.replays === 2) {
            seen.writesAtRecovery = seen.writes.length
            seen.size = args[3]
          }
        } else if (seen.replays === 1) {
          // The automatic redraw after the first replay also failed to supply the prompt.
          return
        }
      }
      original.call(this, channel, ...args)
    }
  }, receivers)
  // Both terminals are already hidden. Let their independent replays retry at the same time.
  const url = readFileSync(cliFile, 'utf8')
  const deliveries = await Promise.all(receivers.map(async (receiver) => {
    const message = `Recover the hidden delivery to ${receiver.title}.`
    const sent = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', receiver.title, '--message', message] }),
    }).then((r) => r.json())
    return { ...receiver, message, sent }
  }))
  for (const { id, title, cwd, message, sent } of deliveries) {
    assert.equal(sent.ok, true, JSON.stringify(sent))
    const submitted = join(cwd, 'submitted')
    const arrived = await until(() => existsSync(submitted) && readFileSync(submitted, 'utf8').includes(message))
    const seen = await app.evaluate((_, receiverId) => globalThis.heldScreenTest.get(receiverId), id)
    assert(arrived, `${title}: a held message should be submitted after the hidden screen is restored (${seen.replays} replays, ${seen.writes.length} writes)`)
    assert.equal(seen.replays, 2, 'one retry obtains a fresh view')
    assert(seen.size?.cols >= 2 && seen.size.rows >= 2, 'the replay carries the running terminal dimensions')
    assert.equal(seen.writesAtRecovery, 0, 'the app sent no input into the uncertain screen')
    const written = seen.writes.join('')
    assert.equal(written.split(message).length - 1, 1, 'the message went in once')
    assert.equal(written.split('Recover the hidden delivery to ').length - 1, 1, 'no other recipient’s message went in')
    console.log(`Held mail reached ${title} after its hidden screen was replayed again.`)
  }
  assert.doesNotMatch(await rows.textContent(), /Receiver ready/, 'the receiving terminal stayed in its other workbench')
  await page.getByText('Receiving bench', { exact: true }).first().click()
  const plain = receivers[1]
  await page.locator('.pane .tab').filter({ hasText: plain.title }).click()
  assert(await until(async () => (await rows.textContent()).includes('Try')))
  await page.locator('.pane .xterm').click({ position: { x: 20, y: 20 } })
  await page.keyboard.type('Try "fix typecheck errors"')
  assert(await until(() => existsSync(join(plain.cwd, 'draft'))), 'the stand-in received the same words as a real draft')
  await page.clock.fastForward(5_000)
  const draftReply = await fetch(readFileSync(cliFile, 'utf8'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', plain.title, '--message', 'Wait for the draft.'] }),
  }).then((r) => r.json())
  assert.match(draftReply.message, /has words in it that were not sent/, 'an actual draft still holds mail')
  const draft = join(plain.cwd, 'draft')
  const arrived = () => readFileSync(join(plain.cwd, 'submitted'), 'utf8').includes('Wait for the draft.')
  assert(!arrived(), 'the message was not sent with the draft')
  console.log('A real draft that looks like the unstyled example holds mail.')
  await page.keyboard.press('Control+C')
  assert(await until(() => !existsSync(draft)), 'Ctrl+C cleared the draft')
  await page.keyboard.type('Try "fix typecheck errors"')
  assert(await until(() => existsSync(draft)), 'typing again made a new draft')
  await page.clock.fastForward(5_000)
  assert(!(await until(arrived, 2_000)), 'a new draft still holds the message after Ctrl+C')
  await page.keyboard.press('Control+C')
  assert(await until(() => !existsSync(draft)), 'Ctrl+C cleared the new draft')
  await page.clock.fastForward(5_000)
  assert(await until(arrived), 'the pending message arrives after Ctrl+C without anyone submitting a draft')
  console.log('Held mail reaches the colorless composer after its draft is cleared.')
  await advanceMainTime(app, 61_000)
  assert(await until(async () => (await rows.textContent()).includes('Try')))
  await page.keyboard.type('x')
  assert(await until(async () => existsSync(draft) && /❯\s*x\s/.test(await rows.textContent() ?? '')), 'the last typed character is visible')
  await page.clock.fastForward(5_000)
  const backspaceReply = await fetch(readFileSync(cliFile, 'utf8'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's-sender', args: ['session', 'send', '--to', plain.title, '--message', 'Wait for Backspace.'] }),
  }).then((r) => r.json())
  assert.match(backspaceReply.message, /has words in it that were not sent/)
  await page.keyboard.press('Backspace')
  assert(await until(() => !existsSync(draft)), 'Backspace removed the last character')
  await page.clock.fastForward(5_000)
  assert(await until(() => readFileSync(join(plain.cwd, 'submitted'), 'utf8').includes('Wait for Backspace.')),
    'held mail reaches the empty composer after Backspace')
} finally {
  await app.close().catch(() => {})
}
