// End-to-end check of compacting at a break: a large Claude Code conversation that has rested long
// is compacted by the app (on by default, one setting in Settings > Agents), a small one is not, nor
// one compacted already; and `oyakata session send --compact` compacts a large conversation at rest
// first, typing the message in once that is over, never into it. Drives a build of the app with
// Playwright.
//
//   pnpm build && node e2e/idle-compact.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Stand-ins for Claude Code tell their turns through the app's real
// hooks and their size through its real status line; "resting long" is seconds here
// (OYAKATA_IDLE_COMPACT_MS), not the 55 minutes it is. Where nothing is to happen, it waits twice
// as long as the first compaction took to start, or twice the idle threshold if that check failed.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { giveCue, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('idle-compact-')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')
const cue = (who, what) => giveCue(out(who, 'cue'), what)
const RESTED_LONG_MS = 1500
/**
 * How long the compaction a message waits for takes: longer than the app waits to try a message into a
 * turn again (MID_TURN_AGAIN_MS in sessionMail.ts, 10 seconds). Shorter, one typed into a compaction
 * would not be seen here.
 */
const COMPACT_MS = 12_500

// Claude Code, a stand-in: draws its input box, tells its turns through the hooks and its size
// through the status line, and writes down what is pasted and sent. /compact is a turn of a while,
// ending with its size made small; "#over" is written when it ends.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const who = process.env.OYAKATA_SESSION_ID
const out = (what) => join(process.env.OYAKATA_E2E_OUT, who + '.' + what + '.txt')
writeFileSync(out('url'), process.env.OYAKATA_CLI_URL ?? '')
const settingsAt = args.indexOf('--settings')
const settings = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')) : {}
const hooks = settings.hooks ?? {}
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in-' + who, ...more }) }).catch(() => {}) : Promise.resolve()
}
// The status line's address is in the script the app wrote for this session, or (Linux, macOS) in
// the curl config beside it.
const script = /'([^']+)'/.exec(settings.statusLine?.command ?? '')?.[1]
const endpoint = script ? /["'](http:[^"']+)["']/.exec((readFileSync(script, 'utf8') + (existsSync(script.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(script.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
writeFileSync(out('statusline'), endpoint ? 'yes' : 'no')
const size = (used) =>
  endpoint &&
  fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: 'stand-in-' + who, model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, context_window: { context_window_size: 1000000, current_usage: { input_tokens: used, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, used_percentage: Math.round(used / 10000) } }),
  }).then(() => note('size ' + used), () => {})
/** Writes down what the app has been told, once it has answered. */
const note = (what) => appendFileSync(out('told'), what + '\\n')
// A short turn: what rests starts to rest afresh when it ends.
const turn = () => hook('UserPromptSubmit').then(() => new Promise((r) => setTimeout(r, 300))).then(() => hook('Stop'))
// Compacting while it waits, as Claude Code does by itself: no turn, and no Stop after it.
const compactsIdle = () => hook('PreCompact', { trigger: 'auto' }).then(() => hook('PostCompact', { trigger: 'auto' })).then(() => note('compacted'))
// A subagent that works on while the turn is over (it tells its start and stop through the hooks).
const subagent = (name) => hook(name, { agent_id: 'sub-1', agent_type: 'general-purpose', transcript_path: out('transcript').replace(/\\.txt$/, '.jsonl') })
// A turn that ends while a command it started goes on in the background (as its record says): it
// shows as working in the background, not done.
const background = async () => {
  const conv = out('conv').replace(/\\.txt$/, '.jsonl')
  await hook('UserPromptSubmit', { transcript_path: conv })
  appendFileSync(conv, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_bg1', name: 'Bash', input: { command: 'sleep 600', run_in_background: true } }] } }) + '\\n')
  appendFileSync(conv, JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_bg1', content: 'Command running in background with ID: b1.' }] }, toolUseResult: { backgroundTaskId: 'b1' } }) + '\\n')
  await hook('Stop', { transcript_path: conv })
}
const box = () => {
  const width = process.stdout.columns || 80
  const rule = '\\u2500'.repeat(width)
  process.stdout.write('\\r\\n' + rule + '\\u276f ' + '\\x1b[2mTry "fix typecheck errors"\\x1b[22m' + '\\r\\n' + rule + '  [model]\\r\\n')
}
process.stdout.write('\\x1b[?2004hclaude stand-in ready\\r\\n')
box()
let buf = ''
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
  const sent = pasted
  appendFileSync(out('enter'), sent + '\\n====\\n')
  pasted = ''
  process.stdout.write('\\r\\n(got it)\\r\\n')
  box()
  if (sent.startsWith('/compact')) {
    void hook('PreCompact')
    setTimeout(() => {
      appendFileSync(out('paste'), '#over\\n====\\n')
      void size(20000)
      void hook('PostCompact').then(() => hook('Stop'))
    }, sent === '/compact' ? 1000 : ${COMPACT_MS})
  } else void turn()
})
setInterval(() => {
  const cue = out('cue')
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  // One after the other: "size 300000, turn", say.
  void what.split(', ').reduce((before, one) => before.then(() => (one.startsWith('size ') ? size(Number(one.slice(5))) : one === 'turn' ? turn() : one === 'background' ? background() : one === 'subagent' ? subagent('SubagentStart') : one === 'subagent-stop' ? subagent('SubagentStop') : compactsIdle())), Promise.resolve())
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
    sessions: [claude('s_big', 'Big', 4), claude('s_small', 'Small', 3), claude('s_lead', 'Lead', 2), claude('s_other', 'Other', 1), claude('s_sub', 'Sub', 0), claude('s_bg', 'Bg', -1)],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1, 1, 1, 1], children: [pane('p_1', 's_big'), pane('p_2', 's_small'), pane('p_3', 's_lead'), pane('p_4', 's_other'), pane('p_5', 's_sub'), pane('p_6', 's_bg')] },
      },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${standIn}' claude` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) if (await fn()) return true
  return false
}
/** `oyakata <args>`, run in a session (at its own address). */
const as = (id, ...args) =>
  fetch(read(id, 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, cwd: work, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const entered = (id) => read(id, 'enter').split('\n====\n').filter((p) => p.trim())
const pastes = (id) => read(id, 'paste').split('\n====\n').filter((p) => p.trim())

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_E2E_OUT: userData, OYAKATA_IDLE_COMPACT_MS: String(RESTED_LONG_MS) },
})
const page = await app.firstWindow()
const statusOf = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
try {
  const ids = ['s_big', 's_small', 's_lead', 's_other', 's_sub', 's_bg']
  check('the stand-ins start, with the status line', await until(() => ids.every((id) => read(id, 'statusline') === 'yes'), 40_000), ids.map((id) => read(id, 'statusline')).join(','))
  const rests = async (title) => !['Not started', 'Working', null].includes(await statusOf(title))
  check('they rest', await until(async () => (await rests('Big')) && (await rests('Small')) && (await rests('Lead')), 20_000), String(await statusOf('Big')))

  // On by default: a large one at rest is compacted once it has rested long; a small one is not, nor
  // one that compacted by itself while it waited, though the size it last said is still the large one.
  cue('s_small', 'size 50000, turn')
  cue('s_other', 'turn, size 400000, compacts-idle')
  const begun = Date.now()
  cue('s_big', 'size 300000, turn')
  const started = await until(() => entered('s_big').includes('/compact'), RESTED_LONG_MS + 15_000)
  check('a large conversation resting long is compacted, with /compact alone', started, JSON.stringify(entered('s_big')))
  // Keep a failed start from multiplying its timeout across the remaining checks.
  const longEnough = 2 * (started ? Date.now() - begun : RESTED_LONG_MS)
  check('the compaction ends', started && (await until(() => pastes('s_big').includes('#over'), 25_000)))

  // Watch the subagent during the same quiet interval. The stand-in records every command.
  await until(async () => rests('Sub'), 20_000)
  cue('s_sub', 'size 300000, subagent, turn')
  await sleep(longEnough)
  check('a small one is not', !entered('s_small').length, JSON.stringify(entered('s_small')))
  check('not again: it is small now', entered('s_big').length === 1, JSON.stringify(entered('s_big')))
  check('after compacting by itself, the app does not compact it again', read('s_other', 'told').includes('compacted') && !entered('s_other').length, JSON.stringify([read('s_other', 'told'), entered('s_other')]))

  // Not in the middle of a subagent's work: a large conversation at rest whose subagent still works
  // is left; once that ends, it is compacted.
  check('a subagent at work: not compacted', !(await until(() => entered('s_sub').includes('/compact'), RESTED_LONG_MS)), JSON.stringify(entered('s_sub')))
  cue('s_sub', 'subagent-stop')
  check('once it ends, it is compacted', await until(() => entered('s_sub').includes('/compact'), RESTED_LONG_MS + 15_000), JSON.stringify(entered('s_sub')))

  // A turn that ended with a command still going on in the background is a break as well: the
  // conversation is compacted (not into a subagent's work, above), and what is sent after goes in
  // once, with no second /compact.
  await until(async () => rests('Bg'), 20_000)
  cue('s_bg', 'size 300000, background')
  check('working in the background is shown so', await until(async () => /background/i.test((await statusOf('Bg')) ?? ''), 10_000), String(await statusOf('Bg')))
  const bgStarted = await until(() => entered('s_bg').includes('/compact'), RESTED_LONG_MS + 15_000)
  check('and resting long, it is compacted', bgStarted, JSON.stringify(entered('s_bg')))
  check('the compaction ends', bgStarted && (await until(() => pastes('s_bg').includes('#over'), 25_000)))
  const toBg = await as('s_small', 'session', 'send', '--to', 'Bg', '--message', 'after the background compaction')
  check('a message after it goes in', toBg.ok && (await until(() => entered('s_bg').some((p) => p.includes('after the background compaction')), 10_000)), JSON.stringify([toBg, entered('s_bg').map((p) => p.slice(0, 40))]))
  await sleep(2 * RESTED_LONG_MS)
  check('and /compact is not typed twice', entered('s_bg').filter((p) => p.startsWith('/compact')).length === 1, JSON.stringify(entered('s_bg').map((p) => p.slice(0, 40))))

  // Turned off in Settings > Agents: a large one resting long is left as it is (looked at below, once
  // it has rested long).
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal')
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  const setting = modal.getByRole('checkbox', { name: 'Compact idle Claude conversations' })
  check('the setting is on at first', await setting.isChecked())
  await setting.uncheck()
  check('turning it off is saved', await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings?.compactIdleClaude === false, 5_000))
  await page.keyboard.press('Escape')
  cue('s_small', 'size 400000, turn')
  const turnedOff = Date.now()

  // send --compact (the setting has no say in it): a large conversation at rest is compacted first,
  // the message typed in once that is over, never into it.
  cue('s_lead', 'size 300000')
  await until(() => read('s_lead', 'told').includes('size 300000'))
  const first = await as('s_other', 'session', 'send', '--compact', '--to', 'Lead', '--message', 'the next task')
  check(
    'a large one at rest: compacted first',
    first.ok && first.message === 'Held for "Lead": compacting its conversation first; typed in once that is over; this session is told when it is',
    JSON.stringify(first),
  )
  // While that goes on: the one that rested long with the setting off.
  await sleep(turnedOff + longEnough - Date.now())
  check('turned off, nothing is compacted', read('s_small', 'told').includes('size 400000') && !entered('s_small').length, JSON.stringify([read('s_small', 'told'), entered('s_small')]))

  // A compaction the agent begins by itself while it waits ends with no Stop: it still rests, and
  // a message for it goes straight in.
  await until(async () => rests('Small'), 20_000)
  cue('s_small', 'compacts-idle')
  await until(() => read('s_small', 'told').includes('compacted'))
  await sleep(700)
  check('compacting by itself while it waits, it is not shown as working', await rests('Small'), String(await statusOf('Small')))
  const after = await as('s_other', 'session', 'send', '--to', 'Small', '--message', 'after the idle compaction')
  check('and a message goes straight in', after.ok && after.message === 'Sent to "Small"', JSON.stringify(after))

  // A small one is sent to as usual: the first, compacted since.
  const small = await as('s_other', 'session', 'send', '--compact', '--to', 'Big', '--message', 'one more')
  check('a small one: sent as usual', small.ok && small.message === 'Sent to "Big"', JSON.stringify(small))
  // The sent text is typed in a moment after the reply: wait for it before counting what was entered.
  await until(() => entered('s_big').some((p) => p.includes('one more')), 30_000)
  check('no compaction for it', entered('s_big').filter((p) => p.startsWith('/compact')).length === 1 && entered('s_big').at(-1).includes('one more'), JSON.stringify(entered('s_big').map((p) => p.slice(0, 40))))

  // Back to the large one, whose compaction went on meanwhile.
  check(
    'as /compact, saying who asked, then the message',
    await until(() => entered('s_lead').length >= 2, 30_000) &&
      entered('s_lead')[0] === '/compact Compacted at the request of the session "Other", through Oyakata.' &&
      entered('s_lead')[1].includes('the next task'),
    JSON.stringify(entered('s_lead').map((p) => p.slice(0, 80))),
  )
  const lead = pastes('s_lead')
  check('the message went in after the compaction was over', lead.indexOf('#over') >= 0 && lead.findIndex((p) => p.includes('the next task')) > lead.indexOf('#over'), JSON.stringify(lead.map((p) => p.slice(0, 40))))
  check('its sender is told it went in', await until(() => read('s_other', 'paste').includes('your message to the session "Lead"'), 30_000), read('s_other', 'paste').slice(-300))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
