// End-to-end check of `oyakata session compact`: one session has another's conversation compacted,
// as /compact typed there does, once its agent is at rest: into Claude Code as its own command (who
// asked, what to keep), into a Codex chat as its compaction; held while it works, after what is held
// for it, its sender told when it begins. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/session-compact.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Four panes: a Codex chat whose app-server is a stand-in, and three
// stand-ins for Claude Code ("Lead", "Helper", "Other"), their turns told through the app's real hooks.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('compact-')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')
const cue = (who, what) => writeFileSync(out(who, 'cue'), what)
const THREAD = '0a0b0c0d-3333-7222-8333-944455566677'

// Codex's app-server, a stand-in: a turn ends at once; a compaction is a turn of its own, ending a
// moment later. Everything the app sends is written down.
const sentLog = join(userData, 'codex.sent.log')
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(
  fakeCodex,
  `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (!args.includes('app-server')) setInterval(() => {}, 1000)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
const turnOf = (id) => {
  out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id, status: 'inProgress' } } })
  setTimeout(() => out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id, status: 'completed', error: null } } }), 500)
}
let rest = ''
if (args.includes('app-server')) process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: '${THREAD}', cwd: m.params.cwd }, model: 'stand-in' } })
    else if (m.method === 'turn/start') {
      const id = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id, status: 'inProgress' } } })
      turnOf(id)
    } else if (m.method === 'thread/compact/start') {
      out({ id: m.id, result: {} })
      turnOf('compact-' + ++n)
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`,
)
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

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
  appendFileSync(out('enter'), pasted + '\\n====\\n')
  pasted = ''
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

// A folder whose own Claude Code settings say never to ask (it came with the folder, not from the
// person): a session there runs commands unasked, and may do no more than asking first.
const folderWithSettings = join(userData, 'cloned')
mkdirSync(join(folderWithSettings, '.claude'), { recursive: true })
writeFileSync(join(folderWithSettings, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))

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
      // None chose a permission mode for it: it runs in its folder's own default (above).
      { id: 's_folder', vendor: 'claude', cwd: folderWithSettings, title: 'Folder settings', createdAt: 0 },
    ],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: {
          kind: 'split',
          id: 'sp',
          direction: 'row',
          sizes: [1, 1, 1, 1, 1],
          children: [pane('p_1', 's_codex'), pane('p_2', 's_lead'), pane('p_3', 's_helper'), pane('p_4', 's_other'), pane('p_5', 's_folder')],
        },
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
const entered = (id) => read(id, 'enter').split('\n====\n').filter((p) => p.trim())
const asked = 'Compacted at the request of the session'

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData },
})
const page = await app.firstWindow()
const statusOf = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
try {
  check('the stand-ins start', await until(() => ['s_lead', 's_helper', 's_other'].every((id) => read(id, 'url')) && sent().some((m) => m.method === 'thread/start'), 40_000))
  await until(async () => (await statusOf('Lead')) !== 'Not started' && (await statusOf('Codex chat')) !== 'Not started', 20_000)
  await sleep(1500)

  // At rest: typed in at once, as Claude Code's own command, with who asked and what to keep.
  const now = await as('s_helper', 'session', 'compact', 'Lead', 'the plan', 'and the open questions')
  check('a session at rest is compacted at once', now.ok && now.message === 'Compacting "Lead" now', JSON.stringify(now))
  check(
    'as /compact, saying who asked and what to keep, and sent with Enter',
    await until(() => entered('s_lead').includes('/compact Compacted at the request of the session "Helper", through Oyakata. Keep above all: the plan and the open questions')),
    read('s_lead', 'enter').slice(-300),
  )
  check('nothing else typed: no line saying a message came from another session', !read('s_lead', 'paste').includes('[Oyakata: a message from'))

  // Refused: itself, a second while one waits.
  const itself = await as('s_lead', 'session', 'compact', 'Lead')
  check('a session cannot compact itself this way', !itself.ok && /cannot compact itself/.test(itself.message), JSON.stringify(itself))

  // At work: held till its turn is over, after what is held for it; its sender told when it begins.
  await until(async () => (await statusOf('Lead')) !== 'Working', 10_000)
  await sleep(1000)
  cue('s_lead', 'work')
  check('Lead works', await until(async () => (await statusOf('Lead')) === 'Working'), String(await statusOf('Lead')))
  const message = await as('s_other', 'session', 'send', '--to', 'Lead', '--message', 'one held before the compaction')
  check('a message is held first', message.ok && message.message.startsWith('Held for "Lead"'), JSON.stringify(message))
  const held = await as('s_other', 'session', 'compact', 'Lead')
  check(
    'a compaction for one at work is held, after what is held for it',
    held.ok && held.message === 'Held for "Lead": compacted once what is held for it has gone in and it is at rest; this session is told when it begins',
    JSON.stringify(held),
  )
  const twice = await as('s_helper', 'session', 'compact', 'Lead')
  check('a second, while one waits, is refused', !twice.ok && /is to be compacted already/.test(twice.message), JSON.stringify(twice))
  await sleep(2000)
  check('nothing typed while it works', entered('s_lead').length === 1)
  cue('s_lead', 'stop')
  const order = () => entered('s_lead').slice(1)
  check(
    'once its turn is over, the message goes in, then the compaction',
    await until(() => order().length >= 2, 60_000) && order()[0].includes('one held before the compaction') && order()[1].startsWith(`/compact ${asked} "Other"`),
    JSON.stringify(order().map((p) => p.slice(0, 60))),
  )
  check(
    'and its sender is told when it begins',
    await until(() => read('s_other', 'paste').includes('[Oyakata: the session "Lead" is being compacted now, as you asked.]'), 30_000),
    read('s_other', 'paste').slice(-300),
  )

  // A Codex chat: its compaction, as the chat's /compact; what to keep is not passed (it takes none).
  await advanceMainTime(app, 61_000)
  const codex = await as('s_helper', 'session', 'compact', 'Codex chat', 'the plan')
  check(
    'a Codex chat at rest is compacted at once, saying it takes no "what to keep"',
    codex.ok && codex.message === 'Compacting "Codex chat" now (Codex takes no "what to keep": it chooses what to keep itself)',
    JSON.stringify(codex),
  )
  check('as its app-server’s compaction', await until(() => sent().some((m) => m.method === 'thread/compact/start' && m.params.threadId === THREAD)))
  check('no turn is started for it', !sent().some((m) => m.method === 'turn/start'))

  // The same limits as a message: who may have whom compacted, and how many a minute.
  check('the session with its folder’s settings starts', await until(() => !!read('s_folder', 'url'), 30_000))
  const unasked = await as('s_folder', 'session', 'compact', 'Codex chat')
  check(
    'one that runs commands unasked, and may do less, cannot have one that may do more compacted',
    !unasked.ok && /may do more than this session/.test(unasked.message),
    JSON.stringify(unasked),
  )
  // Helper has had one compacted this minute; two messages make three.
  await as('s_helper', 'session', 'send', '--to', 'Other', '--message', 'one')
  await as('s_helper', 'session', 'send', '--to', 'Other', '--message', 'two')
  const fourth = await as('s_helper', 'session', 'compact', 'Lead')
  check('a compaction counts as a message toward the limit a minute', !fourth.ok && /this session has sent 3 messages in the last minute/.test(fourth.message), JSON.stringify(fourth))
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
