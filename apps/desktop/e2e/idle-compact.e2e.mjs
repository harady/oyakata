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
// (OYAKATA_IDLE_COMPACT_MS), not the 55 minutes it is.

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
const RESTED_LONG_MS = 4000

// Claude Code, a stand-in: draws its input box, tells its turns through the hooks and its size
// through the status line, and writes down what is pasted and sent. /compact is a turn of 15 seconds
// (longer than the app waits to try a message into a turn again), ending with its size made small;
// "#over" is written when it ends.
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
// The status line's address is in the script the app wrote for this session.
const script = /'([^']+)'/.exec(settings.statusLine?.command ?? '')?.[1]
const endpoint = script ? /'(http:[^']+)'/.exec(readFileSync(script, 'utf8'))?.[1] : undefined
writeFileSync(out('statusline'), endpoint ? 'yes' : 'no')
const size = (used) =>
  endpoint &&
  fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: 'stand-in-' + who, model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, context_window: { context_window_size: 1000000, current_usage: { input_tokens: used, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, used_percentage: Math.round(used / 10000) } }),
  }).catch(() => {})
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
    }, 15000)
  } else void hook('UserPromptSubmit').then(() => setTimeout(() => void hook('Stop'), 300))
})
setInterval(() => {
  const cue = out('cue')
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what.startsWith('size:')) void size(Number(what.slice(5)))
  // A short turn: what rests starts to rest afresh.
  if (what === 'turn') void hook('UserPromptSubmit').then(() => setTimeout(() => void hook('Stop'), 300))
  // Compacting while it waits, as Claude Code does by itself: no turn, and no Stop after it.
  if (what === 'compacts-idle') void hook('PreCompact', { trigger: 'auto' }).then(() => hook('PostCompact', { trigger: 'auto' }))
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
    sessions: [claude('s_big', 'Big', 4), claude('s_small', 'Small', 3), claude('s_lead', 'Lead', 2), claude('s_other', 'Other', 1)],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1, 1], children: [pane('p_1', 's_big'), pane('p_2', 's_small'), pane('p_3', 's_lead'), pane('p_4', 's_other')] },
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
const pastes = (id) => read(id, 'paste').split('\n====\n').filter((p) => p.trim())

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_E2E_OUT: userData, OYAKATA_IDLE_COMPACT_MS: String(RESTED_LONG_MS) },
})
const page = await app.firstWindow()
const statusOf = (title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
try {
  const ids = ['s_big', 's_small', 's_lead', 's_other']
  check('the stand-ins start, with the status line', await until(() => ids.every((id) => read(id, 'statusline') === 'yes'), 40_000), ids.map((id) => read(id, 'statusline')).join(','))
  const rests = async (title) => !['Not started', 'Working', null].includes(await statusOf(title))
  check('they rest', await until(async () => (await rests('Big')) && (await rests('Small')) && (await rests('Lead')), 20_000), String(await statusOf('Big')))

  // On by default: a large one at rest is compacted once it has rested long; a small one is not.
  cue('s_big', 'size:300000')
  cue('s_small', 'size:50000')
  await sleep(300)
  cue('s_big', 'turn')
  cue('s_small', 'turn')
  check('a large conversation resting long is compacted, with /compact alone', await until(() => entered('s_big').includes('/compact'), RESTED_LONG_MS + 15_000), JSON.stringify(entered('s_big')))
  check('a small one is not', !entered('s_small').length, JSON.stringify(entered('s_small')))
  check('the compaction ends', await until(() => pastes('s_big').includes('#over'), 25_000))
  await sleep(RESTED_LONG_MS * 2 + 2000)
  check('not again: it is small now', entered('s_big').length === 1, JSON.stringify(entered('s_big')))

  // Turned off in Settings > Agents: a large one resting long is left as it is.
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal')
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  const setting = modal.getByRole('checkbox', { name: 'Compact idle Claude conversations' })
  check('the setting is on at first', await setting.isChecked())
  await setting.uncheck()
  await page.waitForTimeout(600)
  check('turning it off is saved', JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings?.compactIdleClaude === false)
  await page.keyboard.press('Escape')
  cue('s_small', 'size:400000')
  await sleep(300)
  cue('s_small', 'turn')
  await sleep(RESTED_LONG_MS * 2 + 2000)
  check('turned off, nothing is compacted', !entered('s_small').some((p) => p.startsWith('/compact')), JSON.stringify(entered('s_small')))

  // send --compact (the setting has no say in it): a large conversation at rest is compacted first,
  // the message typed in once that is over, never into it.
  cue('s_lead', 'size:300000')
  await sleep(1000)
  const first = await as('s_other', 'session', 'send', '--compact', '--to', 'Lead', '--message', 'the next task')
  check(
    'a large one at rest: compacted first',
    first.ok && first.message === 'Held for "Lead": compacting its conversation first; typed in once that is over; this session is told when it is',
    JSON.stringify(first),
  )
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

  // A compaction the agent begins by itself while it waits ends with no Stop: it still rests, and
  // a message for it goes straight in.
  await until(async () => rests('Small'), 20_000)
  cue('s_small', 'compacts-idle')
  await sleep(1500)
  check('compacting by itself while it waits, it is not shown as working', await rests('Small'), String(await statusOf('Small')))
  const after = await as('s_other', 'session', 'send', '--to', 'Small', '--message', 'after the idle compaction')
  check('and a message goes straight in', after.ok && after.message === 'Sent to "Small"', JSON.stringify(after))

  // One it began by itself while it waited is not followed by the app's own /compact, though the
  // size it last said is still the large one.
  await page.getByRole('button', { name: 'Settings' }).click()
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  await setting.check()
  await page.keyboard.press('Escape')
  const compactions = () => entered('s_other').filter((p) => p.startsWith('/compact')).length
  cue('s_other', 'turn')
  await sleep(1500)
  cue('s_other', 'size:400000')
  await sleep(300)
  cue('s_other', 'compacts-idle')
  await sleep(RESTED_LONG_MS * 2 + 2000)
  check('after compacting by itself, the app does not compact it again', compactions() === 0, JSON.stringify(entered('s_other').map((p) => p.slice(0, 40))))

  // A small one is sent to as usual.
  await sleep(1500)
  const small = await as('s_other', 'session', 'send', '--compact', '--to', 'Lead', '--message', 'one more')
  check('a small one: sent as usual', small.ok && small.message === 'Sent to "Lead"', JSON.stringify(small))
  check('no compaction for it', entered('s_lead').filter((p) => p.startsWith('/compact')).length === 1, JSON.stringify(entered('s_lead').map((p) => p.slice(0, 40))))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
