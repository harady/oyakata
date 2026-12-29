// End-to-end check of scheduled tasks: a task due starts a session in its folder with its prompt,
// listed and unread, in no pane; times missed are recorded, not made up; and it runs while the
// window is closed to its icon and its page folded. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// The time is not waited for: the check tells the app to look at its tasks as if it were then.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { tomorrowAt } from './scheduledTime.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// As git gives it: the Mac's temporary folder is reached through a link.
const userData = realpathSync(tempFolder())
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
// A folder in a git repository, to see the worktree choice offered only there.
const gitWork = join(userData, 'git-work')
mkdirSync(gitWork)
const git = (...args) => execFileSync('git', ['-C', gitWork, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8', windowsHide: true })
git('init', '-q')
git('commit', '-q', '--allow-empty', '-m', 'Start the test repository')
const existingTree = join(userData, 'existing-tree')
git('worktree', 'add', '-q', '-b', 'task-checkout', existingTree)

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
    await sleep(50)
  }
  return false
}

// A plain shell task: its prompt is a command that writes a line for each run.
const ranFile = join(work, 'ran.txt')
const command = `node -e "require('fs').appendFileSync('ran.txt','run\\n')"`
const fakeClaude = join(userData, 'fake-claude.mjs')
const chatPrompt = join(userData, 'chat-prompt.txt')
const chatArgs = join(userData, 'chat-args.txt')
writeFileSync(fakeClaude, `import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const session_id = args[args.indexOf('--session-id') + 1]
// Only a session's start is written down, not a check of what the agent offers.
if (args.includes('--session-id')) writeFileSync(${JSON.stringify(chatArgs)}, JSON.stringify(args))
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id }))
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line).message
  if (!message) return
  writeFileSync(${JSON.stringify(chatPrompt)}, JSON.stringify(message))
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id }))
})
`)
const created = tomorrowAt(9, 30)
const historyBase = Date.now() - 60_000
writeFileSync(
  join(userData, 'scheduled-tasks.json'),
  JSON.stringify({
    tasks: [
      { id: 'sched-1', name: 'Hourly check', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: work, prompt: command, createdAt: created },
      { id: 'sched-chat', name: 'Chat check', enabled: false, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'claude', cwd: work, prompt: 'Check the summary', launch: { model: 'opus', effort: 'high' }, createdAt: created },
      { id: 'sched-gate', name: 'Gated check', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: work, prompt: command, precheck: 'node -e "process.exit(3)"', createdAt: created },
      { id: 'sched-git', name: 'Git check', enabled: false, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'shell', cwd: gitWork, prompt: command, createdAt: created },
      { id: 'sched-wt', name: 'Tree check', enabled: false, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'shell', cwd: work, prompt: command, worktree: true, createdAt: created },
    ],
    runs: {
      'sched-chat': Array.from({ length: 12 }, (_, i) => ({
        taskId: 'sched-chat',
        dueAt: historyBase - (12 - i) * 86_400_000,
        at: historyBase - (12 - i) * 86_400_000,
        // The oldest ended in a way only a later version knows, before going back to this one.
        status: i ? 'skipped-missed' : 'skipped-another-way',
      })),
    },
    checkedAt: { 'sched-1': created, 'sched-gate': created },
  }),
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: { commands: { codex: 'oyakata-test-missing-codex', claude: `node '${fakeClaude}'` } } }),
)
const runs = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs['sched-1'] ?? []
const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
const ran = () => (existsSync(ranFile) ? readFileSync(ranFile, 'utf8').split('\n').filter(Boolean).length : 0)

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_FOLD_AFTER_MS: '1500', OYAKATA_SCHEDULED_WAITING_LOOK_MS: '1000', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const lookAt = (at) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
// Captured by Electron itself after a repaint: CDP screenshots of an off-screen window can be stale.
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  mkdirSync(shotsDir, { recursive: true })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })

  // Before it is due, nothing; at 10:00 it runs.
  await lookAt(tomorrowAt(9, 59))
  check('before it is due, nothing runs', runs().length === 0, JSON.stringify(runs()))
  await lookAt(tomorrowAt(10, 0, 20))
  check('due, it starts a session', await until(() => runs().length === 1 && runs()[0].status === 'started'), JSON.stringify(runs()))
  const gated = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs['sched-gate'] ?? []
  check('a task whose check fails is skipped, not started', await until(() => gated().length === 1 && gated()[0].status === 'skipped-check'), JSON.stringify(gated()))
  check('and says how the check ended', /3/.test(gated()[0]?.detail ?? ''), JSON.stringify(gated()))
  const first = () => sessions().find((s) => s.id === runs()[0]?.sessionId)
  check('named after the task, in its folder, unread', await until(() => first()?.title === 'Hourly check' && first()?.cwd === work && first()?.unread === true), JSON.stringify(first()))
  check('and given its prompt', await until(() => ran() === 1), String(ran()))
  check('in no pane: what is shown does not change', (await page.locator('.pane .xterm').count()) === 0)
  check('listed in the sidebar', await until(async () => (await page.locator('.sidebar .session', { hasText: 'Hourly check' }).count()) === 1))
  check('with no day beside it, the only one of its name', (await page.locator('.sidebar .session .s-day').count()) === 0)

  // The page: opened from the sidebar as a tab, listing the task with when it runs and its runs.
  const sidebar = page.locator('.sidebar')
  const searchTasks = page.getByRole('searchbox', { name: 'Search tasks' })
  const selectedTask = page.locator('.scheduled-item.on .si-name')
  const searchFocused = () => searchTasks.evaluate((input) => input === document.activeElement)
  await sidebar.getByRole('button', { name: 'Scheduled', exact: true }).click()
  await page.locator('.scheduled-item', { hasText: 'Hourly check' }).waitFor()
  check('opening the scheduled page without a task leaves the list unselected',
    (await selectedTask.count()) === 0 && (await page.locator('.scheduled-edit input').count()) === 0)
  await searchTasks.fill('check')
  await searchTasks.press('ArrowDown')
  check('ArrowDown in the unselected list chooses the first visible task and keeps search focused',
    (await selectedTask.innerText()) === 'Hourly check' && (await searchFocused()))
  await searchTasks.press('ArrowDown')
  check('the next visible row can be chosen before the page is closed', (await selectedTask.innerText()) === 'Chat check')
  const scheduledTabBox = await page.locator('.pane .scheduled-tab.on').evaluate((el) => {
    const tab = el.getBoundingClientRect()
    const x = el.querySelector('.tab-x').getBoundingClientRect()
    return { gap: Math.round((tab.right - x.right) * 10) / 10, width: Math.round(tab.width * 10) / 10 }
  })
  check('the Scheduled tab puts its close button at the right edge',
    scheduledTabBox.width >= 88 && scheduledTabBox.width <= 221 && scheduledTabBox.gap >= 4 && scheduledTabBox.gap <= 10,
    JSON.stringify(scheduledTabBox))
  await page.getByRole('button', { name: 'Close tab Scheduled', exact: true }).click()

  const sidebarTasks = sidebar.getByRole('list', { name: 'Scheduled tasks' })
  check('scheduled task rows are folded at first', !(await sidebarTasks.isVisible()))
  await sidebar.getByRole('button', { name: 'Show scheduled tasks', exact: true }).click()
  const directTask = sidebarTasks.getByRole('button', { name: 'Hourly check', exact: true })
  await directTask.click()
  check('the sidebar opens the scheduled tasks page as a tab', await until(async () => (await page.locator('.pane .scheduled-tab.on').count()) === 1 && (await page.locator('.scheduled-page').count()) === 1))
  check('the sidebar row selects its task directly', await until(async () =>
    (await directTask.getAttribute('aria-current')) === 'true' &&
      (await page.locator('.scheduled-edit input').first().inputValue()) === 'Hourly check'))
  await sidebar.getByRole('button', { name: 'Hide scheduled tasks', exact: true }).click()
  check('the sidebar list can be folded without closing the task', !(await sidebarTasks.isVisible()) && await page.locator('.scheduled-tab.on').isVisible())
  const item = page.locator('.scheduled-item', { hasText: 'Hourly check' })
  check('it lists the task, with when it runs', await until(async () => (await item.count()) === 1 && (await item.innerText()).includes('Every hour at :00')))
  check('the list shows the latest result and time', (await item.locator('.si-last').innerText()).startsWith('Last run: Started · '))
  const filterMenu = page.locator('.scheduled-filter-menu summary')
  await filterMenu.click()
  const taskStatus = page.getByRole('combobox', { name: 'Filter tasks by status' })
  await searchTasks.fill('SUMMARY')
  check('search is case-insensitive and includes the instructions', (await page.locator('.scheduled-item .si-name').allTextContents()).join() === 'Chat check')
  await taskStatus.selectOption('enabled')
  check('the status filter also applies to search results', await page.getByText('No matching tasks').isVisible())
  await taskStatus.selectOption('paused')
  check('paused tasks can be shown on their own', (await page.locator('.scheduled-item .si-name').allTextContents()).join() === 'Chat check')
  await searchTasks.clear()
  await taskStatus.selectOption('all')
  const taskOrder = page.getByRole('combobox', { name: 'Sort tasks' })
  const taskNames = () => page.locator('.scheduled-item .si-name').allTextContents()
  const agentFilter = page.getByRole('combobox', { name: 'Filter tasks by agent' })
  const lastRunFilter = page.getByRole('combobox', { name: 'Filter tasks by last run' })
  await agentFilter.selectOption('claude')
  check('the agent filter leaves just its tasks', (await taskNames()).join(',') === 'Chat check')
  await lastRunFilter.selectOption('started')
  check('filters can be combined with the latest run result', await page.getByText('No matching tasks').isVisible())
  await agentFilter.selectOption({ label: 'All agents' })
  check('only the task that last started remains', (await taskNames()).join(',') === 'Hourly check')
  await lastRunFilter.selectOption('skipped')
  check('the skipped filter accepts both missed runs and failed prechecks', (await taskNames()).join(',') === 'Chat check,Gated check')
  await lastRunFilter.selectOption('never')
  check('tasks with no runs can be shown alone', (await taskNames()).join(',') === 'Git check,Tree check')
  await lastRunFilter.selectOption('all')
  await filterMenu.click()
  await taskOrder.selectOption('name')
  check('the list can be sorted by name', (await taskNames()).join(',') === 'Chat check,Gated check,Git check,Hourly check,Tree check')
  await taskOrder.selectOption('last-run')
  const byLastRun = await taskNames()
  check('newer runs sort before older runs, with tasks that never ran at the end', byLastRun.slice(0, 2).sort().join(',') === 'Gated check,Hourly check' && byLastRun.slice(2).join(',') === 'Chat check,Git check,Tree check')
  await taskOrder.selectOption('added')
  await searchTasks.fill('check')
  check('the sidebar-selected task is still selected when the search starts', (await selectedTask.innerText()) === 'Hourly check')
  await searchTasks.press('ArrowDown')
  check('ArrowDown moves from the selected task to the next row and keeps search focused',
    (await selectedTask.innerText()) === 'Chat check' && (await searchFocused()))
  await searchTasks.press('ArrowUp')
  check('ArrowUp returns to the previous row and keeps search focused',
    (await selectedTask.innerText()) === 'Hourly check' && (await searchFocused()))
  await searchTasks.clear()
  await item.click()
  check('chosen, its form shows it', await until(async () => (await page.locator('.scheduled-edit input').first().inputValue()) === 'Hourly check'))
  check('with one account an agent, its form has no list of them', (await page.locator('.scheduled-edit').getByRole('combobox', { name: 'Agent', exact: true }).count()) === 1 && (await page.locator('.scheduled-edit').getByRole('combobox', { name: 'Account', exact: true }).count()) === 0)
  check('with its run', await until(async () => (await page.locator('.scheduled-runs li.started').count()) === 1))
  await page.waitForTimeout(400)
  await shot('scheduled-page.png')
  // Opened from its run, the session is shown.
  await page.locator('.scheduled-runs button', { hasText: 'Open session' }).click()
  check('a run opens its session', await until(async () => (await page.locator('.pane .tab.on', { hasText: 'Hourly check' }).count()) === 1))
  // Opened again, it is the same tab, the task still chosen.
  await page.locator('.sidebar .side-nav', { hasText: 'Scheduled' }).click()
  check('opened again, the one tab comes back', await until(async () => (await page.locator('.scheduled-tab').count()) === 1 && (await page.locator('.scheduled-tab.on').count()) === 1))
  // The tab is active before the remounted page has received its list of tasks.
  check('with the task still chosen', await until(async () => (await page.locator('.scheduled-item.on', { hasText: 'Hourly check' }).count()) === 1))

  await page.locator('.scheduled-item', { hasText: 'Chat check' }).click()
  const chatHistory = page.getByRole('region', { name: 'Chat check', exact: true }).getByRole('region', { name: 'Runs', exact: true })
  const historyRows = chatHistory.getByRole('listitem')
  const showMore = chatHistory.getByRole('button', { name: 'Show more', exact: true })
  await showMore.waitFor({ state: 'visible' })
  check('the first page shows ten recent runs', await historyRows.count() === 10)
  await showMore.click()
  await showMore.waitFor({ state: 'hidden' })
  check('show more displays the remaining stored runs', await historyRows.count() === 12)
  check('one that ended in a way this version does not know is shown as skipped', (await historyRows.last().locator('.sr-what').innerText()) === 'Skipped', await historyRows.last().innerText())
  const field = (name) => page.locator('.scheduled-edit .launch-options label', { hasText: new RegExp(`^${name}`) })
  check('a task shows the model and effort it starts with', await until(async () => (await field('Model').locator('input').inputValue()) === 'opus' && (await field('Effort').locator('select').inputValue()) === 'high'))
  await page.getByRole('button', { name: 'Run now' }).click()
  check('an agent task starts a chat and gets its prompt', await until(() =>
    sessions().some((s) => s.title === 'Chat check' && s.chatOnly === true) &&
    existsSync(chatPrompt) && readFileSync(chatPrompt, 'utf8').includes('Check the summary')))
  check('and is started with that model and effort', await until(() => {
    const args = existsSync(chatArgs) ? JSON.parse(readFileSync(chatArgs, 'utf8')) : []
    return args[args.indexOf('--model') + 1] === 'opus' && args.includes('high')
  }), existsSync(chatArgs) ? readFileSync(chatArgs, 'utf8') : 'no start')

  // The choice of a new worktree for each run is offered in a git folder only.
  await page.locator('.scheduled-item', { hasText: 'Git check' }).click()
  check('in a git folder, each run can be in a new worktree', await until(async () => (await page.locator('.scheduled-edit .check', { hasText: 'new worktree' }).count()) === 1))
  await page.getByRole('checkbox', { name: 'Each run in a new worktree' }).check()
  await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption({ label: 'task-checkout' })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const gitTask = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).tasks.find((task) => task.id === 'sched-git')
  check('choosing an existing worktree saves that folder and clears new worktree per run', await until(() =>
    gitTask()?.cwd === existingTree && gitTask()?.worktree === undefined))
  await page.getByRole('button', { name: 'Run now' }).click()
  check('Run now works in that existing checkout without creating another', await until(() => existsSync(join(existingTree, 'ran.txt'))) &&
    git('worktree', 'list', '--porcelain').split(/\r?\n/).filter((line) => line.startsWith('worktree ')).length === 2)
  // A task set to use worktrees in a folder that is not in a repository: saving drops the setting.
  await page.locator('.scheduled-item', { hasText: 'Tree check' }).click()
  await until(async () => (await page.locator('.scheduled-edit input').first().inputValue()) === 'Tree check')
  await page.locator('.scheduled-actions button', { hasText: 'Save' }).click()
  check('saved outside git, the worktree setting is dropped', await until(() => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).tasks.find((x) => x.id === 'sched-wt')?.worktree === undefined), '')
  await page.locator('.scheduled-item', { hasText: 'Hourly check' }).click()
  check('in a folder that is not, it is not offered', await until(async () => (await page.locator('.scheduled-edit input').first().inputValue()) === 'Hourly check' && (await page.locator('.scheduled-edit .check', { hasText: 'new worktree' }).count()) === 0))

  // A new task can be made paused from the start: it is never on, even for a moment.
  await page.locator('.scheduled-list button', { hasText: 'New task' }).click()
  await page.locator('.scheduled-edit input').first().fill('Paused note')
  await page.locator('.scheduled-edit textarea').fill('echo paused')
  await page.locator('.scheduled-edit .check', { hasText: 'Create it paused' }).locator('input').check()
  await page.locator('.scheduled-actions button', { hasText: 'Save' }).click()
  const pausedNote = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).tasks.find((x) => x.name === 'Paused note')
  check('a new task made paused is saved paused', await until(() => pausedNote()?.enabled === false), JSON.stringify(pausedNote()))
  page.once('dialog', (d) => void d.accept())
  await page.locator('.scheduled-actions button', { hasText: 'Remove' }).click()
  check('and removed again', await until(() => !pausedNote()))

  // A task made on the page is saved (paused, so it does not run below), then removed.
  await page.locator('.scheduled-list button', { hasText: 'New task' }).click()
  await page.locator('.scheduled-edit input').first().fill('Daily note')
  await page.locator('.scheduled-edit textarea').fill('echo hi')
  await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption(work)
  await field('Model').locator('input').fill('sonnet')
  await page.locator('.scheduled-edit select[aria-label="How often"]').selectOption('daily')
  await page.locator('.scheduled-edit input[type="time"]').fill('08:15')
  await page.locator('.scheduled-catch-up summary').click()
  await page.getByRole('spinbutton', { name: 'Catch up within (minutes)' }).fill('30')
  await page.locator('.scheduled-actions button', { hasText: 'Save' }).click()
  const tasks = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).tasks
  const made = () => tasks().find((x) => x.name === 'Daily note')
  check('a task made on the page is saved, on', await until(() => made()?.prompt === 'echo hi' && made()?.cwd === work && made()?.enabled === true && JSON.stringify(made()?.schedule) === JSON.stringify({ kind: 'daily', hour: 8, minute: 15 })), JSON.stringify(made()))
  check('with the model typed, and nothing else chosen', JSON.stringify(made()?.launch) === JSON.stringify({ model: 'sonnet' }), JSON.stringify(made()?.launch))
  check('the chosen catch-up window is saved, with no new field on older tasks', made()?.catchUpMinutes === 30 &&
    tasks().find((task) => task.id === 'sched-1')?.catchUpMinutes === undefined)
  // Paused at once, with nothing to save; the rest of the form is not saved by it. Typed once
  // the page shows the saved task (it offers Pause): typed into the new one, it would be replaced.
  await page.locator('.scheduled-actions button', { hasText: /^Pause task$/ }).waitFor()
  await page.locator('.scheduled-edit textarea').fill('echo unsaved')
  await page.locator('.scheduled-actions button', { hasText: /^Pause task$/ }).click()
  check('Pause pauses the saved task at once', await until(() => made()?.enabled === false && made()?.prompt === 'echo hi'), JSON.stringify(made()))
  check('and it is listed, paused', await until(async () => (await page.locator('.scheduled-item.paused', { hasText: 'Daily note' }).count()) === 1))
  check('the form keeps what was typed, and offers Resume', (await page.locator('.scheduled-edit textarea').inputValue()) === 'echo unsaved' && (await page.locator('.scheduled-actions button', { hasText: /^Resume task$/ }).count()) === 1)
  await page.locator('.scheduled-actions button', { hasText: 'Save' }).click()
  check('saving the form leaves it paused', await until(() => made()?.prompt === 'echo unsaved' && made()?.enabled === false), JSON.stringify(made()))
  await page.locator('.scheduled-actions button', { hasText: /^Resume task$/ }).click()
  check('Resume runs it again', await until(() => made()?.enabled === true), JSON.stringify(made()))
  await page.locator('.scheduled-actions button', { hasText: /^Pause task$/ }).click()
  await until(() => made()?.enabled === false)
  // A manual task has no time: it says so, and runs when asked.
  await page.locator('.scheduled-edit select[aria-label="How often"]').selectOption('manual')
  check('a manual task shows no time', (await page.locator('.scheduled-edit input[type="time"]').count()) === 0)
  await page.locator('.scheduled-actions button', { hasText: 'Save' }).click()
  check('and is saved as manual', await until(() => JSON.stringify(made()?.schedule) === JSON.stringify({ kind: 'manual' })), JSON.stringify(made()))
  await page.locator('.scheduled-actions button', { hasText: /^Resume task$/ }).click()
  check('listed as manual, not given a next time', await until(async () => (await page.locator('.scheduled-item', { hasText: 'Daily note' }).innerText()).includes('Runs when you press Run now')), await page.locator('.scheduled-item', { hasText: 'Daily note' }).innerText())
  page.once('dialog', (d) => void d.accept())
  await page.locator('.scheduled-actions button', { hasText: 'Remove' }).click()
  check('removed, it is gone', await until(() => !made() && tasks().length === 5), JSON.stringify(tasks()))
  // The tab closes like any other.
  await page.locator('.scheduled-tab .tab-x').click()
  check('its tab closes', await until(async () => (await page.locator('.scheduled-tab').count()) === 0))

  // Back three hours later: the latest time runs, the two before are recorded as missed.
  await lookAt(tomorrowAt(13, 5))
  await until(() => runs().length === 4)
  check('after hours away, the times missed are recorded and only the latest runs', JSON.stringify(runs().slice(1).map((r) => r.status)) === JSON.stringify(['skipped-missed', 'skipped-missed', 'started']), JSON.stringify(runs().map((r) => r.status)))
  check('and it is given its prompt once', await until(() => ran() === 2), String(ran()))
  // Two of the same name: each row says when it ran, by the clock of this computer. Both ran today, so the time.
  const days = () => page.locator('.sidebar .session', { hasText: 'Hourly check' }).locator('.s-day').allInnerTexts()
  const times = () => sessions().filter((s) => s.title === 'Hourly check').map((s) => new Date(s.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })).sort().join()
  check('the rows of two runs of one day say the time each ran', await until(async () => (await days()).length === 2 && (await days()).sort().join() === times()), `${await days()}, kept ${times()}`)
  await shot('scheduled-run-days.png')

  // A shell task kept in the background starts no session: its history says how it ended, with its last line.
  const backgroundRuns = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs['sched-bg'] ?? []
  const sessionsBefore = sessions().length
  await page.evaluate((task) => window.oyakata.saveScheduledTask(task), { id: 'sched-bg', name: 'Background check', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'shell', cwd: work, prompt: `node -e "console.log('one');console.log('all done')"`, background: true, createdAt: Date.now() })
  await lookAt(tomorrowAt(13, 10))
  check('a background run is recorded as completed, with the last line it wrote', await until(() => backgroundRuns().at(-1)?.status === 'completed' && backgroundRuns().at(-1)?.detail === 'all done', 20_000), JSON.stringify(backgroundRuns()))
  check('and starts no session', sessions().length === sessionsBefore && !backgroundRuns().at(-1)?.sessionId)

  // A task that goes on in its previous run's session starts one the first time and sends the next prompt there.
  const reuseRuns = () => JSON.parse(readFileSync(join(userData, 'scheduled-tasks.json'), 'utf8')).runs['sched-reuse'] ?? []
  await page.evaluate((task) => window.oyakata.saveScheduledTask(task), { id: 'sched-reuse', name: 'Same session', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'claude', cwd: work, prompt: 'check the build', reuseSession: true, createdAt: Date.now() })
  await lookAt(tomorrowAt(13, 40))
  check('a reusing task starts a session the first time', await until(() => reuseRuns().at(-1)?.status === 'started' && !!reuseRuns().at(-1)?.sessionId, 20_000), JSON.stringify(reuseRuns()))
  const firstSession = reuseRuns().at(-1)?.sessionId
  await until(() => sessions().some((x) => x.id === firstSession), 20_000)
  const reuseSessions = sessions().length
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('sched-reuse'))
  await until(() => reuseRuns().at(-1)?.manual === true, 20_000)
  await new Promise((r) => setTimeout(r, 1500))
  check('and the next run goes on in that session, starting no other', reuseRuns().at(-1)?.sessionId === firstSession && sessions().length === reuseSessions, `${reuseSessions} ${sessions().length} ${JSON.stringify(reuseRuns().slice(-2))}`)
  await page.locator('.sidebar .side-nav', { hasText: 'Scheduled' }).click()
  await page.locator('.scheduled-item', { hasText: 'Same session' }).click()
  const states = page.locator('.scheduled-runs li .status')
  check('its history says the run is done', await until(async () => (await states.allInnerTexts()).join().includes('Done')), (await states.allInnerTexts()).join('|'))
  check('on the newest run of the session alone', (await states.count()) === 1 && (await page.locator('.scheduled-runs li').first().locator('.status').count()) === 1, String(await states.count()))
  // A prompt that waits for its session (something typed there, in a terminal): what the session shows
  // is of the run before. The list of those waiting is answered here as the app would.
  const waits = (list) => app.evaluate(({ ipcMain, BrowserWindow }, list) => {
    ipcMain.removeHandler('scheduled:waiting')
    ipcMain.handle('scheduled:waiting', () => list)
    BrowserWindow.getAllWindows()[0].webContents.send('scheduled:waiting-changed')
  }, list)
  await waits([{ sessionId: firstSession, taskId: 'sched-reuse', name: 'Same session', draft: true }])
  check('a run still to be sent says nothing of its session', await until(async () => (await states.count()) === 0), String(await states.count()))
  await waits([])
  check('and once sent, says it again', await until(async () => (await states.count()) === 1), String(await states.count()))

  // Two whose time passed too long ago: one notification for both, once, which opens the scheduled tasks.
  const missedNotes = () => app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).filter((n) => n.sessionId === 'scheduled:missed').map((n) => n.title))
  check('times caught up with are not told of', (await missedNotes()).length === 0, JSON.stringify(await missedNotes()))
  await page.evaluate(async (cwd) => {
    for (const n of ['one', 'two']) await window.oyakata.saveScheduledTask({ id: `sched-late-${n}`, name: `Late ${n}`, enabled: true, schedule: { kind: 'daily', hour: 13, minute: 30 }, vendor: 'claude', cwd, prompt: 'test', catchUpMinutes: 5, createdAt: Date.now() })
  }, work)
  await lookAt(tomorrowAt(13, 41))
  await lookAt(tomorrowAt(13, 42))
  check('tasks too late to run are told of once, together', JSON.stringify(await missedNotes()) === JSON.stringify(['2 scheduled tasks did not run']), JSON.stringify(await missedNotes()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('notify:clicked', 'scheduled:missed'))
  check('clicked, it opens the scheduled tasks', await until(async () => (await page.locator('.scheduled-tab').count()) === 1 && (await page.locator('.scheduled-item', { hasText: 'Late one' }).isVisible())))
  await page.evaluate(async () => {
    for (const id of ['sched-late-one', 'sched-late-two']) await window.oyakata.removeScheduledTask(id)
  })

  const refused = await page.evaluate(async (cwd) => {
    await window.oyakata.saveScheduledTask({ id: 'sched-missing', name: 'Missing', enabled: false, schedule: { kind: 'manual' }, vendor: 'codex', cwd, prompt: 'test', createdAt: Date.now() })
    return window.oyakata.runScheduledTaskNow('sched-missing')
  }, work)
  check('an unavailable CLI fails the run before a session is made', refused?.status === 'failed'
    && refused.detail === 'Codex is not installed here.' && sessions().length === reuseSessions)

  // Closed to its icon, and its page folded: it still runs, from a page made again unseen. (On
  // Linux closing the window quits the app.)
  if (process.platform !== 'linux') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    check('the window closed, its page is folded', await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0)))
    // The two started just before count as at work for 10 seconds, and no third starts meanwhile. The
    // app looks at what waits again by itself, every second here (WAITING_LOOK_MS).
    await lookAt(tomorrowAt(14, 0, 10))
    const waited = runs().length === 4
    check('folded, it still starts a session', await until(() => runs().at(-1)?.status === 'started' && runs().length === 5, 40_000), `${waited ? 'waited for room' : 'had room at once'} ${JSON.stringify(runs().at(-1))}`)
    check('which is given its prompt', await until(() => ran() === 3, 40_000), String(ran()))
    // (Made unseen; a test run's windows are all shown off screen, so that is not looked at here.)
  }
} finally {
  await app.close().catch(() => {})
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
