// The session host restarted from the Resource manager, for one that has stuck: every session it ran
// ends with it and starts again on a new host, its conversation continued (the one shown at once,
// those behind in turn), the one cut off in the middle of a turn is asked to go on, and a message held
// for it waits for it rather than being lost. Drives a build of the app with Playwright, hidden.
//
//   pnpm build && node e2e/host-restart.e2e.mjs
//
// Two workbenches: "Front" shows a stand-in for Claude Code ("Lead"); "Behind", not shown, holds
// another ("Sender") and a shell. Each stand-in tells its turns through the app's real hooks and
// writes down how it was started and what is pasted into it.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { giveCue, programs, runningStill, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('host-restart-')
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')
const cue = (who, what) => giveCue(out(who, 'cue'), what)
// Room on the computer, so the turns to start and to go on are given as soon as they may be.
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))

const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  String.raw`import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args[0] === 'login' || args.includes('--version')) {
  console.log(args.includes('--version') ? '2.1.334 (Claude Code)' : '{"loggedIn":true}')
  process.exit(0)
}
const who = basename(process.cwd())
const out = (what) => join(process.env.OYAKATA_E2E_OUT, who + '.' + what + '.txt')
writeFileSync(out('url'), process.env.OYAKATA_CLI_URL ?? '')
appendFileSync(out('runs'), process.pid + ' ' + args.join(' ') + '\n')
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const hook = (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in-' + who }) }).catch(() => {}) : Promise.resolve()
}
const box = () => {
  const rule = '─'.repeat(process.stdout.columns || 80)
  process.stdout.write('\x1b[2J\x1b[H\x1b[?2004h' + who + ' ready\r\n' + rule + '\r\n❯ \r\n' + rule + '\r\n  [model]\r\n')
}
box()
let working = false
let input = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  // What is typed or pasted (with or without the paste's marks), taken on Enter.
  input += chunk.replace(/\x1b\[20[01]~/g, '')
  for (let end = input.indexOf('\r'); end >= 0; end = input.indexOf('\r')) {
    const text = input.slice(0, end)
    input = input.slice(end + 1)
    if (!text.trim()) continue
    appendFileSync(out('paste'), text + '\n----\n')
    void hook('UserPromptSubmit').then(() => setTimeout(() => {
      if (!working) void hook('Stop').then(box)
    }, 300))
  }
})
// Told by the test through a file: 'work' starts a long turn, its input box covered meanwhile, so
// what is sent for it waits for the turn's end.
setInterval(() => {
  const cue = out('cue')
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'work') {
    working = true
    process.stdout.write('\x1b[3J\x1b[2J\x1b[Hworking...\r\n')
    void hook('UserPromptSubmit')
  }
}, 100)
`,
)

const LEAD_CONVERSATION = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
const SENDER_CONVERSATION = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a'
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path, { recursive: true })
  return path
}
const lead = { id: 's_lead', title: 'Lead', cwd: folder('lead'), vendor: 'claude', vendorSessionId: LEAD_CONVERSATION }
const sender = { id: 's_sender', title: 'Sender', cwd: folder('sender'), vendor: 'claude', vendorSessionId: SENDER_CONVERSATION }
const shell = { id: 's_shell', title: 'Console', cwd: folder('console'), vendor: 'shell' }
const pane = (id) => ({ kind: 'pane', id: 'p-' + id, sessionId: id })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    activeWorkbenchId: 'wb_front',
    workbenches: [
      { id: 'wb_front', name: 'Front', layout: pane(lead.id) },
      { id: 'wb_behind', name: 'Behind', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [pane(sender.id), pane(shell.id)] } },
    ],
    sessions: [lead, sender, shell].map((s, i) => ({ ...s, createdAt: i + 1, view: 'terminal', launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })),
    settings: { commands: { claude: `node '${standIn}'` } },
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
const hostOf = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const runs = (who) => read(who, 'runs').split('\n').filter(Boolean)
const heldFor = (id) => {
  try {
    return JSON.parse(readFileSync(join(userData, 'held-messages.json'), 'utf8')).messages.filter((m) => m.to === id)
  } catch {
    return []
  }
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_CLI_URL: '',
    OYAKATA_SESSION_ID: '',
    CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    OYAKATA_TEST_SYSTEM_ROOM: roomFile,
    OYAKATA_E2E_OUT: userData,
  },
})
const rowText = (page, title) => page.locator('.sidebar .session', { hasText: title }).first().innerText().catch(() => '')
const pids = (page) => page.evaluate(async () => Object.fromEntries((await window.oyakata.sessionResources()).processes.map(({ id, pid }) => [id, pid])))
/** `oyakata <args>`, run in Sender's session (its own address). */
const asSender = (...args) =>
  fetch(read('sender', 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: sender.id, cwd: sender.cwd, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const MESSAGE = 'held across the restart'

try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  check('every session starts', await until(() => runs('lead').length === 1 && runs('sender').length === 1, 40_000), `${runs('lead')} | ${runs('sender')}`)
  check('the shell behind starts too', await until(async () => !!(await pids(page))[shell.id], 20_000))
  const before = await pids(page)
  const oldHost = hostOf()
  // Known by when they began too: a number may be another program's once its own has ended.
  const old = programs([...Object.values(before), oldHost]) ?? []
  check('what runs before the restart is known', old.length === 4, JSON.stringify(old.map(({ pid, ppid, began }) => ({ pid, ppid, began }))))

  // Lead at work, its input box covered: a message for it is held.
  cue('lead', 'work')
  check('Lead works', await until(async () => (await rowText(page, 'Lead')).includes('Working')), await rowText(page, 'Lead'))
  const sent = await asSender('session', 'send', '--to', 'Lead', '--message', MESSAGE)
  check('a message for Lead at work is held', sent.ok === true && (await until(() => heldFor(lead.id).length === 1)), JSON.stringify(sent))

  // Restarted from the Resource manager, which asks first.
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Resource manager…' }).click()
  const resources = page.getByRole('dialog', { name: 'Resource manager' })
  await resources.getByRole('button', { name: 'Restart session host' }).click()
  const asked = await page.evaluate(() => globalThis.oyakataTestDialogs.join())
  check('restarting the session host asks first', asked.includes('Restart the session host?'), asked)
  check('a new session host runs, the old one gone', await until(() => hostOf() > 0 && hostOf() !== oldHost && !runningStill(old.filter(({ pid }) => pid === oldHost)).length, 40_000), `${oldHost} → ${hostOf()}`)
  check('the button is offered again once it has', await until(() => resources.getByRole('button', { name: 'Restart session host' }).isEnabled(), 20_000))
  check('and says nothing went wrong', !(await resources.getByRole('alert').count()))
  check('Lead, shown, starts again at once, continuing its conversation', await until(() => runs('lead').length === 2, 20_000) && runs('lead')[1].includes(`--resume ${LEAD_CONVERSATION}`), runs('lead').join(' | '))
  check('Sender, behind, starts again in turn, continuing its conversation', await until(() => runs('sender').length === 2, 30_000) && runs('sender')[1].includes(`--resume ${SENDER_CONVERSATION}`), runs('sender').join(' | '))
  check('every old process is gone', await until(() => !runningStill(old).length, 15_000), JSON.stringify({ ...before, left: runningStill(old) }))
  check('the shell starts again too', await until(async () => {
    const now = (await pids(page))[shell.id]
    return !!now && now !== before[shell.id]
  }, 20_000))
  check('the list reads the new processes', await until(async () => {
    await resources.getByRole('button', { name: 'Refresh' }).click()
    await sleep(300)
    return (await resources.getByRole('row').count()) === 4
  }, 20_000), String(await resources.getByRole('row').count()))

  // Cut off mid-turn: asked to go on. What was held for it is typed in once it rests, not lost.
  // Told the session host was restarted, not the app: the agent should not take it for the app gone down.
  const goOn = "Oyakata's session host was restarted while you were working, so your work stopped partway. Please continue from where you left off."
  check('Lead, cut off mid-turn, is asked to go on, told the session host was restarted', await until(() => read('lead', 'paste').includes(goOn), 60_000), read('lead', 'paste').slice(-300))
  check('the message held for Lead is typed in after the restart', await until(() => read('lead', 'paste').includes(MESSAGE), 60_000), read('lead', 'paste').slice(-300))
  check('its sender is not told it was lost', !read('sender', 'paste').includes('was not delivered'), read('sender', 'paste').slice(-300))
  check('nothing is held any more', await until(() => heldFor(lead.id).length === 0))
} catch (err) {
  failed++
  console.log(`FAIL ${err?.stack ?? err}`)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
