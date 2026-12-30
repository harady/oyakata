// End-to-end check that a bar's Continue does not send words waiting in a terminal's box along
// with its own: with a draft there nothing is sent, with an empty box the agent is asked to go on.
// Drives a build of the app with Playwright, the agent stood in for.
//
//   pnpm build && node e2e/go-on-draft.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { giveCue, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('go-on-draft-')
const out = (what) => join(userData, `claude.${what}.txt`)
const read = (what) => (existsSync(out(what)) ? readFileSync(out(what), 'utf8') : '')

// Claude Code's stand-in: draws its input box, tells its turns through the app's hooks, and writes
// down what is pasted into it. Told by a file: 'lose' ends a turn that got no reply, 'draft' shows
// words waiting in the box, 'empty' the box without them.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args[0] === '--version' || args.includes('-p')) process.exit(0)
const out = (what) => join(process.env.OYAKATA_E2E_OUT, 'claude.' + what + '.txt')
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...more }) }).catch(() => {}) : Promise.resolve()
}
const box = (words) => {
  const rule = '\\u2500'.repeat(process.stdout.columns || 80)
  process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[H' + rule + '\\u276f ' + (words ?? '\\x1b[2mTry "fix typecheck errors"\\x1b[22m') + '\\r\\n' + rule + '  [model]\\r\\n')
}
process.stdout.write('\\x1b[?2004h')
box()
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => appendFileSync(out('input'), d))
writeFileSync(out('started'), 'started')
setInterval(() => {
  const cue = out('cue')
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'lose') void hook('UserPromptSubmit').then(() => hook('StopFailure', { error: 'unknown' })).then(() => box())
  if (what === 'draft') box('half a thought')
  if (what === 'empty') box()
}, 100)
`,
)

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_lead', vendor: 'claude', cwd: work, title: 'Lead', createdAt: 1, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_lead', tabs: ['s_lead'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${standIn}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 20_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) if (await fn()) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir, ...rootArgs],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_E2E_OUT: userData },
})
try {
  const page = await app.firstWindow()
  const rows = page.locator('.pane .xterm-rows')
  const shows = (text) => until(async () => (await rows.innerText().catch(() => '')).includes(text))
  const button = page.locator('.sign-in-bar.unreached').getByRole('button', { name: 'Continue' })
  const asked = () => read('input').includes('Please continue')
  check('the agent starts', await until(() => read('started'), 40_000))
  giveCue(out('cue'), 'lose')
  check('a turn that got no reply offers to go on', await button.waitFor({ timeout: 20_000 }).then(() => true, () => false))
  giveCue(out('cue'), 'draft')
  check('words wait in the box', await shows('half a thought'))
  await button.click()
  await sleep(2_000)
  check('with words waiting, Continue sends nothing', !asked(), JSON.stringify(read('input').slice(-200)))
  check('and the terminal takes the keys, the button still there', (await page.evaluate(() => !!document.activeElement?.closest('.xterm'))) && (await button.count()) === 1)
  giveCue(out('cue'), 'empty')
  check('the box is empty again', await until(async () => !(await rows.innerText()).includes('half a thought')))
  // Its screen is to keep still a moment before it is typed into, as for a person it would have.
  await sleep(1_500)
  await button.click()
  check('with an empty box, Continue asks the agent to go on', await until(asked), JSON.stringify(read('input').slice(-200)))
} finally {
  await app.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
