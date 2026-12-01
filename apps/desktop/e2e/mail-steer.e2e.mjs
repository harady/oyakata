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
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('steer-')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')
const cue = (who, what) => writeFileSync(out(who, 'cue'), what)
const THREAD = '0a0b0c0d-2222-7222-8333-944455566677'

// Codex's app-server, a stand-in: a turn whose message says "work long" lasts until the test says
// 'finish'; any other ends at once. A message into the turn under way is taken, unless it says
// "refuse". Everything the app sends is written down.
const sentLog = join(userData, 'codex.sent.log')
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(
  fakeCodex,
  `import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (!args.includes('app-server')) setInterval(() => {}, 1000)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let turn = null
const complete = () => {
  if (!turn) return
  const done = turn
  turn = null
  out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id: done, status: 'completed', error: null } } })
}
setInterval(() => {
  const cue = ${JSON.stringify(out('codex', 'cue'))}
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'finish') complete()
}, 100)
let rest = ''
if (args.includes('app-server')) process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    const text = (m.params?.input ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: '${THREAD}', cwd: m.params.cwd }, model: 'stand-in' } })
    else if (m.method === 'turn/start') {
      turn = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
      if (!text.includes('work long')) setTimeout(complete, 300)
    } else if (m.method === 'thread/compact/start') {
      // The conversation compacted as a turn of its own, lasting until the test says 'finish'.
      out({ id: m.id, result: {} })
      turn = 'compact-' + ++n
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
    } else if (m.method === 'turn/steer') {
      // Taken, or refused, but said only after 12 seconds.
      if (text.includes('slow answer')) setTimeout(() => out({ id: m.id, result: { turnId: m.params.expectedTurnId } }), 12_000)
      else if (text.includes('slow refusal') || text.includes('refused late')) setTimeout(() => out({ id: m.id, error: { code: -32600, message: 'no turn to steer' } }), 12_000)
      // Never answered: the app-server stops 7 seconds later.
      else if (text.includes('never answered')) setTimeout(() => process.exit(0), 7_000)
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
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const textOf = (m) => (m.params?.input ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('')

// Claude Code, a stand-in: draws its input box, tells its turns through the hooks, works on while
// the test says, and writes down (under its session's ID) what is pasted, and its command's address.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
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
process.stdout.write('\\x1b[?2004hclaude stand-in ready\\r\\n')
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
  if (!buf.includes('\\r')) return
  buf = ''
  if (!pasted) return
  pasted = ''
  appendFileSync(out('enter'), 'enter\\n')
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
  if (what === 'work') {
    working = true
    process.stdout.write('\\r\\nworking...\\r\\n')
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
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) if (await fn()) return true
  return false
}
/** `oyakata <args>`, run in a session (at its own address). */
const as = (id, ...args) =>
  fetch(read(id, 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, cwd: work, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const send = (from, to, message) => as(from, 'session', 'send', '--to', to, '--message', message)
const pastes = (id) => read(id, 'paste').split('\n====\n').filter((p) => p.trim())

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData },
})
const page = await app.firstWindow()
const statusOf = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
try {
  check('the stand-ins start', await until(() => ['s_lead', 's_helper', 's_other'].every((id) => read(id, 'url')) && sent().some((m) => m.method === 'thread/start'), 40_000))
  await until(async () => (await statusOf('Lead')) !== 'Not started' && (await statusOf('Helper')) !== 'Not started' && (await statusOf('Other')) !== 'Not started', 20_000)
  await sleep(1500)

  // A. Held for Lead at work: three, from two senders, go in together once its turn is over.
  cue('s_lead', 'work')
  check('Lead works', await until(async () => (await statusOf('Lead')) === 'Working'), String(await statusOf('Lead')))
  const one = await send('s_helper', 'Lead', 'bundle one')
  check('held, the sender (an agent) told it will hear when it goes in', one.ok && one.message === 'Held for "Lead": typed in once its turn is over; this session is told when it is', JSON.stringify(one))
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

  // The limit on messages a minute: once a minute has passed, they go again.
  await sleep(61_000)

  // B. A Codex chat at work takes a message in the middle of its turn.
  const start = await send('s_lead', 'Codex chat', 'please work long')
  check('a message to the Codex chat at rest starts a turn', start.ok && start.message === 'Sent to "Codex chat"', JSON.stringify(start))
  const opened = () => sent().find((m) => m.method === 'turn/start' && textOf(m).includes('please work long'))
  check('it starts a turn with it', await until(() => !!opened(), 20_000), JSON.stringify(sent().slice(-2)).slice(0, 300))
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
  check('once the turn is over, it starts the next turn', await until(() => sent().some((m) => m.method === 'turn/start' && textOf(m).includes('refuse this one')), 30_000), JSON.stringify(sent().slice(-3)).slice(0, 400))
  check(
    'and its sender is told it went in',
    await until(() => /\[Oyakata: your message to the session "Codex chat" \(sent at \d\d:\d\d, held while it was busy\) has been typed in there now\./.test(read('s_other', 'paste')), 30_000),
    read('s_other', 'paste').slice(-300),
  )
  check('the one that went in mid-turn tells its sender nothing more', !read('s_helper', 'paste').includes('"Codex chat"'), read('s_helper', 'paste').slice(-300))

  // The limit on messages a minute: once a minute has passed, they go again.
  await sleep(61_000)

  // C. Codex slow to say it took one mid-turn: counted as taken, not given again once the turn is
  // over; slow to refuse one: given once more, as the next turn. While it compacts the conversation,
  // none goes in mid-turn: it goes once, after.
  const count = (method, words) => sent().filter((m) => m.method === method && textOf(m).includes(words)).length
  const again = await send('s_lead', 'Codex chat', 'please work long again')
  check('another turn starts', again.ok && again.message === 'Sent to "Codex chat"', JSON.stringify(again))
  check('the Codex chat works again', await until(async () => (await statusOf('Codex chat')) === 'Working'), String(await statusOf('Codex chat')))
  const slow = await send('s_helper', 'Codex chat', 'slow answer please')
  check('slow to say it took one: the command answers that it is held, for now', slow.ok && slow.message.startsWith('Held for "Codex chat"'), JSON.stringify(slow))
  check(
    'it is counted as taken a moment later, and its sender told it went in',
    await until(() => /\[Oyakata: your message to the session "Codex chat" \(sent at \d\d:\d\d, held while it was busy\) has been typed in there now\./.test(read('s_helper', 'paste')), 30_000),
    read('s_helper', 'paste').slice(-300),
  )
  const refusedLate = await send('s_other', 'Codex chat', 'slow refusal please')
  check('another, refused only after a while, is offered mid-turn', refusedLate.ok && (await until(() => count('turn/steer', 'slow refusal') === 1, 30_000)), JSON.stringify(refusedLate))
  // Its refusal comes 12 seconds after it was offered; then the turn ends.
  await sleep(14_000)
  cue('codex', 'finish')
  check('the one refused late goes once more, as the next turn', await until(() => count('turn/start', 'slow refusal') === 1, 30_000), JSON.stringify(sent().slice(-3)).slice(0, 300))
  await sleep(4000)
  check('the one taken late is never given again', count('turn/steer', 'slow answer') === 1 && count('turn/start', 'slow answer') === 0, `${count('turn/steer', 'slow answer')} ${count('turn/start', 'slow answer')}`)
  check(
    'nor offered mid-turn again once refused, nor given a third time',
    count('turn/start', 'slow refusal') === 1 && count('turn/steer', 'slow refusal') === 1,
    `turn/start ${count('turn/start', 'slow refusal')}, turn/steer ${count('turn/steer', 'slow refusal')}`,
  )

  await until(async () => (await statusOf('Codex chat')) !== 'Working', 10_000)
  await sleep(1000)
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
  await sleep(3000)
  check('and only once', count('turn/start', 'sent while compacting') === 1 && count('turn/steer', 'sent while compacting') === 0)

  // The limit on messages a minute: once a minute has passed, they go again.
  await sleep(61_000)

  // D. Two taken mid-turn, then refused late, A first, then B: held again in the order they were
  // sent. Then one Codex never answers for, its app-server stopping: its sender is told it was not
  // delivered, never that it went in.
  const longTurn = () => sent().filter((m) => m.method === 'turn/start' && textOf(m).includes('work long')).length
  const longBefore = longTurn()
  await send('s_lead', 'Codex chat', 'please work long once more')
  check('a long turn starts once more', await until(() => longTurn() > longBefore) && (await until(async () => (await statusOf('Codex chat')) === 'Working')), String(await statusOf('Codex chat')))
  const sentA = await send('s_helper', 'Codex chat', 'refused late A')
  const sentB = await send('s_other', 'Codex chat', 'refused late B')
  check('A and B are offered mid-turn, one after the other', sentA.ok && sentB.ok && (await until(() => count('turn/steer', 'refused late A') === 1 && count('turn/steer', 'refused late B') === 1, 40_000)))
  // B's refusal comes 12 seconds after it was offered, A's before it; then the turn ends.
  await sleep(14_000)
  cue('codex', 'finish')
  const both = () => sent().find((m) => m.method === 'turn/start' && textOf(m).includes('refused late A') && textOf(m).includes('refused late B'))
  check(
    'held again, they go in together once the turn is over, A first, as they were sent',
    (await until(() => !!both(), 30_000)) && textOf(both()).indexOf('refused late A') < textOf(both()).indexOf('refused late B'),
    JSON.stringify(sent().slice(-2)).slice(0, 400),
  )

  await until(async () => (await statusOf('Codex chat')) !== 'Working', 10_000)
  await send('s_lead', 'Codex chat', 'please work long, the last')
  check('and a long turn once more', await until(async () => (await statusOf('Codex chat')) === 'Working', 20_000), String(await statusOf('Codex chat')))
  const toldIn = () => (read('s_helper', 'paste').match(/your message to the session "Codex chat" \([^)]*\) has been typed in there now/g) ?? []).length
  const toldInBefore = toldIn()
  await send('s_helper', 'Codex chat', 'never answered please')
  check(
    'one Codex never answers for, its app-server stopping: its sender is told it was not delivered',
    await until(() => read('s_helper', 'paste').includes('[Oyakata: your message to the session "Codex chat" was not delivered: it stopped before it could take it.]'), 40_000),
    read('s_helper', 'paste').slice(-300),
  )
  await sleep(3000)
  check('and never that it went in', toldIn() === toldInBefore, `${toldIn()} ${toldInBefore}`)
} finally {
  await app.close()
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // Windows may still hold a file a moment.
  }
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
