// End-to-end check of how messages from `oyakata session send` go in: several held for an agent at
// work go in together, as one, once its turn is over, and each sender told they were held is told
// they went in; a Codex chat (through its app-server) takes a message in the middle of its turn
// (turn/steer), and one it refuses there goes in once the turn is over. Drives a build of the app
// with Playwright.
//
//   pnpm build && node e2e/mail-steer.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Four panes: a Codex chat whose app-server is a stand-in (its
// turns last until the test says), and three stand-ins for Claude Code ("Lead", "Helper", "Other"),
// their turns told through the app's real hooks. Each writes down what is pasted into it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime, shortenMainWaits } from './testClock.mjs'
import { closeApp, giveCue, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('steer-')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')
const cue = (who, what) => giveCue(out(who, 'cue'), what)
const THREAD = '0a0b0c0d-2222-7222-8333-944455566677'

// The app's own waits that this check has to see the end of, shorter here where it does (see
// slowWaits), each in the place it has among the others: the command answers that its message is held
// (ANSWER_WITHIN_MS in sessionMail.ts) before Codex's time to say it took one is over (STEER_ANSWER_MS
// in codexAppServerSessions.ts), and a slow Codex says so only after that.
const ANSWER_WITHIN_MS = 7_000
const STEER_ANSWER_MS = 10_000
const SHORT_ANSWER_WITHIN_MS = 800
const SHORT_STEER_ANSWER_MS = 1_600
const SLOW_REPLY_MS = 2_800

// Codex's app-server, a stand-in: a turn whose message says "work long" lasts until the test says
// 'finish'; any other ends at once. A message into the turn under way is taken, unless it says
// "refuse". Everything the app sends is written down.
const sentLog = join(userData, 'codex.sent.log')
const argsLog = join(userData, 'codex.args.log')
const turnsOverLog = join(userData, 'codex.turns-over.log')
const refusalLog = join(userData, 'codex.refused.log')
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(
  fakeCodex,
  `import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
// The app also runs the command to ask about sign-in: no start of a session, so it leaves no trace.
if (args[0] === 'login') process.exit(0)
if (!args.includes('app-server')) setInterval(() => {}, 1000)
if (args.includes('app-server')) appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
const out = (...all) => process.stdout.write(all.map((o) => JSON.stringify(o) + '\\n').join(''))
let n = 0
let turn = null
const complete = () => {
  if (!turn) return
  const done = turn
  turn = null
  appendFileSync(${JSON.stringify(turnsOverLog)}, JSON.stringify({ id: done }) + '\\n')
  out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id: done, status: 'completed', error: null } } })
}
setInterval(() => {
  const cue = ${JSON.stringify(out('codex', 'cue'))}
  // The app starts this command for other questions too: only the one with something under way takes a cue.
  if ((!turn && !acknowledge && !refuseStart) || !existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'finish') complete()
  if (what === 'ack') acknowledge?.()
  if (what === 'refuse-start') refuseStart?.()
}, 100)
let acknowledge
let refuseStart
let refusedStart = false
let rest = ''
if (args.includes('app-server')) process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify({ ...m, receivedAt: Date.now() }) + '\\n')
    const text = (m.params?.input ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: '${THREAD}', cwd: m.params.cwd }, model: 'stand-in' } })
    else if (m.method === 'turn/start') {
      const accept = () => {
        acknowledge = undefined
        turn = 'turn-' + ++n
        // Both at once: the app hears that the turn started before it has noted that its message was taken.
        out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } }, { method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
        if (!text.includes('work long')) setTimeout(complete, 300)
      }
      if (text.includes('wait for start acknowledgement')) acknowledge = accept
      else if (text.includes('retry with its options') && !refusedStart) refuseStart = () => {
        refusedStart = true
        refuseStart = undefined
        out({ id: m.id, error: { code: -32600, message: 'temporarily unavailable' } })
      }
      else accept()
    } else if (m.method === 'thread/compact/start') {
      // The conversation compacted as a turn of its own, lasting until the test says 'finish'.
      out({ id: m.id, result: {} })
      turn = 'compact-' + ++n
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
    } else if (m.method === 'turn/steer') {
      // Taken, or refused, but said only after the app has stopped waiting for it.
      if (text.includes('slow answer')) setTimeout(() => out({ id: m.id, result: { turnId: m.params.expectedTurnId } }), ${SLOW_REPLY_MS})
      else if (text.includes('slow refusal') || text.includes('refused late')) setTimeout(() => {
        const repliedAt = Date.now()
        out({ id: m.id, error: { code: -32600, message: 'no turn to steer' } })
        appendFileSync(${JSON.stringify(refusalLog)}, JSON.stringify({ id: m.id, repliedAt }) + '\\n')
      }, ${SLOW_REPLY_MS})
      // Never answered: the app-server stops soon, well before the app stops waiting for it.
      else if (text.includes('never answered')) setTimeout(() => process.exit(0), 2_000)
      // Neither taken nor refused, ever.
      else if (text.includes('no answer')) {
        /* nothing */
      }
      else if (text.includes('refuse') || m.params.expectedTurnId !== turn) out({ id: m.id, error: { code: -32600, message: 'no turn to steer' } })
      else out({ id: m.id, result: { turnId: turn } })
    } else if (m.method === 'turn/interrupt') {
      out({ id: m.id, result: {} })
      complete()
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`,
)
const readLog = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
const sent = () => readLog(sentLog)
const textOf = (m) => (m.params?.input ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('')

// Claude Code, a stand-in: draws its input box, tells its turns through the hooks, works on while
// the test says, and writes down (under its session's ID) what is pasted, and its command's address.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
// The app also runs the command to ask about sign-in: no start of a session, so it leaves no trace.
if (args[0] === 'auth') process.exit(0)
const who = process.env.OYAKATA_SESSION_ID
const out = (what) => join(process.env.OYAKATA_E2E_OUT, who + '.' + what + '.txt')
writeFileSync(out('url'), process.env.OYAKATA_CLI_URL ?? '')
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const hook = (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in-' + who }) }).catch(() => {}) : Promise.resolve()
}
const box = () => {
  const width = process.stdout.columns || 80
  const rule = '\\u2500'.repeat(width)
  process.stdout.write('\\r\\n' + rule + '\\u276f ' + '\\x1b[2mTry "fix typecheck errors"\\x1b[22m' + '\\r\\n' + rule + '  [model]\\r\\n')
}
// Helper takes single-line notices as plain text. Lead still needs bracketed paste for bundles.
const pasteMode = who === 's_helper' ? '\\x1b[?2004l' : '\\x1b[?2004h'
process.stdout.write(pasteMode + 'claude stand-in ready\\r\\n')
box()
let buf = ''
let working = false
let pasted = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  if (buf.includes('\\x1b[200~') && !buf.includes('\\x1b[201~')) return
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0) {
    pasted = buf.slice(0, end).replace(/^[\\s\\S]*\\x1b\\[200~/, '')
    appendFileSync(out('paste'), pasted + '\\n====\\n')
    buf = buf.slice(end + 6)
  }
  // After a restart a notice can arrive before bracketed paste is active.
  const enter = buf.indexOf('\\r')
  if (enter < 0) return
  const plain = who !== 's_lead' && !pasted ? buf.slice(0, enter) : ''
  const sent = pasted || plain
  buf = ''
  pasted = ''
  if (!sent.trim()) return
  if (plain) appendFileSync(out('paste'), plain + '\\n====\\n')
  appendFileSync(out('enter'), sent + '\\n====\\n')
  process.stdout.write('\\r\\n(got it)\\r\\n')
  void hook('UserPromptSubmit').then(() => {
    if (!working) setTimeout(() => void hook('Stop').then(box), 300)
  })
})
setInterval(() => {
  const cue = out('cue')
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  // A long turn, its input box covered meanwhile (a screen of its own over it): what is sent for
  // it waits for the turn's end (session-send checks one going into a turn as it works).
  if (what === 'work') {
    working = true
    process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[Hworking...\\r\\n')
    void hook('UserPromptSubmit')
  }
  if (what === 'stop') {
    working = false
    void hook('Stop').then(box)
  }
}, 100)
`,
)

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
const claude = (id, title, createdAt) => ({ id, vendor: 'claude', cwd: work, title, createdAt, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex chat', createdAt: 4, view: 'chat', chatOnly: true, launch: { permission: 'full-access' }, chosenPermission: 'full-access' },
      claude('s_lead', 'Lead', 3),
      claude('s_helper', 'Helper', 2),
      claude('s_other', 'Other', 1),
    ],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1, 1], children: [pane('p_1', 's_codex'), pane('p_2', 's_lead'), pane('p_3', 's_helper'), pane('p_4', 's_other')] },
      },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${standIn}' claude`, codex: `node '${fakeCodex}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 15_000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await sleep(Math.min(200, 20 + (Date.now() - start)))
  }
  return false
}
/** `oyakata <args>`, run in a session (at its own address). */
const as = (id, ...args) =>
  fetch(read(id, 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, cwd: work, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const send = (from, to, message) => as(from, 'session', 'send', '--to', to, '--message', message)
/** Codex's time to say it took one is short from here on (see SHORT_STEER_ANSWER_MS), or its own length again. */
const shortSteerAnswer = (short) => shortenMainWaits(app, short ? { [STEER_ANSWER_MS]: SHORT_STEER_ANSWER_MS } : {})
/** Sends one that is not taken in time: the command's own wait is short too, for it alone. */
const sendUntaken = async (from, to, message) => {
  await shortenMainWaits(app, { [ANSWER_WITHIN_MS]: SHORT_ANSWER_WITHIN_MS, [STEER_ANSWER_MS]: SHORT_STEER_ANSWER_MS })
  try {
    return await send(from, to, message)
  } finally {
    await shortSteerAnswer(true)
  }
}
const pastes = (id) => read(id, 'paste').split('\n====\n').filter((p) => p.trim())
const codexDeliveryNotices = (id) =>
  (read(id, 'paste').match(/your message to the session "Codex chat" \([^)]*\) has been typed in there now/g) ?? []).length
const heldFile = join(userData, 'held-messages.json')
const keptSnapshot = () => {
  try {
    return JSON.parse(readFileSync(heldFile, 'utf8'))
  } catch {
    return {}
  }
}
const keptMail = () => keptSnapshot().messages ?? []
const hasMail = (mail, text, unsure) => mail.some((m) => m.text.includes(text) && (m.unsure === true) === unsure)
// The app and the stand-in read their clocks in separate processes, which can disagree by some
// milliseconds. A snapshot from before a refusal is either seconds older (not yet offered) or marks
// the message as unsure (offered), so this much slack cannot mistake one for the other.
const CLOCK_SLACK_MS = 1_000
const waitForLateRefusals = async (mainClockOffset, ...messages) => {
  const offers = sent().filter((request) => request.method === 'turn/steer')
  const ids = messages.map((text) => offers.find((request) => textOf(request).includes(text))?.id)
  let lastReplyAt
  if (!(await until(() => {
    const replies = new Map(readLog(refusalLog).map(({ id, repliedAt }) => [id, repliedAt]))
    const times = ids.map((id) => replies.get(id))
    if (times.some((time) => time === undefined)) return false
    lastReplyAt = Math.max(...times)
    return true
  }, 30_000))) {
    throw new Error(`The stand-in did not refuse: ${messages.join(', ')}`)
  }
  // A snapshot taken before the reply may still contain the original queued messages.
  // Read a newer snapshot so we can recognize the result even if we missed the in-flight one.
  if (!(await until(() => {
    const { messages: mail = [], savedAt } = keptSnapshot()
    return savedAt >= lastReplyAt + mainClockOffset - CLOCK_SLACK_MS && messages.every((text) => hasMail(mail, text, false))
  }, 30_000))) {
    const { messages: mail = [], savedAt } = keptSnapshot()
    throw new Error(`The refused mail was not held again: ${messages.join(', ')} (last reply ${lastReplyAt}, clock offset ${mainClockOffset}, saved ${savedAt}, now ${Date.now()}, held ${JSON.stringify(mail.map((m) => [m.unsure, m.text.slice(-24)]))})`)
  }
}

// The computer's room as the app reads it, given: a session asked to go on after a restart waits
// for room, so on a busy computer it would be asked minutes later, in the middle of a later step.
const room = join(userData, 'system-room.json')
writeFileSync(room, JSON.stringify({ freeMB: 32_000, totalMB: 64_000, busy: 0.1 }))

/** The app, started (again, on the same data folder: the sessions start anew). */
const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData, OYAKATA_TEST_SYSTEM_ROOM: room },
  })
let app = await launch()
let mainClockOffset = 0
const passRateLimitWindow = async () => {
  const elapsed = 61_000
  await advanceMainTime(app, elapsed)
  mainClockOffset += elapsed
}
let page = await app.firstWindow()
// Quitting while an agent works asks first: yes.
page.on('dialog', (d) => void d.accept().catch(() => {}))
const statusOf = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
const waitForCodexDone = async () => {
  if (!(await until(async () => (await statusOf('Codex chat')) === 'Done', 30_000))) {
    throw new Error('Codex did not finish the preceding turn')
  }
}
try {
  check('the stand-ins start', await until(() => ['s_lead', 's_helper', 's_other'].every((id) => read(id, 'url')) && sent().some((m) => m.method === 'thread/start'), 40_000))
  await until(async () => (await statusOf('Lead')) !== 'Not started' && (await statusOf('Helper')) !== 'Not started' && (await statusOf('Other')) !== 'Not started', 20_000)
  await sleep(1500)

  // A. Held for Lead at work: three, from two senders, go in together once its turn is over.
  cue('s_lead', 'work')
  check('Lead works', await until(async () => (await statusOf('Lead')) === 'Working'), String(await statusOf('Lead')))
  const one = await send('s_helper', 'Lead', 'bundle one')
  check('held, the sender (an agent) told it will hear when it goes in', one.ok && one.message === 'Held for "Lead": typed in once its input box is free (into the turn it is working on) or its turn is over; this session is told when it is', JSON.stringify(one))
  const two = await send('s_helper', 'Lead', 'bundle two')
  check('a second held after it', two.ok && two.message.startsWith('Held for "Lead": typed in after 1 message before it'), JSON.stringify(two))
  const three = await send('s_other', 'Lead', 'bundle three')
  check('a third, from another', three.ok && three.message.startsWith('Held for "Lead": typed in after 2 messages before it'), JSON.stringify(three))
  await sleep(2000)
  check('nothing is typed into Lead while it works', !read('s_lead', 'paste').includes('bundle'))
  cue('s_lead', 'stop')
  const bundled = () => pastes('s_lead').find((p) => p.includes('bundle one'))
  check('once its turn is over, the three go in as one paste', await until(() => !!bundled() && bundled().includes('bundle three'), 30_000), read('s_lead', 'paste').slice(-500))
  const b = bundled() ?? ''
  check(
    'after a line saying so, in the order they were sent, each with where it came from',
    b.startsWith('[Oyakata: 3 messages for you, typed in together, in the order they were sent. Each starts with a line saying where it came from.]') &&
      b.indexOf('bundle one') < b.indexOf('bundle two') &&
      b.indexOf('bundle two') < b.indexOf('bundle three') &&
      (b.match(/\[Oyakata: a message from the session "Helper" \(Claude\)/g) ?? []).length === 2 &&
      (b.match(/\[Oyakata: a message from the session "Other" \(Claude\)/g) ?? []).length === 1,
    b.slice(0, 300),
  )
  check('typed in once, not three times', pastes('s_lead').filter((p) => p.includes('bundle')).length === 1, String(pastes('s_lead').length))
  check(
    'Helper is told its two went in, once',
    await until(() => /\[Oyakata: your 2 messages to the session "Lead" \(the first sent at \d\d:\d\d, held while it was busy\) have been typed in there now, together\. No need to send them again\.\]/.test(read('s_helper', 'paste')), 30_000),
    read('s_helper', 'paste').slice(-300),
  )
  check(
    'Other is told its one went in',
    await until(() => /\[Oyakata: your message to the session "Lead" \(sent at \d\d:\d\d, held while it was busy\) has been typed in there now\. No need to send it again\.\]/.test(read('s_other', 'paste')), 30_000),
    read('s_other', 'paste').slice(-300),
  )

  // Let the real rate limiter's window expire without delaying the agent or its replies.
  await passRateLimitWindow()

  // B. A Codex chat at work takes a message in the middle of its turn.
  const start = await send('s_lead', 'Codex chat', 'please work long')
  check('a message to the Codex chat at rest starts a turn', start.ok && start.message === 'Sent to "Codex chat"', JSON.stringify(start))
  const opened = () => sent().find((m) => m.method === 'turn/start' && textOf(m).endsWith('\nplease work long'))
  check('it starts a turn with it', await until(() => !!opened(), 20_000), JSON.stringify(sent().slice(-2)).slice(0, 300))
  check('the chat’s app-server is told to read a message sent while it works after its current step', readFileSync(argsLog, 'utf8').includes('"app-server","-c","features.instant_interrupt=false"'), readFileSync(argsLog, 'utf8'))
  check('the Codex chat works', await until(async () => (await statusOf('Codex chat')) === 'Working'), String(await statusOf('Codex chat')))
  const steered = await send('s_helper', 'Codex chat', 'steer me in')
  check('a message to it at work goes in at once, into the turn it is working on', steered.ok && steered.message === 'Sent to "Codex chat", into the turn it is working on', JSON.stringify(steered))
  const steer = sent().find((m) => m.method === 'turn/steer' && textOf(m).includes('steer me in'))
  check(
    'as turn/steer, for the turn under way, saying where it came from',
    !!steer && steer.params.expectedTurnId === 'turn-1' && steer.params.threadId === THREAD && textOf(steer).startsWith('[Oyakata: a message from the session "Helper" (Claude)'),
    JSON.stringify(steer).slice(0, 300),
  )
  const refused = await send('s_other', 'Codex chat', 'refuse this one')
  check('one Codex refuses mid-turn is held for the turn’s end', refused.ok && refused.message.startsWith('Held for "Codex chat": typed in once its turn is over'), JSON.stringify(refused))
  check('it was offered mid-turn first', sent().some((m) => m.method === 'turn/steer' && textOf(m).includes('refuse this one')))
  await sleep(2500)
  check('and not offered again while the turn goes on', sent().filter((m) => m.method === 'turn/steer' && textOf(m).includes('refuse this one')).length === 1, String(sent().filter((m) => m.method === 'turn/steer').length))
  cue('codex', 'finish')
  // At once: not after the while a message typed in has to start its turn (TURN_START_MS, 20 seconds), as this one's began.
  check('once the turn is over, it starts the next turn at once', await until(() => sent().some((m) => m.method === 'turn/start' && textOf(m).includes('refuse this one')), 8_000), JSON.stringify(sent().slice(-3)).slice(0, 400))
  check(
    'and its sender is told it went in',
    await until(() => /\[Oyakata: your message to the session "Codex chat" \(sent at \d\d:\d\d, held while it was busy\) has been typed in there now\./.test(read('s_other', 'paste')), 30_000),
    read('s_other', 'paste').slice(-300),
  )
  check('the one that went in mid-turn tells its sender nothing more', !read('s_helper', 'paste').includes('"Codex chat"'), read('s_helper', 'paste').slice(-300))

  await passRateLimitWindow()

  // C. Codex slow to say it took one mid-turn: not given again once the turn is over, and its sender
  // told it went in once Codex says so; slow to refuse one: given once more, as the next turn. While
  // it compacts the conversation, none goes in mid-turn: it goes once, after.
  await waitForCodexDone()
  const count = (method, words) => sent().filter((m) => m.method === method && textOf(m).includes(words)).length
  const waitPastSteerDeadline = async (words, method = 'turn/steer') => {
    const offer = () => sent().find((m) => m.method === method && textOf(m).includes(words))
    if (!(await until(() => !!offer()))) throw new Error(`The stand-in did not receive the offer: ${words}`)
    // Keep a full reply deadline after the stand-in received the request. Time spent
    // waiting for the send command's response is already part of this interval.
    const remaining = offer().receivedAt + SHORT_STEER_ANSWER_MS + 1_000 - Date.now()
    if (remaining > 0) await sleep(remaining)
  }
  const again = await send('s_lead', 'Codex chat', 'please work long again')
  check('another turn starts', again.ok && again.message === 'Sent to "Codex chat"', JSON.stringify(again))
  check('the Codex chat works again', await until(async () => (await statusOf('Codex chat')) === 'Working'), String(await statusOf('Codex chat')))
  const slow = await sendUntaken('s_helper', 'Codex chat', 'slow answer please')
  check('slow to say it took one: the command answers that it is held, for now', slow.ok && slow.message.startsWith('Held for "Codex chat"'), JSON.stringify(slow))
  // Mail can offer the next message once the first request times out. Queue it while the
  // first reply is still on its way, and observe both replies before ending the turn.
  const beforeSlowRefusal = codexDeliveryNotices('s_other')
  const lateRefusal = send('s_other', 'Codex chat', 'slow refusal please')
  check(
    'once Codex says it took it, its sender is told it went in',
    await until(() => /\[Oyakata: your message to the session "Codex chat" \(sent at \d\d:\d\d, held while it was busy\) has been typed in there now\./.test(read('s_helper', 'paste')), 30_000),
    read('s_helper', 'paste').slice(-300),
  )
  const refusedLate = await lateRefusal
  check('another, refused only after a while, is offered mid-turn', refusedLate.ok && (await until(() => count('turn/steer', 'slow refusal') === 1, 30_000)), JSON.stringify(refusedLate))
  // End the turn once the delayed refusal was handled, with the message held again.
  await waitForLateRefusals(mainClockOffset, 'slow refusal')
  cue('codex', 'finish')
  check('the one refused late goes once more, as the next turn', await until(() => count('turn/start', 'slow refusal') === 1, 30_000), JSON.stringify(sent().slice(-3)).slice(0, 300))
  check('the sender of the late refusal is told it went in after the turn',
    await until(() => codexDeliveryNotices('s_other') > beforeSlowRefusal, 30_000), read('s_other', 'paste').slice(-400))

  await waitForCodexDone()
  const box = page.locator('.composer textarea')
  await box.fill('/compact')
  await box.press('Enter')
  check('the conversation is compacted, as a turn of its own', await until(() => sent().some((m) => m.method === 'thread/compact/start')) && (await until(async () => (await statusOf('Codex chat')) === 'Working')), String(await statusOf('Codex chat')))
  const whileCompacting = await send('s_lead', 'Codex chat', 'sent while compacting')
  check('a message while it compacts is held, not given mid-turn', whileCompacting.ok && whileCompacting.message.startsWith('Held for "Codex chat"'), JSON.stringify(whileCompacting))
  await sleep(2500)
  check('nothing goes into the compacting turn', count('turn/steer', 'sent while compacting') === 0)
  cue('codex', 'finish')
  check('once compacting is over, it goes as the next turn, once', await until(() => count('turn/start', 'sent while compacting') === 1, 30_000), JSON.stringify(sent().slice(-3)).slice(0, 300))

  await passRateLimitWindow()

  await waitForCodexDone()
  const pendingText = 'wait for start acknowledgement'
  const heldAtRest = await sendUntaken('s_helper', 'Codex chat', pendingText)
  check('an idle Codex chat has not taken mail just because the turn request was written',
    heldAtRest.ok && heldAtRest.message.startsWith('Held for "Codex chat"') && count('turn/start', pendingText) === 1,
    JSON.stringify(heldAtRest))
  const heldOnDisk = () => hasMail(keptMail(), pendingText, true)
  check('unacknowledged mail is kept on disk', await until(heldOnDisk))
  const beforeAck = codexDeliveryNotices('s_helper')
  // Past the while the app waits for Codex to say it took it: not known then, and still not sent again.
  await waitPastSteerDeadline(pendingText, 'turn/start')
  check('waiting for a reply does not send a second copy', count('turn/start', pendingText) === 1 && heldOnDisk())
  cue('codex', 'ack')
  check('the late acknowledgement settles it and tells the sender', await until(() => codexDeliveryNotices('s_helper') > beforeAck && !heldOnDisk(), 30_000))
  check('and only the first copy went in', count('turn/start', pendingText) === 1)
  await waitForCodexDone()
  const retryText = 'retry with its options'
  const optionsFor = () => sent().filter((m) => m.method === 'turn/start' && textOf(m).includes(retryText)).map((m) => m.params)
  await page.evaluate(() => window.oyakata.codexSetTurnOptions('s_codex', { model: 'stand-in-retry', effort: 'low' }))
  const beforeRetry = codexDeliveryNotices('s_helper')
  const retry = send('s_helper', 'Codex chat', retryText)
  check('the initially offered mail includes the chosen model and effort',
    await until(() => optionsFor()[0]?.model === 'stand-in-retry' && optionsFor()[0]?.effort === 'low'))
  await page.evaluate(() => window.oyakata.codexSetTurnOptions('s_codex', { effort: 'high' }))
  cue('codex', 'refuse-start')
  const retried = await retry
  check('the retry keeps the model and the newer effort when the previous turn was rejected',
    retried.ok && await until(() => optionsFor()[1]?.model === 'stand-in-retry' && optionsFor()[1]?.effort === 'high'),
    JSON.stringify(optionsFor()))
  if (retried.message.startsWith('Held for "Codex chat"')) {
    check('the retry that was held tells its sender when it goes in',
      await until(() => codexDeliveryNotices('s_helper') > beforeRetry, 30_000), read('s_helper', 'paste').slice(-400))
  }
  await passRateLimitWindow()

  // D. Two offered mid-turn, then refused late, A first, then B: held again in the order they were sent.
  await waitForCodexDone()
  const longTurn = () => sent().filter((m) => m.method === 'turn/start' && textOf(m).includes('work long')).length
  const longBefore = longTurn()
  await send('s_lead', 'Codex chat', 'please work long once more')
  check('a long turn starts once more', await until(() => longTurn() > longBefore) && (await until(async () => (await statusOf('Codex chat')) === 'Working')), String(await statusOf('Codex chat')))
  const senders = ['s_helper', 's_other']
  const beforeBatch = senders.map(codexDeliveryNotices)
  const sentA = await send('s_helper', 'Codex chat', 'refused late A')
  const sentB = await send('s_other', 'Codex chat', 'refused late B')
  check('A and B are offered mid-turn, one after the other', sentA.ok && sentB.ok && (await until(() => count('turn/steer', 'refused late A') === 1 && count('turn/steer', 'refused late B') === 1, 40_000)))
  await waitForLateRefusals(mainClockOffset, 'refused late A', 'refused late B')
  cue('codex', 'finish')
  const both = () => sent().find((m) => m.method === 'turn/start' && textOf(m).includes('refused late A') && textOf(m).includes('refused late B'))
  check(
    'held again, they go in together once the turn is over, A first, as they were sent',
    (await until(() => !!both(), 30_000)) && textOf(both()).indexOf('refused late A') < textOf(both()).indexOf('refused late B'),
    JSON.stringify(sent().slice(-2)).slice(0, 400),
  )
  // The start request can be logged before either sender receives its notice. Wait for both before
  // using their notice counts to test the unanswered messages below.
  check('both senders are told that their held messages went in',
    await until(() => senders.every((id, i) => codexDeliveryNotices(id) > beforeBatch[i]), 30_000),
    JSON.stringify(senders.map(codexDeliveryNotices)))

  // The stand-in logs every offer. Check for duplicates after later turns have also had a chance to deliver them.
  check('the one taken late is never given again', count('turn/steer', 'slow answer') === 1 && count('turn/start', 'slow answer') === 0, `${count('turn/steer', 'slow answer')} ${count('turn/start', 'slow answer')}`)
  check(
    'nor offered mid-turn again once refused, nor given a third time',
    count('turn/start', 'slow refusal') === 1 && count('turn/steer', 'slow refusal') === 1,
    `turn/start ${count('turn/start', 'slow refusal')}, turn/steer ${count('turn/steer', 'slow refusal')}`,
  )
  check('the message held during compaction went in only once', count('turn/start', 'sent while compacting') === 1 && count('turn/steer', 'sent while compacting') === 0)

  // E. One Codex says neither took nor refused: never said to have gone in, nor given again. The app
  // going meanwhile, its sender is told at the next start that it may not have gone in. Its session
  // stopping, likewise; and one given just before, unanswered when it stops, was not delivered.
  const noNewDeliveryNotices = (before) => senders.every((id, i) => codexDeliveryNotices(id) === before[i])
  await passRateLimitWindow()
  await waitForCodexDone()
  await send('s_lead', 'Codex chat', 'please work long, before going')
  check('a long turn before the app goes', await until(async () => (await statusOf('Codex chat')) === 'Working', 20_000), String(await statusOf('Codex chat')))
  const toldInBeforeQuit = senders.map(codexDeliveryNotices)
  const unansweredAtQuit = await sendUntaken('s_helper', 'Codex chat', 'no answer at quit')
  check('one never answered for is held, for now', unansweredAtQuit.ok && unansweredAtQuit.message.startsWith('Held for "Codex chat"'), JSON.stringify(unansweredAtQuit))
  await waitPastSteerDeadline('no answer at quit')
  check('not said to have gone in, though not refused either', noNewDeliveryNotices(toldInBeforeQuit),
    `${senders.map(codexDeliveryNotices)} vs ${toldInBeforeQuit}`)
  // Another, its answer not come yet (a moment after it was given, well within the while), as the app goes.
  await shortSteerAnswer(false)
  const goingSoon = send('s_other', 'Codex chat', 'no answer, the app going soon')
  check('the last offer is awaiting its reply when the app closes', await until(() => count('turn/steer', 'no answer, the app going soon') === 1))
  check('the app closes by itself with an offer awaiting', await closeApp(app, 'mail-steer quit'))
  await goingSoon
  check(
    'both kept, marked not known, as the app goes: the one past the while, and the one its answer not come yet',
    ['no answer at quit', 'no answer, the app going soon'].every((words) => hasMail(keptMail(), words, true)),
    JSON.stringify(keptMail().map((m) => [m.unsure, m.text.slice(-30)])),
  )
  // Set both ages against the restarted app's clock. The first was sent long ago but may have gone in.
  const now = Date.now()
  const messages = keptMail().map((m) => ({ ...m, at: m.text.includes('no answer at quit') ? now - 65 * 60_000 : now }))
  writeFileSync(heldFile, JSON.stringify({ messages }))
  // Only the newly launched stand-in can recreate its address, even if the port is reused.
  rmSync(out('s_helper', 'url'))
  const turnsOverBeforeRestart = readLog(turnsOverLog).length
  app = await launch()
  page = await app.firstWindow()
  page.on('dialog', (d) => void d.accept().catch(() => {}))
  check('the app starts again, and the sessions with it', await until(() => !!read('s_helper', 'url'), 40_000))
  const restartedNotice = /\[Oyakata: your message to the session "Codex chat" \(sent at \d\d:\d\d\) may not have gone in: Oyakata restarted before it said it took it\./
  check(
    'its sender is told it may not have gone in, as Oyakata restarted, though it was sent over an hour before',
    await until(() => restartedNotice.test(read('s_helper', 'enter')), 60_000) && !read('s_helper', 'paste').includes('an hour passed before the session could take it'),
    read('s_helper', 'enter').slice(-400),
  )
  check('so is the sender of the one its answer had not come for', await until(() => restartedNotice.test(read('s_other', 'enter')), 30_000), read('s_other', 'enter').slice(-400))

  // Started anew: its session stops with one unanswered past the while, and one given just before.
  // Its turn was cut off as the app went, so the window asks it to go on, some while after it
  // starts: that short turn is waited out, or the long one below could be steered into it.
  if (!(await until(() => readLog(turnsOverLog).length > turnsOverBeforeRestart, 60_000))) {
    throw new Error('The Codex chat was not asked to go on, or that turn did not end')
  }
  await waitForCodexDone()
  await send('s_lead', 'Codex chat', 'please work long, the last')
  check('a long turn once more', await until(async () => (await statusOf('Codex chat')) === 'Working', 20_000), String(await statusOf('Codex chat')))
  const toldInBeforeStop = senders.map(codexDeliveryNotices)
  await sendUntaken('s_helper', 'Codex chat', 'no answer, then it stops')
  await waitPastSteerDeadline('no answer, then it stops')
  check(
    'neither unanswered message from before the restart is given again',
    ['no answer at quit', 'no answer, the app going soon'].every((words) => count('turn/start', words) === 0 && count('turn/steer', words) === 1),
    ['no answer at quit', 'no answer, the app going soon'].map((words) => `${count('turn/start', words)}/${count('turn/steer', words)}`).join(' '),
  )
  check('neither sender is told it went in after the restart', noNewDeliveryNotices(toldInBeforeQuit),
    `${senders.map(codexDeliveryNotices)} vs ${toldInBeforeQuit}`)
  // Given now, it is unanswered still when the app-server stops, 2 seconds on.
  await shortSteerAnswer(false)
  await send('s_other', 'Codex chat', 'never answered please')
  check(
    'one given just before its session stops, unanswered: its sender is told it was not delivered',
    await until(() => read('s_other', 'paste').includes('[Oyakata: your message to the session "Codex chat" was not delivered: it stopped before it could take it.]'), 40_000),
    read('s_other', 'paste').slice(-300),
  )
  check(
    'one unanswered past the while: its sender is told it may not have gone in, as the session stopped',
    await until(() => /may not have gone in: the session stopped before it said it took it/.test(read('s_helper', 'paste')), 20_000),
    read('s_helper', 'paste').slice(-300),
  )
  await sleep(2000)
  check('and never that it went in', noNewDeliveryNotices(toldInBeforeStop),
    `${senders.map(codexDeliveryNotices)} vs ${toldInBeforeStop}`)
} finally {
  check('the app closes at the end', await closeApp(app, 'mail-steer end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
