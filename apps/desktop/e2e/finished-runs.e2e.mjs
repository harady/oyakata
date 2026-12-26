// End-to-end check of scheduled runs that are finished: the agent of one that nobody has open is
// stopped after a while (an hour; seconds here), its row says "Sleeping", and once opened it goes on
// with the same conversation. One that asks something, failed, still has work in the background,
// planned to go on later by itself or did not say whether it did, watches another session, has a message waiting for it or is open in a pane is left running, and so is a session nobody scheduled. Drives a build of the app
// with Playwright.
//
//   pnpm build && node e2e/finished-runs.e2e.mjs
//
// No real agent is started: Claude Code's place is taken by a stand-in that does what its prompt says.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tomorrowAt } from './scheduledTime.mjs'
import { alive, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
const RESTS_MS = 5000

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await fn()) return true
  return false
}

const log = join(userData, 'agents.jsonl')
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(fakeClaude, `import { appendFileSync, readFileSync } from 'node:fs'
import { exec } from 'node:child_process'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const resumed = after('--resume')
const session_id = resumed ?? after('--session-id')
const out = (o) => process.stdout.write(JSON.stringify({ session_id, ...o }) + '\\n')
// Its turns begin and end with the hooks it was given, as Claude Code's do.
const hooks = JSON.parse(readFileSync(after('--settings'), 'utf8')).hooks ?? {}
const hook = async (name, extra = {}) => {
  const h = hooks[name]?.[0]?.hooks?.[0]
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(h?.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, name) => ((h.allowedEnvVars ?? []).includes(name) ? process.env[name] ?? '' : all))
  if (h?.url) await fetch(h.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id, ...extra }) }).catch(() => {})
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line)
  if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
  if (m.type !== 'user') return
  const said = typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join('')
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, session: session_id, resumed: !!resumed, said }) + '\\n')
  await hook('UserPromptSubmit', { prompt: said })
  if (said.includes('Ask first')) return out({ type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'a' }, tool_use_id: 'toolu_a' } })
  // The app hears of a new session a moment after its agent starts, later than this one is ready.
  if (said.includes('Watch it')) await new Promise((done) => setTimeout(done, 3000))
  if (said.includes('Watch it')) await new Promise((done) => exec('oyakata session watch "By hand"', (err, stdout, stderr) => { appendFileSync(${JSON.stringify(log + '.watch')}, String(err ?? '') + stdout + stderr); done() }))
  // Four messages at once: the fourth waits for its turn in the minute (see SESSION_SEND_LIMITS).
  if (said.includes('Send four')) for (const n of [1, 2, 3, 4]) setTimeout(() => exec('oyakata session send --to "Mailed run" --message "Mail ' + n + '"'), 2000 + n * 300)
  if (said.includes('Build on')) out({ type: 'system', subtype: 'task_started', task_id: 'build', task_type: 'local_bash', description: 'Long build', is_backgrounded: true })
  out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Heard: ' + said }] } })
  if (!said.includes('Fail')) await hook('Stop', { background_tasks: [], ...(said.includes('Tell nothing') ? {} : { session_crons: said.includes('Plan ahead') ? [{ id: 'cron-1', schedule: '7 9 * * *', recurring: false, prompt: 'Look again' }] : [] }) })
  out({ type: 'result', subtype: said.includes('Fail') ? 'error_during_execution' : 'success', is_error: said.includes('Fail'), result: 'done' })
})
`)
const heard = () => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
const agentOf = (said) => heard().findLast((h) => h.said.includes(said))
const runs = (said) => {
  const agent = agentOf(said)
  return !!agent && alive(agent.pid)
}

const created = tomorrowAt(9, 30)
const task = (id, name, prompt) => ({ id, name, enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: work, prompt, createdAt: created })
const tasks = [{ ...task('t-done', 'Morning notes', 'Write notes'), reuseSession: true }, task('t-ask', 'Asking run', 'Ask first'), task('t-fail', 'Failing run', 'Fail now'), task('t-build', 'Building run', 'Build on'), task('t-watch', 'Watching run', 'Watch it'), task('t-plan', 'Planning run', 'Plan ahead'), task('t-quiet', 'Quiet run', 'Tell nothing'), task('t-open', 'Opened run', 'Read along'), task('t-recv', 'Mailed run', 'Wait for mail'), task('t-send', 'Sending run', 'Send four')]
writeFileSync(join(userData, 'scheduled-tasks.json'), JSON.stringify({ tasks, runs: {}, checkedAt: {} }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
    sessions: [{ id: 'hand', title: 'By hand', vendor: 'claude', cwd: work, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 'hand' } }],
    settings: { commands: { claude: `node '${fakeClaude}'` } },
  }),
)

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_FINISHED_RUN_MS: String(RESTS_MS) },
})
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const row = (name) => page.locator('.sidebar .session', { hasText: name })
  const sleeping = async (name) => (await row(name).getByText('Sleeping', { exact: true }).count()) === 1
  const send = async (text) => {
    const box = page.locator('.pane .composer textarea').first()
    await box.waitFor({ timeout: 20_000 })
    await box.fill(text)
    await box.press('Enter')
  }

  // A session started by hand, its turn over and its tab closed: not a run of a task.
  await send('Hello by hand')
  check('the one started by hand answers', await until(() => runs('Hello by hand')))
  await page.getByRole('button', { name: 'Close tab By hand' }).click()

  for (const t of tasks) await page.evaluate((id) => window.oyakata.runScheduledTaskNow(id), t.id)
  check('the runs start', await until(() => tasks.every((t) => runs(t.prompt)), 40_000), JSON.stringify(heard()))
  check('and one of them watches the session started by hand', await until(() => existsSync(log + '.watch')) && readFileSync(log + '.watch', 'utf8').startsWith('Watching'), existsSync(log + '.watch') ? readFileSync(log + '.watch', 'utf8').trim() : 'no answer')
  await row('Opened run').click()
  await page.locator('.pane .composer textarea').first().waitFor()

  check('the finished run nobody has open is stopped', await until(() => !runs('Write notes'), RESTS_MS + 15_000))
  check('and its row says it sleeps', await until(() => sleeping('Morning notes'), 5000))
  // Each of the others has been looked at twice by then.
  await sleep(RESTS_MS * 2 + 1000)
  check('one that asks something runs on', runs('Ask first') && !(await sleeping('Asking run')))
  check('one that failed runs on', runs('Fail now') && !(await sleeping('Failing run')))
  check('one with work in the background runs on', runs('Build on') && !(await sleeping('Building run')))
  check('one that watches another session runs on', runs('Watch it') && !(await sleeping('Watching run')))
  check('one that planned to go on later runs on', runs('Plan ahead') && !(await sleeping('Planning run')))
  check('and so does one that did not say whether it did', runs('Tell nothing') && !(await sleeping('Quiet run')))
  check('one open in a pane runs on', runs('Read along') && !(await sleeping('Opened run')))
  check('a session started by hand runs on', runs('Hello by hand') && !(await sleeping('By hand')))

  // A task that goes on in its last session wakes that one, and it is stopped again after.
  const first = agentOf('Write notes')
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('t-done'))
  check('its next run goes on in the same conversation', await until(() => agentOf('Write notes').pid !== first.pid) && agentOf('Write notes').resumed && agentOf('Write notes').session === first.session, JSON.stringify([first, agentOf('Write notes')]))
  check('and it is stopped again', await until(async () => !runs('Write notes') && await sleeping('Morning notes'), RESTS_MS + 15_000))

  // Opened, it goes on where it was.
  const before = agentOf('Write notes')
  await row('Morning notes').click()
  check('opened, the row no longer says it sleeps', await until(async () => !(await sleeping('Morning notes'))))
  await send('And one more')
  check('a message sent to it reaches the same conversation', await until(() => runs('And one more')) && agentOf('And one more').resumed && agentOf('And one more').session === before.session, JSON.stringify([before, agentOf('And one more')]))
  await row('Opened run').click()
  await page.getByRole('button', { name: 'Close tab Opened run' }).click()
  // Three messages went at once, and it came to rest again: the fourth comes in the next minute.
  check('a message waiting for its turn reaches a finished run', await until(() => !!agentOf('Mail 4'), 90_000), JSON.stringify(heard().filter((h) => h.said.includes('Mail'))))
  check('its agent was not stopped meanwhile', agentOf('Mail 4')?.pid === agentOf('Wait for mail')?.pid, JSON.stringify([agentOf('Wait for mail'), agentOf('Mail 4')]))
  check('the other is stopped too once its tab is closed', await until(() => !runs('Read along'), RESTS_MS * 2 + 15_000))
  check('and the one opened runs on', runs('And one more'))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
