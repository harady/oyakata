// End-to-end check of scheduled tasks for agents of one's own: one whose chat starts another program
// than its terminal is looked for by the program the run starts, and one since removed from the
// settings fails, with no session or worktree made for it. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs; the agent is a small stand-in that speaks ACP, and the
// time is not waited for (see scheduled.e2e.mjs).
//
//   pnpm build && pnpm e2e scheduled-own-agent

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tomorrowAt } from './scheduledTime.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const repository = join(userData, 'project')
mkdirSync(repository)
const git = (...args) => execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'First')

const prompts = join(userData, 'prompts.log')
const agent = join(userData, 'talker.mjs')
writeFileSync(agent, `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } })
  else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: 'talk-1' } })
  else if (m.method === 'session/prompt') {
    appendFileSync(${JSON.stringify(prompts)}, JSON.stringify(m.params.prompt) + '\\n')
    out({ id: m.id, result: { stopReason: 'end_turn' } })
  } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
})
`)
const stateFile = join(userData, 'state.json')
const tasksFile = join(userData, 'scheduled-tasks.json')
const created = tomorrowAt(9, 30)
const task = (id, name, vendor) => ({ id, name, enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor, cwd: repository, prompt: `Words for ${name}`, worktree: true, createdAt: created })
writeFileSync(tasksFile, JSON.stringify({
  tasks: [task('sched-talk', 'Talk', 'custom-talker'), task('sched-gone', 'Gone', 'custom-gone')],
  runs: {},
  checkedAt: { 'sched-talk': created, 'sched-gone': created },
}))
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }],
  activeWorkbenchId: 'wb',
  settings: {
    customAgents: [{ id: 'custom-talker', label: 'Talker', command: 'oyakata-missing-terminal', acp: `node '${agent}'` }],
    // Set as its command in the settings: a test run does not look for an agent's own command.
    commands: { 'custom-talker': 'oyakata-missing-terminal' },
    sessionViews: { 'custom-talker': 'chat' },
  },
}))
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const runs = (id) => read(tasksFile).runs[id] ?? []
const sessions = () => read(stateFile).sessions

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  await app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), tomorrowAt(10, 0, 20))
  check('both tasks are looked at', await until(() => runs('sched-talk').length === 1 && runs('sched-gone').length === 1), JSON.stringify(read(tasksFile).runs))

  check('with only its chat program here, a run that starts a chat starts', runs('sched-talk')[0]?.status === 'started', JSON.stringify(runs('sched-talk')))
  check('and is given its prompt', await until(() => existsSync(prompts) && readFileSync(prompts, 'utf8').includes('Words for Talk')))

  check('a run of a removed agent fails, and says why', runs('sched-gone')[0]?.status === 'failed' && /no longer in Settings/.test(runs('sched-gone')[0]?.detail ?? ''), JSON.stringify(runs('sched-gone')))
  await page.waitForTimeout(1000)
  check('no session is made for it', !sessions().some((s) => s.vendor === 'custom-gone'), JSON.stringify(sessions().map((s) => s.title)))
  const branches = git('branch', '--list', 'worktree-*', '--format=%(refname:short)').trim().split(/\r?\n/).filter(Boolean)
  check('nor a worktree', branches.length === 1, branches.join())
} finally {
  if (!(await closeApp(app, 'the schedule'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)
