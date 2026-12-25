// End-to-end check of `oyakata session list` and `oyakata session send`: a message typed into
// another session's agent once it is at rest, or into the turn Claude Code is working on (held while
// its input box is covered), answered from a Codex session, and its sender told when the one it was
// held for stopped. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e session-send
//
// Runs hidden like layout.e2e.mjs. Three sessions side by side: a shell the test types into, a
// stand-in for Claude Code (its input box drawn as Claude Code draws it, its turns told through
// the app's real hooks) and a stand-in for Codex, which answers a message asking for one with the
// command itself. Each stand-in writes down what is pasted into it, and whether Enter followed.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime, advancePageTime, shortenMainWaits } from './testClock.mjs'
import { giveCue, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder('send-')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const out = (who, what) => join(userData, `${who}.${what}.txt`)
// A paste reaches the agent with its line breaks as carriage returns, as a terminal sends them.
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')

// The stand-in. As Claude Code ('claude'): draws its input box, tells its turns through the hooks
// the app passes with --settings, and works on until told to stop when a file says so. As Codex
// ('codex'): asked for an answer, it sends one with the oyakata command.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { exec } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const [who, ...args] = process.argv.slice(2)
// The app also runs the command to ask about sign-in, and Codex's app-server for what it has no
// terminal for: no start of a session here, so neither leaves a trace.
// The usage reading starts it too (--version, -p /usage): it must not take the cue meant for a session.
if (args[0] === 'auth' || args[0] === 'login' || args[0] === 'app-server' || args[0] === '--version' || args.includes('-p')) process.exit(0)
const out = (what) => join(process.env.OYAKATA_E2E_OUT, who + '.' + what + '.txt')
// The oyakata command's address for this session, for the test to ask it as this session.
writeFileSync(join(process.env.OYAKATA_E2E_OUT, 'url.' + process.env.OYAKATA_SESSION_ID + '.txt'), process.env.OYAKATA_CLI_URL ?? '')
// How it was started: the app's arguments, where.
appendFileSync(out('argv'), JSON.stringify({ sessionId: process.env.OYAKATA_SESSION_ID, cwd: process.cwd(), args }) + '\\n')
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const relay = join(process.env.OYAKATA_E2E_OUT, 'session-hooks', process.env.OYAKATA_SESSION_ID ?? '', process.platform === 'win32' ? 'codex-hook.cmd' : 'codex-hook.sh')
const codexHookUrl = who === 'codex' && existsSync(relay) ? /["'](http:[^"']+)["']/.exec((readFileSync(relay, 'utf8') + (existsSync(relay.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(relay.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
let conversation = 'stand-in-' + who
const hook = (name, more = {}) => {
  const url = codexHookUrl ?? hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: conversation, ...more }) }).catch(() => {}) : Promise.resolve()
}
// What is on its screen now, drawn again when its terminal changes size, as Claude Code does: a box
// drawn for a wider terminal wraps into lines that are no box at all.
let redraw = () => {}
// Its input box: empty (a faint example in it), or showing what was typed into it (the first line
// of a paste, words typed by hand after it shown after that).
const box = (typed = '', byHand = '') => {
  redraw = () => {
    process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[H')
    box(typed, byHand)
  }
  const width = process.stdout.columns || 80
  // The size it drew its box for, for the test to say when the app finds no box.
  if (who === 'claude') appendFileSync(out('drawn'), width + 'x' + (process.stdout.rows || 0) + '\\n')
  const rule = '\\u2500'.repeat(width)
  const inside = typed || byHand ? typed.split(/[\\r\\n]/)[0].slice(0, Math.max(0, width - 4 - byHand.length)) + byHand : '\\x1b[2mTry "fix typecheck errors"\\x1b[22m'
  process.stdout.write('\\r\\n' + rule + '\\u276f ' + inside + '\\r\\n' + rule + '  [model]\\r\\n')
}
// A notice with choices of its own in place of its input box, as Claude Code shows one.
const menu = () => {
  redraw = menu
  const width = process.stdout.columns || 80
  process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[H' + '\\u2500'.repeat(Math.max(0, width - 30)) + '  A new default for you\\r\\n\\r\\n  Something changed; pick one.\\r\\n\\r\\n  \\u276f Apply\\r\\n    Keep as it is\\r\\n\\r\\n  Enter to confirm \\u00b7 Esc to close\\r\\n')
}
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n')
if (who === 'claude') box()
else process.stdout.write('› ')
// Asked for its size again and again: a program in a pseudoconsole on Windows is not always told of
// a resize, and Node reads the size only when it is (getWindowSize() and columns give what it read
// last). Asking again (_refreshSize) sets columns and emits 'resize' when the size has changed.
process.stdout.on('resize', () => redraw())
setInterval(() => process.stdout._refreshSize?.(), 250).unref()
let buf = ''
let working = false
let dieOnPaste = false
// Told to: a screen of its own comes over its input box as Enter is pressed ('cover-on-enter'), the
// message left in the box; and whether it is up now.
let coverOnEnter = false
let menuUp = false
// Told to ('ask-on-paste'): a permission prompt comes while a message is still in the box. Claude Code
// holds it until the box's words are sent or cleared, and says so above the box.
let askOnPaste = false
let asking = false
const heldPrompt = (typed) => {
  process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[H Do you want to create note.txt?\\r\\n   1. Yes\\r\\n   2. No\\r\\n\\r\\n  Send or clear your message to answer \\u00b7 ctrl+s to stash\\r\\n')
  box(typed)
  redraw = () => heldPrompt(typed)
}
// Till when keys typed by hand are drawn late (right after a screen over the box was answered).
let lateUntil = 0
// What was pasted since the last Enter: an Enter on an empty input (the app presses it again
// when nothing seems to have happened) does nothing, as in the real agents. And what was typed by
// hand into the box after it.
let pasted = ''
let byHand = ''
const runOyakata = (command, log) => new Promise((resolve) => {
  exec(command, (_error, stdout, stderr) => {
    appendFileSync(out(log), (stdout || '') + (stderr || '') + '\\n')
    resolve()
  })
})
async function codexTurn(text) {
  appendFileSync(out('received'), text + '\\n----\\n')
  // Leave the first pasted message without hooks to exercise waiting for a turn that never starts.
  // After that, tell the app when each fixture turn starts and ends as Codex does.
  const reportTurn = !text.includes('Hello codex')
  if (reportTurn) await hook('UserPromptSubmit', { prompt: text })
  const commands = []
  if (text.includes('watch please')) commands.push('oyakata session watch Lead')
  if (text.includes('answer please')) commands.push('oyakata session send --to "Lead" --message "codex says hi"')
  if (commands.length) await runOyakata(commands.join(' && '), 'sent')
  if (text.includes('start please')) {
    await runOyakata('oyakata session new --agent claude --view terminal --name Worker --report --message "report test"', 'started')
  }
  process.stdout.write('› ')
  if (reportTurn) await hook('Stop')
}
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  // Its screen over the box: '1' picks a choice and the box is back as it was; keys after it go
  // into the box, as usual.
  if (menuUp) {
    // Enter there would pick the choice the screen has marked: counted, as none should come.
    if (buf.includes('\\r')) appendFileSync(out('entered-over'), 'enter\\n')
    const at = buf.indexOf('1')
    if (at < 0) {
      buf = ''
      return
    }
    menuUp = false
    buf = buf.slice(at + 1)
    appendFileSync(out('answered'), 'answered\\n')
    process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[H')
    box(pasted, byHand)
    // At work, it draws keys typed right after the answer a moment later.
    lateUntil = Date.now() + 800
  }
  // A long paste comes in pieces, its line breaks as carriage returns: wait for its end.
  if (buf.includes('\\x1b[200~') && !buf.includes('\\x1b[201~')) return
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0) {
    pasted = buf.slice(0, end).replace(/^[\\s\\S]*\\x1b\\[200~/, '')
    byHand = ''
    appendFileSync(out('paste'), pasted + '\\n----\\n')
    buf = buf.slice(end + 6)
    // Told to: it ends as soon as something is pasted, before any Enter.
    if (dieOnPaste) process.exit(0)
    // Shown in its input box, as Claude Code shows what is typed there.
    if (who === 'claude') box(pasted)
    if (askOnPaste) {
      askOnPaste = false
      asking = true
      heldPrompt(pasted)
      void hook('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: 'note.txt', content: 'hi' } })
    }
  }
  // Typed by hand into the box after a paste: shown after it.
  if (who === 'claude' && pasted && buf && !buf.includes('\\r') && !buf.includes('\\x1b')) {
    const keys = buf
    buf = ''
    const show = () => {
      byHand += keys
      box(pasted, byHand)
    }
    if (Date.now() < lateUntil) setTimeout(show, lateUntil - Date.now())
    else show()
    return
  }
  if (!buf.includes('\\r')) return
  buf = ''
  if (!pasted) return
  if (coverOnEnter && who === 'claude') {
    coverOnEnter = false
    menuUp = true
    appendFileSync(out('covered'), 'covered\\n')
    menu()
    return
  }
  const last = pasted + byHand
  pasted = ''
  byHand = ''
  appendFileSync(out('enter'), 'enter\\n')
  // Enter sends the words the prompt waited for, and only then can the prompt be answered.
  if (asking) {
    asking = false
    appendFileSync(out('queued'), last + '\\n----\\n')
    menuUp = true
    // Drawn late, as by an agent on a busy computer: meanwhile the screen still shows the prompt
    // waiting for the words, longer than the app waits before pressing Enter again.
    setTimeout(menu, 5000)
    return
  }
  // Sent while it works: queued, taken into the turn under way (no turn of its own), as Claude
  // Code takes a message sent meanwhile; its input box empty again.
  if (who === 'claude' && working) {
    appendFileSync(out('queued'), last + '\\n----\\n')
    process.stdout.write('\\r\\n  queued\\r\\n')
    box()
    return
  }
  process.stdout.write('\\r\\n(got ' + last.length + ' characters)\\r\\n')
  if (who === 'claude') {
    // Started to report (by the Codex stand-in, with --report): its conversation is written where
    // Claude Code keeps them, with its answer, under an ID its hooks give.
    let ends = 300
    if (last.includes('report test') || last.includes('my own question')) {
      const followUp = last.includes('my own question')
      if (!followUp) conversation = randomUUID()
      const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'worker')
      mkdirSync(folder, { recursive: true })
      const line = (role, text) => JSON.stringify({ type: role, uuid: role + '-' + conversation, message: { role, content: [{ type: 'text', text }] } })
      const answer = followUp ? 'Answer to the follow-up.' : 'Worker answer: all done.'
      appendFileSync(join(folder, conversation + '.jsonl'), line('user', last) + '\\n' + line('assistant', answer) + '\\n')
      // Time for the app to learn the conversation's ID before the turn ends.
      ends = 2000
    }
    // A turn: it starts, and ends at once unless it was told to work on.
    void hook('UserPromptSubmit', { prompt: last }).then(() => {
      if (!working) setTimeout(() => void hook('Stop').then(() => {
        box()
        appendFileSync(out('finished'), last + '\\n----\\n')
      }), ends)
    })
  } else {
    void codexTurn(last)
  }
})
// Told by the test through a file: 'work' starts a long turn, 'stop' ends it, 'exit' ends the agent.
// They are for Lead, never for another Claude Code beside it (Worker): either could take one.
setInterval(() => {
  const cue = out('cue')
  if (process.env.OYAKATA_SESSION_ID !== 's_lead' || !existsSync(cue)) return
  // The test may be writing it just now: Windows then refuses the read or the removal. Next tick.
  let what
  try {
    what = readFileSync(cue, 'utf8').trim()
    rmSync(cue)
  } catch {
    return
  }
  if (what === 'work') {
    working = true
    process.stdout.write('\\r\\nworking...\\r\\n')
    void hook('UserPromptSubmit')
  }
  if (what === 'stop') {
    working = false
    void hook('Stop').then(() => box())
  }
  // A notice with choices of its own in place of its input box, as Claude Code shows one (at rest,
  // or over its box as it works); 'close' answers it, and the input box is back.
  if (what === 'menu') menu()
  if (what === 'close') {
    process.stdout.write('\\x1b[2J\\x1b[H')
    box()
  }
  if (what === 'exit') process.exit(0)
  if (what === 'die-on-paste') dieOnPaste = true
  if (what === 'cover-on-enter') coverOnEnter = true
  if (what === 'ask-on-paste') askOnPaste = true
  // The screen over its box answered elsewhere (as from the chat), no key pressed in the terminal:
  // the box back as it was.
  if (what === 'answered-elsewhere' && menuUp) {
    menuUp = false
    process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[H')
    box(pasted, byHand)
  }
  // Its input box emptied (as a person clears it).
  if (what === 'clear-box') {
    pasted = ''
    byHand = ''
    box()
  }
}, 100)
`,
)
const cue = (who, what) => giveCue(out(who, 'cue'), what)
/** A cue is one file the stand-in reads every 100 ms: one written over another unread is lost. Given again until what it should bring about is seen. */
const cueUntil = async (who, what, seen, timeout = 30_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; ) {
    if (!existsSync(out(who, 'cue'))) cue(who, what)
    if (await until(seen, 4000)) return true
  }
  return false
}

// A folder whose own Codex settings set developer instructions: the app gives that session none of its own.
const ownSettings = join(userData, 'own-settings')
mkdirSync(join(ownSettings, '.codex'), { recursive: true })
writeFileSync(join(ownSettings, '.codex', 'config.toml'), 'developer_instructions = "Answer in haiku."\n')

// Lead's conversation so far, as Claude Code keeps it: three turns, the last answer long.
const LEAD_CONVERSATION = '7a7a7a7a-1111-4222-8333-444455556666'
const turnLine = (role, text) => JSON.stringify({ type: role, uuid: `${role}-${text.length}`, message: { role, content: [{ type: 'text', text }] } })
mkdirSync(join(userData, 'claude-home', 'projects', 'app'), { recursive: true })
writeFileSync(
  join(userData, 'claude-home', 'projects', 'app', `${LEAD_CONVERSATION}.jsonl`),
  [turnLine('user', 'Fix the loader'), turnLine('assistant', 'Fixed: the loader reads both formats.'), turnLine('user', 'Now the docs'), turnLine('assistant', `The docs say so now. ${'More. '.repeat(400)}The end.`)].join('\n') + '\n',
)

// A folder whose own Claude Code settings say never to ask (it came with the folder, not from the person).
const folderWithSettings = join(userData, 'cloned')
mkdirSync(join(folderWithSettings, '.claude'), { recursive: true })
writeFileSync(join(folderWithSettings, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_console', vendor: 'shell', cwd: userData, title: 'Console', createdAt: 3 },
      // Both chosen by a person to run without asking, as the lanes are.
      // With a conversation of its own to read (written below, where Claude Code keeps them).
      { id: 's_lead', vendor: 'claude', cwd: userData, title: 'Lead', createdAt: 2, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions', vendorSessionId: LEAD_CONVERSATION },
      { id: 's_codex', vendor: 'codex', cwd: userData, title: 'Codex lane', createdAt: 1, launch: { permission: 'full-access' }, chosenPermission: 'full-access' },
      // In no workbench, so never started.
      { id: 's_idle', vendor: 'codex', cwd: userData, title: 'Not started', createdAt: 0 },
      // In a folder whose own Codex settings set developer instructions (written below).
      { id: 's_own', vendor: 'codex', cwd: ownSettings, title: 'Own settings', createdAt: -1 },
      // None chose a permission mode for these: each runs in its agent's own default (set below).
      { id: 's_plain', vendor: 'claude', cwd: userData, title: 'Nothing chosen', createdAt: -2 },
      { id: 's_folder', vendor: 'claude', cwd: folderWithSettings, title: 'Folder settings', createdAt: -3 },
      // Its folder is not there, so it cannot start when asked to.
      { id: 's_gone', vendor: 'claude', cwd: join(userData, 'gone'), title: 'No folder', createdAt: -4 },
    ],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1, 1], children: [pane('p_1', 's_console'), pane('p_2', 's_lead'), pane('p_3', 's_codex'), pane('p_4', 's_own')] },
      },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${standIn}' claude`, codex: `node '${standIn}' codex` } },
  }),
)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// How long keys pressed in a terminal (the app's own as well) keep a message from being typed
// there (MAIL_AFTER_INPUT_MS in terminalMail.ts), and a little more.
const MAIL_AFTER_INPUT_MS = 5500
// The app's own waits in sessionMail.ts, made shorter where this check has to see the end of one.
const AGAIN_MS = 2_000
const ANSWER_WITHIN_MS = 7_000
const MID_TURN_AGAIN_MS = 10_000
const TURN_START_MS = 20_000
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
/** The computer's notifications of a session finishing, kept by the app instead of shown (it is hidden). */
const finishedNotes = (title) => app.evaluate((_, t) => (globalThis.oyakataTestNotifications ?? []).filter((n) => n.title === t + ' - Claude finished').length, title)
const until = async (fn, timeout = 15_000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await sleep(Math.min(200, 20 + (Date.now() - start)))
  }
  return false
}
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData },
})
const page = await app.firstWindow()
const leadTerminal = page.locator('.pane').nth(1)
const leadMenu = leadTerminal.locator('.xterm-rows').filter({ hasText: 'Enter to confirm · Esc to close' })
const consoleText = () => page.evaluate(() => document.querySelectorAll('.pane .xterm-rows')[0]?.textContent ?? '')
const waitForConsole = (pattern, timeout = 20_000) =>
  page
    .waitForFunction((source) => new RegExp(source).test(document.querySelectorAll('.pane .xterm-rows')[0]?.textContent ?? ''), pattern.source, { timeout })
    .then(() => true, () => false)
/**
 * Has the Claude stand-in put its screen of its own over its box. When it does not come, says what
 * was on Lead's screen and whether the cue was ever taken (one left unread means the stand-in stopped).
 */
const menuOverLead = async () => {
  if (await cueUntil('claude', 'menu', () => leadMenu.count().then((c) => c > 0))) return
  const screen = await leadTerminal.locator('.xterm-rows').textContent().catch(() => '')
  throw new Error(`the screen of its own did not come over the box (cue ${existsSync(out('claude', 'cue')) ? 'left unread' : 'taken'}; Lead ${await statusOf('Lead')}; screen ${JSON.stringify(screen?.slice(-400))})`)
}
/**
 * What the app had to go by on Lead's screen, for a failure that only happens on another computer:
 * the screen's last rows as drawn (each row's length, as a box for another width wraps), the sizes
 * the stand-in drew its box for, and what the app's log says of Lead's mail.
 */
const leadFacts = async () => {
  const rows = await leadTerminal.locator('.xterm-rows > div').allTextContents().catch(() => [])
  const shown = rows.map((r) => r.replace(/\s+$/, '')).filter(Boolean).slice(-8).map((r) => `${r.length}:${r.slice(0, 60)}`)
  const log = (() => {
    try {
      return readFileSync(join(userData, 'logs', 'main.log'), 'utf8').split('\n').filter((l) => /s_lead|Mail/.test(l)).slice(-6)
    } catch {
      return []
    }
  })()
  const drawn = read('claude', 'drawn').split('\n').filter(Boolean).slice(-5)
  // The sizes the app set Lead's terminal to, in order, and the size its view draws at.
  const set = await app.evaluate(() => globalThis.oyakataTestTerminalSizes?.s_lead ?? []).catch(() => [])
  const view = await leadTerminal.locator('.xterm-screen').evaluate((el) => `${el.clientWidth}x${el.clientHeight}`).catch(() => '?')
  const charWidth = await leadTerminal.locator('.xterm-rows > div').first().evaluate((el) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    return (r.getBoundingClientRect().width / Math.max(1, el.textContent?.length ?? 1)).toFixed(1)
  }).catch(() => '?')
  return `Lead ${await statusOf('Lead')}; set to ${JSON.stringify(set)}; view ${view} px, ${charWidth} px a character; drawn for ${JSON.stringify(drawn)}; rows ${JSON.stringify(shown)}; log ${JSON.stringify(log)}`
}
/** Waits until the first pane's terminal has kept its size (columns and rows) for a second. */
const consoleSettled = async (timeout = 15_000) => {
  const size = () => page.evaluate(() => {
    const screen = document.querySelector('.pane .xterm-screen')
    const rows = document.querySelectorAll('.pane .xterm-rows')[0]
    return `${screen?.clientWidth ?? 0}x${screen?.clientHeight ?? 0}:${rows?.childElementCount ?? 0}`
  })
  let last = await size()
  let since = Date.now()
  for (const end = Date.now() + timeout; Date.now() < end; ) {
    await new Promise((r) => setTimeout(r, 200))
    const now = await size()
    if (now !== last) [last, since] = [now, Date.now()]
    else if (Date.now() - since >= 1000) return true
  }
  return false
}
const run = async (command) => {
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.insertText(command)
  await page.keyboard.press('Enter')
}
/** A session's status as its row in the sidebar says it (Working, Done, Idle…). */
const statusOf = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
/** A picture of the window, taken from Electron (the window is hidden). */
const shot = (file) => captureWindow(app, file)

try {
  await page.waitForFunction(() => [...document.querySelectorAll('.pane .xterm-rows')].map((r) => r.textContent).join('|').includes('codex stand-in ready'), null, { timeout: 30_000 })
  await waitForConsole(/>\s*$|\$\s*$/)
  // Typed as a person (or an agent) would: the list names each session, with its status.
  await run('oyakata session list')
  check('session list names the sessions, with their agents and statuses', await waitForConsole(/"Codex lane"\s+Codex/), (await consoleText()).slice(-600))
  const listed = await consoleText()
  check('this session is marked, a shell says it cannot be sent to, one never started says so', /\* "Console"\s+Shell/.test(listed) && /this session; a shell: cannot be sent to/.test(listed) && /"Not started"\s+Codex\s+Not started/.test(listed), listed.slice(-600))

  // The rest asks the console's own address directly, as the command does.
  await run(process.platform === 'win32' ? 'Write-Output ("URL=" + $env:OYAKATA_CLI_URL + "=END")' : 'echo "URL=$OYAKATA_CLI_URL=END"')
  await waitForConsole(/URL=http\S+=END/)
  const cliUrl = /URL=(http\S+?)=END/.exec(await consoleText())?.[1] ?? ''
  const command = (...args) =>
    fetch(cliUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_console', cwd: userData, args }) }).then((r) => r.json())
  const send = (...args) => command('session', 'send', ...args)

  // To an agent at rest: typed in and sent at once, saying where it came from.
  // This stand-in never starts a turn for the first message. While the app waits before it
  // can type the next one, check the other commands and send to Claude Code.
  const sent = await send('--to', 'Codex lane', 'Hello codex\nsecond line')
  check('a message to an agent at rest is sent at once', sent.ok && sent.message === 'Sent to "Codex lane"', JSON.stringify(sent))
  check('typed into its input, as one paste', await until(() => read('codex', 'paste').includes('Hello codex\nsecond line')), read('codex', 'paste').slice(0, 300))
  check('saying which session it came from', read('codex', 'paste').startsWith('[Oyakata: a message sent with oyakata session send from the shell session "Console".]\n\nHello codex'), read('codex', 'paste').slice(0, 200))
  check('and sent with Enter', await until(() => read('codex', 'enter').length > 0))

  // `oyakata session rename --session`: another session's name, never one another session has.
  const renamed = await command('session', 'rename', '--session', 'Codex lane', 'Codex lane 2')
  check('rename --session renames another session', renamed.ok && /Renamed the session "Codex lane" to "Codex lane 2"/.test(renamed.message), JSON.stringify(renamed))
  check('the sidebar shows the new name', await until(async () => (await page.locator('.sidebar .session', { hasText: 'Codex lane 2' }).count()) >= 1))
  // The commands answer from the app's saved state, which follows the window a moment later.
  await until(async () => /"Codex lane 2"/.test((await command('session', 'list')).message ?? ''))
  const taken = await command('session', 'rename', '--session', 'Codex lane 2', 'lead')
  check('a name another session has is refused, in any case', taken.ok === false && /another session is named "Lead" already/.test(taken.message), JSON.stringify(taken))
  const takenBySelf = await command('session', 'rename', 'Lead')
  check('renaming itself to a name another has is refused too', takenBySelf.ok === false && /another session is named "Lead" already/.test(takenBySelf.message), JSON.stringify(takenBySelf))
  const back = await command('session', 'rename', '--session', 's_codex', 'Codex lane')
  check('and back again', back.ok === true, JSON.stringify(back))
  await until(async () => /"Codex lane"\s/.test((await command('session', 'list')).message ?? ''))

  // The listings a script reads: --json for the sessions, the workbenches, and a check the app answers.
  const asJson = await command('session', 'list', '--json')
  const rows = asJson.ok ? JSON.parse(asJson.message) : []
  check('session list --json gives each session as JSON, this one marked', Array.isArray(rows) && rows.some((r) => r.name === 'Console' && r.self === true && r.agent === 'shell' && r.canReceive === false) && rows.some((r) => r.name === 'Codex lane' && r.agent === 'codex'), JSON.stringify(asJson).slice(0, 400))
  const benches = await command('workbench', 'list', '--json')
  const benchRows = benches.ok ? JSON.parse(benches.message) : []
  check('workbench list --json names the workbench on screen with its sessions', benchRows.some((w) => w.active === true && w.sessions.some((s) => s.name === 'Console')), JSON.stringify(benches).slice(0, 400))
  // `oyakata workbench new` and `add`: sessions shown on a workbench made by a command, and the screen stays where it was.
  const madeBench = await command('workbench', 'new', '--name', 'Release', '--session', 'Lead', '--session', 'Codex lane')
  check('workbench new makes a workbench with the sessions', madeBench.ok && /^Made the workbench "Release" \(wb_\w+\) with 2 sessions$/.test(madeBench.message), JSON.stringify(madeBench))
  const releaseRow = async () => JSON.parse((await command('workbench', 'list', '--json')).message).find((w) => w.name === 'Release')
  check('the workbench is listed with those sessions and is not the one on screen', await until(async () => {
    const w = await releaseRow()
    return !!w && w.active === false && w.sessions.map((s) => s.name).sort().join() === 'Codex lane,Lead'
  }), JSON.stringify(await releaseRow()))
  check('the person still sees the workbench they were on', (await page.locator('.workbench-list li.on .wb-name').first().innerText()).trim() === 'Main')
  const addedBench = await command('workbench', 'add', 'release', '--session', 'Not started', '--session', 'Lead')
  check('workbench add shows another session and leaves one already there', addedBench.ok && /^Added "Not started" to the workbench "Release"; already there: "Lead"$/.test(addedBench.message), JSON.stringify(addedBench))
  check('the added session is on it', await until(async () => ((await releaseRow())?.sessions ?? []).some((s) => s.name === 'Not started')))
  const sameName = await command('workbench', 'new', '--name', 'RELEASE')
  check('a workbench name already taken is refused', sameName.ok === false && /named "RELEASE" already/.test(sameName.message), JSON.stringify(sameName))
  const noBench = await command('workbench', 'add', 'No such bench', '--session', 'Lead')
  check('a workbench that is not there is refused', noBench.ok === false && /no workbench is named/.test(noBench.message), JSON.stringify(noBench))
  const status = await command('status')
  check('status says the app is running and counts the sessions', status.ok && /^Oyakata is running: \d+ sessions? /.test(status.message), JSON.stringify(status))
  check('a listing takes nothing but --json', (await command('status', 'now')).ok === false)

  // `oyakata open`: a file named from where the command runs becomes a tab beside the session, and
  // what is shown stays; one that is not there is refused.
  writeFileSync(join(userData, 'opened-by-command.txt'), 'hello\n')
  const consoleTabBefore = await page.locator('.pane .tab.on').first().textContent().catch(() => '')
  const opened = await command('open', 'opened-by-command.txt')
  check('open says it opened the file', opened.ok && /^Opened .*opened-by-command\.txt beside "Console"/.test(opened.message), JSON.stringify(opened))
  check('the file is a tab beside the session', await until(async () => (await page.locator('.tab.file-tab', { hasText: 'opened-by-command.txt' }).count()) === 1))
  check('what is shown stays', ((await page.locator('.pane .tab.on').first().textContent().catch(() => '')) ?? '') === consoleTabBefore)
  check('opening it again says it is open already', (await command('open', 'opened-by-command.txt')).message.startsWith('Already open'))
  const missing = await command('open', 'nothing-here.txt')
  check('a file that is not there is refused', missing.ok === false && /not a file or folder that is there/.test(missing.message), JSON.stringify(missing))

  // What a session is doing now, as it says: a mark on its row, the words in the row's tooltip and the list.
  // The file's tab above changed the pane, so the shell's screen may still be redrawn at its new size;
  // its reply written meanwhile can be drawn over. Wait for the size to hold, then start on a clear screen.
  await consoleSettled()
  await run(process.platform === 'win32' ? 'Clear-Host' : 'clear')
  // Only the prompt is left on the screen (not the earlier output, which also ends at one).
  await waitForConsole(process.platform === 'win32' ? /^\s*PS [^>]*>\s*$/ : /^\s*[^$]*\$\s*$/)
  await run('oyakata session note "Reproducing the bug; trying a fix next"')
  check('session note says it noted', await waitForConsole(/Noted on "Console": Reproducing the bug; trying a fix next/), (await consoleText()).slice(-300))
  const consoleRow = page.locator('.sidebar .session', { hasText: 'Console' }).first()
  check(
    'the row shows the note in a line under its name, and in its tooltip',
    (await until(async () => (await consoleRow.locator('.s-note').count()) === 1)) && (await consoleRow.locator('.s-note').innerText()) === 'Reproducing the bug; trying a fix next' && (await consoleRow.locator('.s-note').boundingBox()).y >= (await consoleRow.locator('.s-title').boundingBox()).y + (await consoleRow.locator('.s-title').boundingBox()).height - 1 && /\nNote: Reproducing the bug; trying a fix next\n/.test((await consoleRow.getAttribute('title')) ?? ''),
    await consoleRow.getAttribute('title'),
  )
  mkdirSync(shotsDir, { recursive: true })
  await shot(join(shotsDir, 'session-note.png'))
  const withNote = await command('session', 'list')
  check('the list shows it under the session', withNote.ok && withNote.message.includes('(this session; a shell: cannot be sent to)\n      Reproducing the bug; trying a fix next'), withNote.message)
  const savedNote = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_console')?.note
  check('it is kept with the session', await until(() => savedNote() === 'Reproducing the bug; trying a fix next'), String(savedNote()))
  await run('oyakata session note --clear')
  check('--clear takes it away', await until(async () => (await consoleRow.locator('.s-note').count()) === 0) && (await until(() => savedNote() === undefined)))

  // Reading another session's conversation: its latest turns, the oldest first.
  const lead = await command('session', 'read', 'Lead', '--last', '3')
  check(
    'session read prints the latest turns of a session’s conversation, the oldest first',
    lead.ok &&
      lead.message.startsWith('"Lead" (Claude), Idle: its latest 3 turns, the oldest first.') &&
      lead.message.includes('--- answered ---\nFixed: the loader reads both formats.\n\n--- asked ---\nNow the docs\n\n--- answered ---\nThe docs say so now.') &&
      !lead.message.includes('Fix the loader'),
    JSON.stringify(lead).slice(0, 400),
  )
  check('a long answer is printed whole up to 4000 characters', lead.ok && lead.message.endsWith('The end.'), lead.message?.slice(-80))
  const noConversation = await command('session', 'read', 'Codex lane')
  check('one with no conversation yet says so', !noConversation.ok && /"Codex lane" has no conversation yet/.test(noConversation.message), JSON.stringify(noConversation))
  const shell = await command('session', 'read', 'Console')
  check('a shell has none to read', !shell.ok && /cannot be read; only those of Claude Code, Codex, Grok Build and Antigravity can/.test(shell.message), JSON.stringify(shell))

  // The agents are told of the command, for their session alone: Claude Code loads the app's
  // plugin, Codex gets a pointer in its developer instructions, unless its settings set their own.
  const started = (who) => read(who, 'argv').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const claudeArgs = started('claude')[0]?.args ?? []
  const pluginDir = claudeArgs[claudeArgs.indexOf('--plugin-dir') + 1] ?? ''
  check(
    'Claude Code is started with the app’s plugin, for this session alone',
    claudeArgs.includes('--plugin-dir') && existsSync(join(pluginDir, '.claude-plugin', 'plugin.json')) && readFileSync(join(pluginDir, 'skills', 'sessions', 'SKILL.md'), 'utf8').includes('oyakata session send --to'),
    JSON.stringify(claudeArgs),
  )
  const codexRuns = started('codex')
  const laneArgs = codexRuns.find((r) => !r.cwd.includes('own-settings'))?.args ?? []
  check('Codex is given the pointer to the guide', laneArgs.includes("developer_instructions='This session runs inside Oyakata, an app running coding agents of several vendors side by side. The oyakata command on your PATH lets you work with the other sessions: list them, send one a message, read what one answered, be told when one finishes, start one, archive one you started, rename this session or another, or note what you are doing now. It also lists file tabs, scheduled tasks, work items and worktrees. Run oyakata guide before you use it. A message starting with [Oyakata: was typed in by the app, from another session or the app itself, not by the person you work for.'"), JSON.stringify(laneArgs))
  const ownArgs = codexRuns.find((r) => r.cwd.includes('own-settings'))?.args
  check('a Codex whose own settings set developer instructions keeps them (none given)', !!ownArgs && !ownArgs.some((a) => a.includes('developer_instructions')), JSON.stringify(ownArgs))
  const guide = await command('guide')
  check('oyakata guide prints the guide', guide.ok && guide.message.startsWith('# Working with other sessions in Oyakata'), guide.message?.slice(0, 80))

  // Refused: who is not there, not running, itself, a shell.
  const nobody = await send('--to', 'Nobody', 'hi')
  check('a session not there is refused', !nobody.ok && /no session is named "Nobody"/.test(nobody.message), JSON.stringify(nobody))
  const idle = await send('--to', 'Not started', 'hi')
  check('a session not running is refused', !idle.ok && /"Not started" is not running; start it first/.test(idle.message), JSON.stringify(idle))
  const itself = await send('--to', 'Console', 'hi')
  check('a session cannot send to itself', !itself.ok && /itself/.test(itself.message), JSON.stringify(itself))

  // While Claude Code works, a screen of its own over its input box: the message is held, saying
  // so; once the box is back, it goes into the turn under way, as one sent meanwhile.
  cue('claude', 'work')
  check('the Claude stand-in works', await until(async () => (await statusOf('Lead')) === 'Working'), String(await statusOf('Lead')))
  await menuOverLead()
  // Tried again every second meanwhile, so more than once while nothing may be typed.
  await shortenMainWaits(app, { [MID_TURN_AGAIN_MS]: 1_000 })
  const held = await send('--to', 'Lead', '--message', 'Wait for me')
  check(
    'a message to Claude Code at work, its input box covered, is held, saying so',
    held.ok && held.message.startsWith('Held for "Lead": typed in once its input box is free (into the turn it is working on) or its turn is over'),
    JSON.stringify(held),
  )
  await page.waitForTimeout(2500)
  check('nothing is typed over the screen', !read('claude', 'paste').includes('Wait for me'))
  cue('claude', 'close')
  check('once its box is back, it is typed in and sent, as it works on', await until(() => read('claude', 'queued').includes('Wait for me'), 30_000), read('claude', 'paste').slice(0, 300))
  await shortenMainWaits(app, {})
  check('into the turn under way: no turn of its own', (await statusOf('Lead')) === 'Working', String(await statusOf('Lead')))
  cue('claude', 'stop')

  // An agent answers with the command: Codex to the Claude stand-in, as from the Codex session,
  // watching it first (a session it did not start), to be told when the turn it starts is over.
  // The stand-in sent no hooks for the first message: the app lets the next one in once the while a
  // turn has to start is over.
  await advanceMainTime(app, TURN_START_MS)
  const asks = await send('--to', 'Codex lane', 'watch please, then answer please')
  check('a third message goes', asks.ok, JSON.stringify(asks))
  check('Codex watches Lead with the command', await until(() => /Watching "Lead": this session is told the next time it finishes its turn or waits for a person/.test(read('codex', 'sent')), 45_000), read('codex', 'sent'))
  check('Codex sends its answer with the command', await until(() => /Sent to "Lead"/.test(read('codex', 'sent')), 45_000), read('codex', 'sent'))
  check(
    'it reaches the Claude stand-in, saying it came from the Codex session and how to answer it',
    await until(() => read('claude', 'paste').includes('codex says hi')) &&
      read('claude', 'paste').includes('[Oyakata: a message from the session "Codex lane" (Codex), another agent, not the person you work for.') &&
      read('claude', 'paste').includes('If it asks for an answer, send one with: oyakata session send --to "Codex lane" --message "..."]'),
    read('claude', 'paste').slice(-400),
  )
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  check(
    'once Lead’s turn is over, Codex is told, as the one watching it',
    await until(() => read('codex', 'paste').includes('[Oyakata: the session "Lead" (Claude) you watch finished its turn.'), 45_000),
    read('codex', 'paste').slice(-400),
  )
  // Told once: Lead's next turn tells it nothing (checked at the end, long after).
  await until(async () => (await statusOf('Lead')) === 'Done', 10_000)
  cue('claude', 'work')
  await until(async () => (await statusOf('Lead')) === 'Working')
  // At work, its input box free: a message goes into the turn under way at once, the answer saying
  // so. A minute on, so the console's messages sent above count no more; and over 5 seconds after
  // the app last typed there (Codex's answer, above), as keys pressed there count as someone typing
  // for that long, the app's own as well.
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  await advanceMainTime(app, 61_000)
  const joined = await send('--to', 'Lead', '--message', 'Join the turn')
  const joinedAtOnce = joined.ok && joined.message === 'Sent to "Lead", into the turn it is working on'
  check('a message to Claude Code at work goes into the turn it is working on', joinedAtOnce, joinedAtOnce ? '' : `${JSON.stringify(joined)}; ${await leadFacts()}`)
  const joinedQueued = await until(() => read('claude', 'queued').includes('Join the turn'))
  check('typed into its input box and sent with Enter once it shows there', joinedQueued, joinedQueued ? '' : await leadFacts())
  check('once only', (read('claude', 'paste').match(/Join the turn/g) ?? []).length === 1)

  // A permission prompt comes while the message is still in the box: Claude Code waits for those words
  // to be sent, so they are, with one Enter that answers nothing.
  cue('claude', 'ask-on-paste')
  if (!(await until(() => !existsSync(out('claude', 'cue')), 5_000))) throw new Error('Claude did not take the ask-on-paste cue')
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  const enters = () => read('claude', 'enter').split('\n').filter(Boolean).length
  const aheadFrom = enters()
  const ahead = send('--to', 'Lead', '--message', 'Ahead of the prompt')
  const aheadSent = await until(() => read('claude', 'queued').includes('Ahead of the prompt'), 20_000)
  check('a message a permission prompt waits for is sent', aheadSent, aheadSent ? '' : await leadFacts())
  const aheadReply = await ahead
  check('its sender is told it went into the turn', aheadReply.ok && aheadReply.message === 'Sent to "Lead", into the turn it is working on', JSON.stringify(aheadReply))
  // The prompt can be answered from the moment the words went, its screen drawn only later.
  await sleep(2000)
  check('with one Enter, the prompt left to be answered', enters() === aheadFrom + 1 && !read('claude', 'entered-over') && !read('claude', 'answered'), `${enters() - aheadFrom}; over the prompt: ${read('claude', 'entered-over')}`)
  cue('claude', 'answered-elsewhere')
  await until(() => !existsSync(out('claude', 'cue')), 5_000)
  cue('claude', 'work')
  await until(async () => (await statusOf('Lead')) === 'Working')
  // So the message sent here does not count against those sent below.
  await advanceMainTime(app, 61_000)

  // A screen of its own comes over the box as Enter is pressed, the message left in the box. Answered
  // elsewhere (as from the chat), no key pressed in the terminal, and the box back as it was: the
  // message goes. Answered with keys in the terminal, and words typed into the box at once (drawn
  // there a moment later, as Claude Code at work does): where the keys went is not known for sure,
  // so it is never sent, left in the box for them, nor typed in again.
  const leadKeys = leadTerminal.locator('.xterm-helper-textarea')
  const covers = () => read('claude', 'covered').split('\n').filter(Boolean).length
  cue('claude', 'cover-on-enter')
  if (!(await until(() => !existsSync(out('claude', 'cue')), 5_000))) throw new Error('Claude did not take the cover-on-enter cue')
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  const overAnswer = send('--to', 'Lead', '--message', 'Answered over')
  check('a screen of its own comes over the box as Enter is pressed', await until(() => covers() === 1, 20_000), read('claude', 'paste').slice(-200))
  await sleep(1500)
  cue('claude', 'answered-elsewhere')
  check('answered elsewhere, the box back as it was: it goes into the turn', await until(() => read('claude', 'queued').includes('Answered over'), 20_000), read('claude', 'queued').slice(-200))
  check('its sender is answered', (await overAnswer).ok, JSON.stringify(await overAnswer))
  await until(() => !existsSync(out('claude', 'cue')), 5_000)
  cue('claude', 'cover-on-enter')
  if (!(await until(() => !existsSync(out('claude', 'cue')), 5_000))) throw new Error('Claude did not take the cover-on-enter cue')
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  const typedOver = send('--to', 'Lead', '--message', 'Typed over')
  check('a screen comes over the box again', await until(() => covers() === 2, 20_000), read('claude', 'paste').slice(-200))
  const entersThen = read('claude', 'enter').length
  // A person answers once the screen shows, the app having seen it over the box by then.
  await sleep(1500)
  await leadKeys.focus()
  await page.keyboard.type('1zz')
  check('answered in the terminal, and words typed into the box at once', await until(() => read('claude', 'answered').split('\n').filter(Boolean).length === 1, 10_000))
  await typedOver
  // Past the while the app gives an Enter to be taken before it presses another.
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  await sleep(2000)
  check('it is never sent with their words, left in the box', read('claude', 'enter').length === entersThen && !read('claude', 'queued').includes('Typed over'), read('claude', 'queued').slice(-200))
  // One cue at a time: the stand-in reads it every tenth of a second.
  cue('claude', 'clear-box')
  await until(() => !existsSync(out('claude', 'cue')), 5_000)
  cue('claude', 'stop')
  const watchedFromShell = await command('session', 'watch', 'Lead')
  check('a shell cannot watch (what it is told would run as a command)', !watchedFromShell.ok && /a shell cannot watch/.test(watchedFromShell.message), JSON.stringify(watchedFromShell))
  await until(async () => (await statusOf('Lead')) === 'Done', 10_000)
  await sleep(2500)
  check('nor typed in again, once its turn is over', (read('claude', 'paste').match(/Typed over/g) ?? []).length === 1, read('claude', 'paste').slice(-300))

  // At rest, its screen showing choices of its own (a notice Claude Code shows; its terminal may be
  // hidden behind the chat, where nobody sees it): a message from Codex waits, the answer saying
  // why; a while later Codex is told once it is still held, and why; it goes once the choice is made.
  await until(async () => (await statusOf('Lead')) === 'Done', 10_000)
  await menuOverLead()
  const codexUrl = readFileSync(join(userData, 'url.s_codex.txt'), 'utf8')
  const asCodex = (...args) =>
    fetch(codexUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_codex', cwd: userData, args }) }).then((r) => r.json())
  // A minute on, so the messages sent above count no more.
  await advanceMainTime(app, 61_000)
  // Not taken in time, so the command's own wait is seen to its end; and tried again more often from here.
  await shortenMainWaits(app, { [ANSWER_WITHIN_MS]: 1_500, [AGAIN_MS]: 500 })
  const behind = await asCodex('session', 'send', '--to', 'Lead', '--message', 'Behind the choice')
  check(
    'a message to one at rest behind choices of its own is held, the answer saying why',
    behind.ok && behind.message === 'Held for "Lead": typed in once its prompt is free (its screen shows a menu or a question of its own, to be answered in its terminal); this session is told when it is',
    JSON.stringify(behind),
  )
  check('nothing is typed into the choices', !read('claude', 'paste').includes('Behind the choice'))
  const stillHeld = () => (read('codex', 'paste').match(/is still held, though it is at rest: its screen shows a menu or a question of its own, to be answered in its terminal\./g) ?? []).length
  check('not told again at once', stillHeld() === 0, read('codex', 'paste').slice(-300))
  await advanceMainTime(app, 5 * 60_000)
  check(
    'five minutes on, Codex is told it is still held, and why',
    await until(() => stillHeld() === 1 && read('codex', 'paste').includes('[Oyakata: your message to the session "Lead" (sent at '), 20_000),
    read('codex', 'paste').slice(-400),
  )
  // Nothing holds another one back from Codex: the keys of the first are aged, and its turn is over.
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  await sleep(2500)
  check('once only, though tried again several times', stillHeld() === 1, String(stillHeld()))
  await shortenMainWaits(app, {})
  const entersAtChoice = read('claude', 'enter').length
  cue('claude', 'close')
  // With its Enter: one coming late would be counted below, as the agent works on.
  check(
    'once the choice is made, it goes in',
    await until(() => read('claude', 'paste').includes('Behind the choice') && read('claude', 'enter').length > entersAtChoice, 20_000),
    read('claude', 'paste').slice(-300),
  )
  check('and Codex is told it did', await until(() => /your message to the session "Lead" \(sent at [^)]*held while it was busy\) has been typed in there now/.test(read('codex', 'received')), 20_000), read('codex', 'paste').slice(-300))

  // One that stops first, as it works, the message typed into its input box and Enter not pressed
  // yet: never said to have gone in; held, not delivered, and its sender (an agent) told so.
  // Done may still be from the previous turn until the pasted message's start hook arrives.
  if (!(await until(async () => read('claude', 'finished').includes('Behind the choice') && (await statusOf('Lead')) === 'Done'))) {
    throw new Error('Lead did not finish the message sent after closing the menu')
  }
  cue('claude', 'work')
  if (!(await until(async () => (await statusOf('Lead')) === 'Working'))) throw new Error('Lead did not start the next turn')
  cue('claude', 'die-on-paste')
  if (!(await until(() => !existsSync(out('claude', 'cue')), 5_000))) throw new Error('Claude did not take the die-on-paste cue')
  const entersBefore = read('claude', 'enter').length
  const wentIn = () => (read('codex', 'paste').match(/your message to the session "Lead" \([^)]*\) has been typed in there now/g) ?? []).length
  const wentInBefore = wentIn()
  // The console's 3 a minute are spent: once a minute has passed, Codex is asked again, and its
  // answer to Lead, at work, is typed in.
  await advanceMainTime(app, 61_000)
  // The previous notice reached Codex with its Enter. Age those keys before the next command.
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  const again = await send('--to', 'Codex lane', 'answer please')
  check('after a minute, messages go again', again.ok, JSON.stringify(again))
  check('the answer is typed into Lead as it works', await until(() => (read('claude', 'paste').match(/codex says hi/g) ?? []).length === 2, 30_000), read('claude', 'paste').slice(-300))
  check(
    'Lead ends before its Enter: the answer is held, never said to have gone into the turn',
    (await until(() => (read('codex', 'sent').match(/Held for "Lead"/g) ?? []).length === 1, 20_000)) && !read('codex', 'sent').includes('Sent to "Lead", into the turn'),
    read('codex', 'sent'),
  )
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  check(
    'Lead stops first: its sender is told the message was not delivered',
    await until(() => read('codex', 'received').includes('[Oyakata: your message to the session "Lead" was not delivered: it stopped before it could take it.]'), 45_000),
    read('codex', 'paste').slice(-300),
  )
  check('nor told it went in', wentIn() === wentInBefore, String(wentIn()))
  check('and Lead never got it: no Enter after it', read('claude', 'enter').length === entersBefore)
  check('the one watching was told once only', (read('codex', 'paste').match(/you watch finished its turn/g) ?? []).length === 1, String((read('codex', 'paste').match(/you watch finished its turn/g) ?? []).length))

  // A session started with --report tells the one that started it when it finishes a turn, with its answer.
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  const start = await send('--to', 'Codex lane', 'start please')
  check('Codex is asked to start a session that reports', start.ok, JSON.stringify(start))
  check(
    'Codex starts it with the command, which says it will report',
    await until(() => /Started "Worker"[\s\S]*it tells this session each time it finishes a turn or waits for a person/.test(read('codex', 'started')), 60_000),
    read('codex', 'started'),
  )
  // Its first message in, the time it takes to be ready is over: Codex's own keys are aged now.
  await until(() => read('claude', 'paste').includes('report test'), 60_000)
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  check(
    'once the new session finishes its turn, Codex is told so, with its answer',
    await until(() => read('codex', 'paste').includes('[Oyakata: the session "Worker" (Claude) you started finished its turn. Its answer:]\n\nWorker answer: all done.'), 60_000),
    read('codex', 'paste').slice(-400),
  )
  check('nor does the first turn of a session an agent started with a message', (await finishedNotes('Worker')) === 0, String(await finishedNotes('Worker')))
  const savedWorker = (matches) => until(() => {
    const worker = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.title === 'Worker')
    return worker && matches(worker)
  })
  check('the new session stays unread for its caller alone', await savedWorker((s) => s.unread && s.unreadForAgent && s.askedByAgent && !s.yourTurnAt))
  // Even from a shell this is session mail. Let the first turn age past the input and notification gaps.
  await advancePageTime(page, 6000)
  await advanceMainTime(app, 6000)
  const mine = await send('--to', 'Worker', '--wait', '--timeout', '60', 'my own question')
  check('a shell waits for the answer to its own message', mine.ok && mine.message === 'Answer to the follow-up.', JSON.stringify(mine))
  check('a message from a shell is still session mail', await savedWorker((s) => s.unreadForAgent && !s.personReply && !s.yourTurnAt))
  check('its reply does not notify', (await finishedNotes('Worker')) === 0)
  // That turn is reported to Codex too: told before the clock is moved on below, so nothing of it holds up what follows.
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  check('and is reported to Codex', await until(() => read('codex', 'received').includes('Answer to the follow-up.'), 30_000), read('codex', 'paste').slice(-300))
  const fromShell = await command('session', 'new', '--agent', 'claude', '--report')
  check('a shell cannot ask for reports (they would run as commands)', !fromShell.ok && /--report tells an agent; this session is a shell/.test(fromShell.message), JSON.stringify(fromShell))

  const own = await asCodex('session', 'archive', 's_codex')
  check('a session cannot archive itself', !own.ok && own.message.includes('itself'))
  const unrelated = await command('session', 'archive', 'Worker')
  check('only the starter can archive Worker', !unrelated.ok && unrelated.message.includes('did not start'))
  const away = await asCodex('session', 'archive', 'Worker')
  check('the finished worker is archived with its conversation', away.ok && await savedWorker((s) => s.archived && s.startedById === 's_codex'), JSON.stringify(away))
  await page.locator('.archive-undo').getByRole('button', { name: 'Undo', exact: true }).click()
  check('Undo restores the same worker', await savedWorker((s) => !s.archived && s.startedById === 's_codex'))

  // One that is stopped from outside (closed, or restarted: both kill it) while a message waits
  // for it: the sender is told it was not delivered, as when it ends by itself.
  const leadStarts = () => started('claude').filter((entry) => entry.sessionId === 's_lead').length
  const startsBefore = leadStarts()
  await page.locator('.pane-head button', { hasText: 'Restart' }).first().click()
  // Started again, it has no turn yet: one turn, as above, brings it to rest.
  if (!(await until(() => leadStarts() > startsBefore, 30_000))) throw new Error('Lead was not started again')
  if (!(await cueUntil('claude', 'work', async () => (await statusOf('Lead')) === 'Working'))) throw new Error('Lead did not start again')
  if (!(await cueUntil('claude', 'stop', async () => (await statusOf('Lead')) === 'Done'))) throw new Error('Lead did not come to rest')
  await menuOverLead()
  const notDelivered = () => (read('codex', 'received').match(/your message to the session "Lead" was not delivered: it stopped before it could take it\./g) ?? []).length
  const notDeliveredBefore = notDelivered()
  await advanceMainTime(app, 61_000)
  await shortenMainWaits(app, { [ANSWER_WITHIN_MS]: 1_500 })
  const heldForKill = await asCodex('session', 'send', '--to', 'Lead', '--message', 'Held when killed')
  check('a message to Lead behind its own choices is held', heldForKill.ok && /^Held for "Lead"/.test(heldForKill.message), JSON.stringify(heldForKill))
  const watching = await asCodex('session', 'watch', 'Lead')
  check('Codex watches Lead', watching.ok, JSON.stringify(watching))
  const toldItStopped = () => read('codex', 'received').includes('[Oyakata: the session "Lead" (Claude) you watch stopped before it finished a turn.]')
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  await shortenMainWaits(app, { [TURN_START_MS]: 500 })
  await page.evaluate(() => window.oyakata.kill('s_lead'))
  // Codex is told both, each on its own: the second once the first is out of the way.
  await until(() => notDelivered() > notDeliveredBefore || toldItStopped(), 30_000)
  await advancePageTime(page, MAIL_AFTER_INPUT_MS)
  await advanceMainTime(app, TURN_START_MS)
  check(
    'Lead is stopped from outside: its sender is told the message was not delivered',
    await until(() => notDelivered() === notDeliveredBefore + 1, 30_000),
    read('codex', 'received').slice(-300),
  )
  check(
    'and the one watching it is told it stopped',
    await until(toldItStopped, 30_000),
    read('codex', 'received').slice(-300),
  )
  await sleep(2000)
  check('once only, and never typed in', notDelivered() === notDeliveredBefore + 1 && !read('claude', 'paste').includes('Held when killed'), String(notDelivered()))

  // A session none chose a permission mode for runs in its agent's own default. Set only in its
  // folder's settings, that came with the folder: it may do no more than asking first.
  // Each asked at its own address, as its agent would: started from the list, its stand-in writes it.
  const urlOf = async (id, title) => {
    await page.locator('.sidebar .session', { hasText: title }).first().click()
    const file = join(userData, `url.${id}.txt`)
    await until(() => existsSync(file) && readFileSync(file, 'utf8').startsWith('http'), 30_000)
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  }
  const urls = { s_folder: await urlOf('s_folder', 'Folder settings'), s_plain: await urlOf('s_plain', 'Nothing chosen') }
  const as = (id, cwd, ...args) =>
    fetch(urls[id], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, cwd, args }) }).then((r) => r.json())
  const fromFolder = await as('s_folder', folderWithSettings, 'session', 'new', '--agent', 'codex', '--name', 'From the folder')
  check('a default set only in the folder’s settings starts nothing looser than asking', fromFolder.ok && /\(Codex, Read only\)/.test(fromFolder.message), JSON.stringify(fromFolder))
  const folderSends = await as('s_folder', folderWithSettings, 'session', 'send', '--to', 'Codex lane', '--message', 'hi')
  check('nor sends to one that may do more, as it runs commands unasked', !folderSends.ok && /may do more than this session/.test(folderSends.message), JSON.stringify(folderSends))
  const folderBench = await as('s_folder', folderWithSettings, 'workbench', 'add', 'Release', '--session', 'Codex lane')
  check('nor puts one that may do more on a workbench', !folderBench.ok && /may do more than this session/.test(folderBench.message) && /cannot move it/.test(folderBench.message), JSON.stringify(folderBench))
  const folderBenchNew = await as('s_folder', folderWithSettings, 'workbench', 'new', '--name', 'Folder bench', '--session', 'Codex lane')
  check('nor makes a workbench with one', !folderBenchNew.ok && /may do more than this session/.test(folderBenchNew.message), JSON.stringify(folderBenchNew))
  check('and no workbench was made', !JSON.parse((await command('workbench', 'list', '--json')).message).some((w) => w.name === 'Folder bench'))
  // Set in the person's own settings never to ask: what it starts is not brought down.
  writeFileSync(join(userData, 'claude-home', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))
  const fromOwn = await as('s_plain', userData, 'session', 'new', '--agent', 'codex', '--name', 'From my settings')
  check('a default set in the person’s own settings starts Codex in its own default', fromOwn.ok && /\(Codex, Workspace\)/.test(fromOwn.message) && !/not the default/.test(fromOwn.message), JSON.stringify(fromOwn))
  const claudeFromOwn = await as('s_plain', userData, 'session', 'new', '--agent', 'claude', '--name', 'Claude from my settings')
  check('and Claude Code in the default those settings set, as started by hand', claudeFromOwn.ok && /\(Claude, Bypass permissions\)/.test(claudeFromOwn.message), JSON.stringify(claudeFromOwn))
  // One whose process ended, or that could not start, reads as its page shows it: exited.
  // The start is asked as a page asks it; the app refuses one in a folder that is not there.
  const refused = await page.evaluate((cwd) => window.oyakata.spawn({ sessionId: 's_gone', vendor: 'claude', cwd, command: 'claude', cols: 80, rows: 24 }), join(userData, 'gone'))
  check('a start in a folder that is not there is refused', !refused.ok, JSON.stringify(refused))
  const listedStatus = async (name) => JSON.parse((await as('s_plain', userData, 'session', 'list', '--json')).message).find((s) => s.name === name)?.status
  check('one that could not start is listed as exited', await until(async () => (await listedStatus('No folder')) === 'exited'), String(await listedStatus('No folder')))
  const toGone = await as('s_plain', userData, 'session', 'send', '--to', 'No folder', '--message', 'hi')
  check('and a message to it is refused, saying it is not running', !toGone.ok && /"No folder" is not running; start it first/.test(toGone.message), JSON.stringify(toGone))
  // Over 3 a minute from one session, a message is held for its turn, and goes in by itself, once.
  await advanceMainTime(app, 61_000)
  for (const n of [1, 2, 3]) {
    const within = await send('--to', 'Codex lane', `number ${n}`)
    check(`message ${n} of a minute is taken`, within.ok && !/goes in about/.test(within.message), JSON.stringify(within))
  }
  const fourth = await send('--to', 'Codex lane', 'number four')
  check('a fourth is held, saying when it goes', fourth.ok && /^Held for "Codex lane": goes in about \d+ seconds, .*no need to send it again$/.test(fourth.message), JSON.stringify(fourth))
  check('and has not gone in', !read('codex', 'paste').includes('number four'))
  await advancePageTime(page, 61_000)
  await advanceMainTime(app, 61_000)
  // The clock was moved on, not the wait for it: the next one sent looks at whose turn it is.
  await send('--to', 'Codex lane', 'number five')
  check('it goes in when its turn comes, before the one sent after it', await until(() => {
    const got = read('codex', 'paste')
    return got.includes('number four') && got.includes('number five') && got.indexOf('number four') < got.indexOf('number five')
  }, 90_000), read('codex', 'paste').slice(-400))
  check('and once', (read('codex', 'paste').match(/number four/g) ?? []).length === 1)
  await page.locator('.sidebar .session', { hasText: 'Console' }).first().click()
  await page.locator('.pane', { hasText: 'Console' }).locator('.xterm-helper-textarea').first().focus()
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  check('one whose process ended is listed as exited', await until(async () => (await listedStatus('Console')) === 'exited'), String(await listedStatus('Console')))
  const list = (await as('s_plain', userData, 'session', 'list')).message
  check('in the text list too, one never started still saying so', /"Console"\s+Shell\s+Exited/.test(list) && /"Not started"\s+Codex\s+Not started/.test(list), list)

  // Each running before the app closes, so none is left starting.
  for (const made of [fromFolder, fromOwn, claudeFromOwn]) if (made.started) await until(() => existsSync(join(userData, `url.${made.started}.txt`)), 30_000)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
