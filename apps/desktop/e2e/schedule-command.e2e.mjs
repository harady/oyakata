// End-to-end check of `oyakata schedule`: a task added by a command is on the Scheduled page, runs at
// its time and keeps to its check, and is gone when removed. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// The session giving the commands is a stand-in for Claude Code in a mode that never asks, which tells
// the test where the app's command answers; the test posts there what the `oyakata` command would.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tomorrowAt } from './scheduledTime.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
// A folder whose project starts its sessions in Plan mode, with an effort of its own.
const planned = join(userData, 'planned')
mkdirSync(planned)

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}

/** A folder as the settings write it (permissionFolderKey in the core). */
const folderKey = (path) => (/^[A-Za-z]:/.test(path) ? path.replace(/\\/g, '/').toLowerCase() : path)
// A task saved on the page with its mode left at Default.
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({ tasks: [{ id: 'by-page', name: 'By page', enabled: false, schedule: { kind: 'manual' }, vendor: 'claude', cwd: planned, prompt: 'Look', createdAt: Date.now() }], runs: {} }),
)

const where = join(userData, 'where.json')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { writeFileSync } from 'node:fs'
// Asked whether it is signed in, as the app does to read its models: no answer, at once.
if (process.argv[2] === 'auth') process.exit(1)
if (process.env.OYAKATA_CLI_URL) writeFileSync(process.env.OYAKATA_SESSION_ID === 's_manual' ? ${JSON.stringify(`${where}.manual`)} : ${JSON.stringify(where)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdout.write('stand-in ready\\r\\n> ')
setInterval(() => {}, 1000)
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_asks', vendor: 'claude', cwd: work, title: 'Caller', createdAt: Date.now(), launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' }, { id: 's_manual', vendor: 'claude', cwd: work, title: 'Asks first', createdAt: Date.now(), launch: { permission: 'manual' }, chosenPermission: 'manual' }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p', sessionId: 's_asks' }, { kind: 'pane', id: 'p_2', sessionId: 's_manual' }] } }],
    activeWorkbenchId: 'wb',
    settings: {
      commands: { claude: `node "${standIn}"` },
      trustedFolders: [work],
      repositoryPreferences: [{ folder: planned, agent: 'claude', launch: { claude: { permission: 'plan', effort: 'low' } } }],
      // A looser mode a person picked last in a session there: for sessions someone is at, not for a task.
      rememberedPermissions: { [folderKey(planned)]: { claude: 'acceptEdits' } },
    },
  }),
)

const saved = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8'))
const taskNamed = (name) => saved().tasks.find((t) => t.name === name)
const runsOf = (name) => saved().runs[taskNamed(name)?.id] ?? []
const lines = (file) => (existsSync(join(work, file)) ? readFileSync(join(work, file), 'utf8').split('\n').filter(Boolean).length : 0)
const writes = (file) => `node -e "require('fs').appendFileSync('${file}','run\\n')"`

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  check('the calling session is running', await until(() => existsSync(where)))
  const { url, session } = JSON.parse(readFileSync(where, 'utf8'))
  const as = (from) => async (...args) => (await fetch(from.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: from.session, args, cwd: work }) })).json()
  const oyakata = as({ url, session })
  check('so is one that asks first', await until(() => existsSync(`${where}.manual`)))
  const asksFirst = as(JSON.parse(readFileSync(`${where}.manual`, 'utf8')))

  const added = await oyakata('schedule', 'add', '--name', 'By command', '--agent', 'shell', '--hourly', '0', '--prompt', writes('ran.txt'))
  check('add answers with the task', added.ok && /By command/.test(added.message), added.message)
  const gate = await oyakata('schedule', 'add', '--name', 'Gated by command', '--agent', 'shell', '--hourly', '0', '--prompt', writes('gated.txt'), '--precheck', 'node -e "process.exit(3)"')
  check('and takes a check', gate.ok && taskNamed('Gated by command')?.precheck === 'node -e "process.exit(3)"', gate.message)
  check('saved in the form the page saves', taskNamed('By command')?.cwd === work && taskNamed('By command')?.vendor === 'shell' && taskNamed('By command')?.enabled === true, JSON.stringify(taskNamed('By command')))
  const noModel = await oyakata('schedule', 'add', '--name', 'Wrong model', '--agent', 'claude', '--manual', '--prompt', 'x', '--model', 'gemini-4')
  check('a model the agent does not have is refused, with the ones it has', !noModel.ok && /has no model "gemini-4"; --model is one of: /.test(noModel.message) && !taskNamed('Wrong model'), noModel.message)
  const noEffort = await oyakata('schedule', 'add', '--name', 'Wrong effort', '--agent', 'claude', '--manual', '--prompt', 'x', '--model', 'sonnet', '--effort', 'huge')
  check('and so is an effort', !noEffort.ok && /has no effort "huge"/.test(noEffort.message) && !taskNamed('Wrong effort'), noEffort.message)
  const again = await oyakata('schedule', 'add', '--name', 'by command', '--agent', 'shell', '--manual', '--prompt', 'x')
  check('a name already taken is refused', !again.ok, again.message)

  await page.locator('.sidebar .side-nav', { hasText: 'Scheduled' }).click()
  check('the task is on the page', await until(async () => (await page.locator('.scheduled-page .scheduled-item', { hasText: 'By command' }).count()) >= 1))
  const listed = await oyakata('schedule', 'list')
  check('and in the list', listed.ok && /By command\n {2}hourly at :00 · shell/.test(listed.message), listed.message)

  await app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), tomorrowAt(10, 0, 20))
  check('at its time it runs', await until(() => lines('ran.txt') === 1), String(lines('ran.txt')))
  // The hours between now and then are recorded as missed before it.
  check('the one whose check fails is skipped', await until(() => runsOf('Gated by command').at(-1)?.status === 'skipped-check') && lines('gated.txt') === 0, JSON.stringify(runsOf('Gated by command').at(-1)))

  const paused = await oyakata('schedule', 'pause', 'By command')
  check('pause', paused.ok && taskNamed('By command')?.enabled === false, paused.message)
  const resumed = await oyakata('schedule', 'resume', 'By command')
  check('resume', resumed.ok && taskNamed('By command')?.enabled === true, resumed.message)
  const ran = await oyakata('schedule', 'run', 'Gated by command')
  check('run starts it now, without its check', ran.ok && (await until(() => lines('gated.txt') === 1)), ran.message)

  const before = { ...taskNamed('By command'), runs: runsOf('By command').length }
  const edited = await oyakata('schedule', 'edit', 'By command', '--daily', '10:00', '--name', 'Edited by command')
  const after = taskNamed('Edited by command')
  check('edit changes only what is given, and the history stays', edited.ok && /Edited by command\n {2}daily 10:00 · shell/.test(edited.message) && after?.id === before.id && after.prompt === before.prompt && after.enabled &&
    before.runs > 0 && runsOf('Edited by command').length === before.runs, `${edited.message} ${JSON.stringify(after)}`)
  check('the page shows it changed', await until(async () => (await page.locator('.scheduled-page .scheduled-item', { hasText: 'Edited by command' }).count()) >= 1))
  const taken = await oyakata('schedule', 'edit', 'Edited by command', '--name', 'gated by command')
  check('not to a name already taken', !taken.ok && !!taskNamed('Edited by command'), taken.message)
  const noCheck = await oyakata('schedule', 'edit', 'Gated by command', '--clear', 'precheck')
  check('a check is taken away', noCheck.ok && taskNamed('Gated by command')?.precheck === undefined, noCheck.message)
  check('and the name is changed back', (await oyakata('schedule', 'edit', before.id, '--name', 'By command')).ok && !!taskNamed('By command'))

  for (const doing of ['pause', 'remove', 'edit']) {
    const refused = await asksFirst('schedule', doing, 'By command', ...(doing === 'edit' ? ['--daily', '11:00'] : []))
    check(`a session that asks first may not ${doing} it, and is told where the person can`, !refused.ok && /on the Scheduled page$/.test(refused.message) && taskNamed('By command')?.enabled === true && taskNamed('By command').schedule.hour === 10, refused.message)
  }
  const itsOwn = await asksFirst('schedule', 'add', '--name', 'Its own', '--agent', 'claude', '--cwd', planned, '--model', 'sonnet', '--manual', '--prompt', 'Look')
  check('it may add one of its own, with a model the agent has', itsOwn.ok && taskNamed('Its own')?.enabled === true && taskNamed('Its own').launch?.model === 'sonnet', itsOwn.message)
  check('in the permission mode of the project of its folder', taskNamed('Its own')?.launch?.permission === 'plan', JSON.stringify(taskNamed('Its own')?.launch))
  const startedThere = await asksFirst('schedule', 'run', 'Its own')
  const itsSession = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.title === 'Its own')
  check('its session starts with the effort of that project too', startedThere.ok && (await until(() => itsSession()?.launch?.effort === 'low' && itsSession().launch.permission === 'plan')), `${startedThere.message} ${JSON.stringify(itsSession()?.launch)}`)
  const held = () => JSON.stringify(taskNamed('Its own'))
  const itsWas = held()
  for (const more of [['--permission', 'bypassPermissions'], ['--precheck', 'git fetch'], ['--agent', 'shell'], ['--prompt', '!make']]) {
    const refused = await asksFirst('schedule', 'edit', 'Its own', ...more)
    check(`it may not edit it to do more than it may (${more.join(' ')})`, !refused.ok && held() === itsWas, refused.message)
  }
  const itsNew = await asksFirst('schedule', 'edit', 'Its own', '--prompt', 'Look again')
  check('it may change its prompt, in the same mode', itsNew.ok && taskNamed('Its own')?.prompt === 'Look again' && taskNamed('Its own').launch?.permission === 'plan' && taskNamed('Its own').launch.model === 'sonnet', itsNew.message)
  check('pause it', (await asksFirst('schedule', 'pause', 'Its own')).ok && taskNamed('Its own')?.enabled === false)
  check('and remove it', (await asksFirst('schedule', 'remove', 'Its own')).ok && !taskNamed('Its own'))

  await page.locator('.scheduled-item', { hasText: 'By page' }).click()
  await page.getByRole('button', { name: 'Run now' }).click()
  const byPage = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.title === 'By page')
  check('a task with no mode of its own starts in the project’s, not the one last picked there', await until(() => byPage()?.launch?.permission === 'plan'), JSON.stringify(byPage()?.launch))

  const timed = await oyakata('schedule', 'edit', 'By page', '--daily', '08:00')
  check('another time leaves its mode at Default, and it paused', timed.ok && !taskNamed('By page')?.launch?.permission && taskNamed('By page')?.enabled === false, JSON.stringify(taskNamed('By page')))
  const worded = await oyakata('schedule', 'edit', 'By page', '--prompt', 'Look closer')
  check('another prompt keeps the mode it has now', worded.ok && taskNamed('By page')?.launch?.permission === 'plan', worded.message)

  const removed = await oyakata('schedule', 'remove', 'By command')
  check('remove takes it away', removed.ok && !taskNamed('By command'), removed.message)
  check('from the page too', await until(async () => (await page.locator('.scheduled-page .scheduled-item', { hasText: /^By command/ }).count()) === 0))
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
