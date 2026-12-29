// End-to-end check of moving a Claude Code chat between the repository's own folder and a worktree:
// the same conversation goes on there, and nothing is moved while there is a change to lose. And to
// another project and back, once its folder is trusted. And to a new worktree, with the changes not
// committed or without them, where it waits for the project's setup command. Hidden
// like layout.e2e.mjs. The same move of a Codex chat is checked in codex-chat-only.e2e.mjs.
//
// No real agent is started: the stand-in below speaks stream-json, keeps its conversation file as
// Claude Code does, and writes down the folder and options of each start.
//
//   pnpm build && node e2e/claude-work-location.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const claudeConfig = join(userData, 'claude-config')
const startsLog = join(userData, 'starts.log')
const messagesLog = join(userData, 'messages.log')
const finishSlow = join(userData, 'finish-slow')
const beginKept = join(userData, 'begin-kept')
const beginLate = join(userData, 'begin-late')
const stateFile = join(userData, 'state.json')
// A setup command that says where it ran, and ends once it may.
const setupScript = join(userData, 'setup.mjs')
const setupRan = join(userData, 'setup-ran')
const setupGo = join(userData, 'setup-go')
writeFileSync(setupScript, `import { existsSync, writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(setupRan)}, process.cwd())
while (!existsSync(${JSON.stringify(setupGo)})) await new Promise((r) => setTimeout(r, 50))
`)

// The chat works in a folder inside its repository: it goes on in the same folder of the worktree.
const local = join(userData, 'local')
const worktree = join(userData, 'worktree')
const work = join(local, 'project')
const destination = join(worktree, 'project')
mkdirSync(work, { recursive: true })
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim()
writeFileSync(join(work, 'tracked.txt'), 'example\n')
git(local, 'init', '-b', 'main')
git(local, 'add', 'project/tracked.txt')
git(local, 'commit', '-m', 'Fixture')
git(local, 'worktree', 'add', '-b', 'feature', worktree)

// Another project, with a file of its own and no repository; one of the sessions below is in it.
const elsewhere = join(userData, 'elsewhere')
mkdirSync(elsewhere)
writeFileSync(join(elsewhere, 'only-here.txt'), 'example\n')

writeFileSync(
  join(userData, 'fake-claude.mjs'),
  `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
if (args.includes('--rewind-files')) {
  // What Claude Code says of files from before the move: it leaves them, and ends well.
  console.log('Files rewound to state at message ' + value('--rewind-files') + '\\nWarning: 1 tracked path was skipped: its directory changed since the checkpoint')
  process.exit(0)
}
const id = value('--session-id') ?? value('--resume')
// Where the app had saved its chat to be, as this run begins.
const saved = (() => {
  try {
    return JSON.parse(readFileSync(${JSON.stringify(stateFile)}, 'utf8')).sessions.find((s) => s.id === 's_chat').cwd
  } catch {
    return null
  }
})()
appendFileSync(${JSON.stringify(startsLog)}, JSON.stringify({ cwd: process.cwd(), id, resumed: args.includes('--resume'), saved }) + '\\n')
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
let last = null
const record = (o) => {
  const uuid = randomUUID()
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
// The hooks the app passed, as Claude Code calls them: they say when a turn begins and ends.
const hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks
const hook = (name) => fetch(hooks[name][0].hooks[0].url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id }) }).catch(() => {})
const appears = async (file) => {
  while (!existsSync(file)) await new Promise((r) => setTimeout(r, 50))
}
let waiting = 0
const turn = async (m, text) => {
  waiting--
  // Taken, and its turn not begun for a while.
  if (text === 'kept for later') await appears(${JSON.stringify(beginKept)})
  if (text === 'late') await appears(${JSON.stringify(beginLate)})
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  record({ type: 'user', message: { role: 'user', content: m.message.content } })
  await hook('UserPromptSubmit')
  if (text === 'slow') await appears(${JSON.stringify(finishSlow)})
  if (text === 'write a note') {
    record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_note', name: 'Write', input: { file_path: join(process.cwd(), 'note.txt'), content: 'hi' } }] } })
    record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_note', content: 'File created successfully' }] } })
  }
  const said = [{ type: 'text', text: 'Got it: ' + text }]
  record({ type: 'assistant', message: { id: 'msg_' + randomUUID(), role: 'assistant', content: said } })
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: said } })
  const result = { type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' }
  if (text !== 'slow') {
    out(result)
    return hook('Stop')
  }
  // The hook first, and the result only once the next message has come in: the app gives one it kept
  // as the hook says that the turn is over.
  await hook('Stop')
  while (!waiting) await new Promise((r) => setTimeout(r, 20))
  out(result)
}
let rest = '', turns = Promise.resolve()
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    } else if (m.type === 'user') {
      const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      appendFileSync(${JSON.stringify(messagesLog)}, JSON.stringify({ id, text }) + '\\n')
      waiting++
      turns = turns.then(() => turn(m, text))
    }
  }
}).on('end', () => process.exit(0))
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${join(userData, 'fake-claude.mjs')}' "$@"\n`,
  { mode: 0o755 },
)
writeFileSync(
  stateFile,
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Claude chat', createdAt: 1, view: 'chat', chatOnly: true },
      { id: 's_other', vendor: 'claude', cwd: work, title: 'Other chat', createdAt: 2, view: 'chat', chatOnly: true },
      { id: 's_elsewhere', vendor: 'shell', cwd: elsewhere, title: 'Elsewhere', createdAt: 3 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat', tabs: ['s_chat', 's_other'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: 'claude' } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}
const logged = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
/** The moved chat's conversation, as its first start named it. */
let conversation
const starts = () => logged(startsLog).filter((s) => !conversation || s.id === conversation)
const given = (text) => logged(messagesLog).filter((m) => m.id === conversation && m.text === text).length
const real = (path) => realpathSync.native(path)
const current = () => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.find((s) => s.id === 's_chat')

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const launch = (more = {}) => electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: {
    ...process.env,
    [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''),
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_KEEP_SESSIONS: '0',
    CLAUDE_CONFIG_DIR: claudeConfig,
    ...more,
  },
})
/** The chat, in the worktree by now, goes to another project and back. */
async function toAnotherProject(page) {
  page.setDefaultTimeout(20000)
  await page.waitForSelector('.chat', { timeout: 40000 })
  const list = page.locator('.chat-list')
  const box = page.locator('.composer textarea')
  const say = async (text) => {
    await box.fill(text)
    await box.press('Enter')
    return until(async () => (await list.innerText()).includes('Got it: ' + text) && (await page.locator('.composer .stop').count()) === 0)
  }
  await until(async () => (await list.innerText()).includes('Got it: back again'))
  check('the chat answers in the trusted worktree', await say('before leaving'), await page.locator('.pane').innerText())
  const dialog = page.getByRole('dialog', { name: 'Change working location' })
  const move = dialog.getByRole('button', { name: 'Move conversation' })
  const open = async (folder) => {
    await page.locator('.pane .tab', { hasText: 'Claude chat' }).click({ button: 'right' })
    await page.locator('.tab-menu').getByText('Change working location…').click()
    if (folder) await dialog.locator('select').selectOption(folder)
  }
  const unsaved = join(destination, 'unsaved.txt')
  writeFileSync(unsaved, 'not committed\n')
  let before = starts().length

  await open(elsewhere)
  check('a change not committed does not keep it from another project, and is said to stay', await until(() => move.isEnabled()) &&
    await dialog.getByText('feature · Has uncommitted changes').isVisible() && await dialog.getByText('Files stay where they are').isVisible(), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'claude-move-to-project.png'))
  await move.click()
  const question = dialog.getByRole('alertdialog', { name: 'Trust this folder?' })
  await question.waitFor()
  check('the folder is asked about before anything moves', (await question.innerText()).includes(elsewhere) && starts().length === before && current().cwd === destination, await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'claude-move-to-project-trust.png'))
  const refusedInMain = await page.evaluate(async (target) => {
    const plan = await window.oyakata.workLocationPlan('s_chat', target)
    return { plan, result: await window.oyakata.changeWorkLocation('s_chat', target, plan.revision) }
  }, elsewhere)
  check('and a move asked for without that answer is refused', refusedInMain.plan.trust === elsewhere && refusedInMain.result.ok === false && starts().length === before && current().cwd === destination, JSON.stringify(refusedInMain))
  await question.getByRole('button', { name: 'Cancel' }).click()
  check('told no, the chat stays', await until(() => move.isVisible()) && starts().length === before && current().cwd === destination)
  await move.click()
  await question.getByRole('button', { name: 'Trust and move' }).click()
  await dialog.waitFor({ state: 'hidden' })
  check('trusted, the same conversation goes on in the other project', await until(() => starts().length === before + 1) && starts().at(-1).cwd === real(elsewhere) && starts().at(-1).resumed &&
    starts().at(-1).id === conversation && starts().at(-1).saved === elsewhere, JSON.stringify(starts()))
  check('kept as in no worktree, with the folder trusted', await until(() => current().cwd === elsewhere && !current().existingWorktree && !current().worktree &&
    JSON.parse(readFileSync(stateFile, 'utf8')).settings.trustedFolders.includes(elsewhere)), JSON.stringify(current()))
  check('it answers there', await say('in the other project'), await page.locator('.pane').innerText())
  check('the files stayed', existsSync(unsaved) && readdirSync(elsewhere).join() === 'only-here.txt', readdirSync(elsewhere).join())
  const group = page.locator('.sidebar .project', { hasText: 'elsewhere' })
  check('the sidebar lists it in that project', await until(async () => (await group.innerText()).includes('Claude chat')), await page.locator('.sidebar').innerText())
  const side = page.locator('.right-side')
  if (!(await side.isVisible())) await page.locator('.topbar .side-toggle').click()
  await side.getByRole('tab', { name: 'Files' }).click()
  const files = side.locator('.file-tree')
  check('the Files panel shows that folder', await until(async () => (await files.innerText()).includes('only-here.txt')), await side.innerText())

  // Back to where it was: a folder not in the list is picked.
  before = starts().length
  await app.evaluate(({ dialog: picker }, folder) => {
    picker.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, destination)
  await open('?')
  await until(() => move.isEnabled())
  await dialog.locator('select').selectOption('?')
  await page.waitForTimeout(500)
  check('the folder chosen already, picked again, can still be moved to', await until(() => move.isEnabled()) && await dialog.locator('select').inputValue() === destination, await dialog.innerText())
  await move.click()
  await dialog.waitFor({ state: 'hidden' })
  check('moved again, it is back in its worktree, without a question', await until(() => starts().length === before + 1) && starts().at(-1).cwd === real(destination) && starts().at(-1).id === conversation &&
    current().cwd === destination && current().existingWorktree?.path === worktree && current().existingWorktree?.root === local, JSON.stringify([current(), starts().at(-1)]))
  check('with the panel on its files again', await until(async () => (await files.innerText()).includes('tracked.txt') && !(await files.innerText()).includes('only-here.txt')), await side.innerText())
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('and on its changes', await until(async () => (await side.innerText()).includes('unsaved.txt')), await side.innerText())
  check('and answers there again', await say('home again'), await page.locator('.pane').innerText())
}

/** The chat, in a worktree with changes not committed, goes on to new worktrees. */
async function toNewWorktree(page) {
  page.setDefaultTimeout(20000)
  await page.waitForSelector('.chat', { timeout: 40000 })
  const list = page.locator('.chat-list')
  const box = page.locator('.composer textarea')
  const say = async (text) => {
    await box.fill(text)
    await box.press('Enter')
    return until(async () => (await list.innerText()).includes('Got it: ' + text) && (await page.locator('.composer .stop').count()) === 0)
  }
  check('the chat answers before it leaves', await say('ready to leave'), await page.locator('.pane').innerText())
  const dialog = page.locator('.work-location')
  const move = dialog.getByRole('button', { name: 'Move conversation' })
  const open = async () => {
    await page.locator('.pane .tab', { hasText: 'Claude chat' }).click({ button: 'right' })
    await page.locator('.tab-menu').getByText('Change working location…').click()
    await dialog.locator('select').selectOption({ label: 'New worktree' })
  }
  const worktrees = () => git(local, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length
  writeFileSync(join(destination, 'staged.txt'), 'staged\n')
  git(worktree, 'add', 'project/staged.txt')
  const status = (at) => git(at, 'status', '--porcelain', '-uall')
  const changes = status(worktree)
  const count = worktrees()
  const before = starts().length

  await open()
  check('a new worktree is offered, the changes to be copied', await until(() => move.isEnabled()) && await dialog.getByRole('radio', { name: 'Copy them to the new worktree' }).isChecked() &&
    await dialog.getByText('Files with uncommitted changes: 2').isVisible(), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'claude-new-worktree.png'))
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // Hundreds of files, both lists opened, in the smallest window.
  const many = join(destination, 'many')
  mkdirSync(many)
  for (let i = 0; i < 300; i++) {
    writeFileSync(join(many, `changed ${i}.txt`), 'x\n')
    writeFileSync(join(many, `ignored ${i}.skip`), 'x\n')
  }
  appendFileSync(join(local, '.git', 'info', 'exclude'), '\n*.skip\n')
  const size = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    const before = window.getSize()
    window.setSize(...window.getMinimumSize())
    return before
  })
  await open()
  await until(() => move.isEnabled())
  const lists = dialog.locator('.move-sends details')
  check('long lists are closed at first', await lists.count() === 2 && !(await lists.evaluateAll((all) => all.some((one) => one.open))), await dialog.innerText())
  await lists.evaluateAll((all) => all.forEach((one) => { one.open = true }))
  const inView = () => move.evaluate((button) => {
    const [at, box] = [button.getBoundingClientRect(), button.closest('dialog').getBoundingClientRect()]
    const seen = button.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2))
    const foot = button.closest('footer').getBoundingClientRect()
    return { ok: seen && Math.abs(box.bottom - foot.bottom) <= 2 && at.bottom <= innerHeight && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth, at, box, innerHeight, innerWidth }
  })
  const top = await inView()
  await captureWindow(app, join(shotsDir, 'claude-new-worktree-many.png'))
  await dialog.evaluate((box) => { box.scrollTop = box.scrollHeight })
  const end = await inView()
  const last = await dialog.evaluate((box) => box.querySelector('footer').getBoundingClientRect().top - box.querySelector('footer').previousElementSibling.getBoundingClientRect().bottom)
  check('with hundreds of files the dialog stays in the window, its button always in view', top.ok && end.ok, JSON.stringify([top, end]))
  check('and nothing is hidden behind the buttons at the end', last >= 0, String(last))
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
  rmSync(many, { recursive: true })

  await open()
  await until(() => move.isEnabled())
  writeFileSync(join(destination, 'late.txt'), 'saved after the look\n')
  await move.click()
  check('a change made after that look stops the move', await until(async () => (await dialog.getByRole('alert').innerText()) === 'The worktrees changed. Review them again before moving.') &&
    worktrees() === count && starts().length === before && current().cwd === destination, await dialog.innerText())
  rmSync(join(destination, 'late.txt'))
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // The app's state cannot be written: what was made for the chat goes again.
  const kept = stateFile + '.kept'
  await open()
  await until(() => move.isEnabled())
  renameSync(stateFile, kept)
  mkdirSync(join(stateFile, 'in-the-way'), { recursive: true })
  await move.click()
  const why = await dialog.getByRole('alert').innerText()
  rmSync(stateFile, { recursive: true })
  renameSync(kept, stateFile)
  check('a move that cannot be saved leaves no worktree behind', why === 'The new location could not be saved, so the conversation stays where it was.' && worktrees() === count && status(worktree) === changes, why)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  check('and Claude goes on where it was', await until(() => starts().length === before + 1) && starts().at(-1).cwd === real(destination) && await say('stayed'), JSON.stringify(starts()))

  await open()
  await until(() => move.isEnabled())
  await move.click()
  const after = page.getByRole('dialog', { name: 'The chat is in a new worktree' })
  await after.waitFor()
  check('it is said where the changes still are', (await after.innerText()).includes(destination), await after.innerText())
  await captureWindow(app, join(shotsDir, 'claude-new-worktree-done.png'))
  await after.getByRole('button', { name: 'Close' }).click()
  const made = current().worktree
  check('the chat is kept as in a worktree made for it', !!made && !current().existingWorktree && current().cwd === join(made.path, 'project') && worktrees() === count + 1, JSON.stringify(current()))
  check('the changes are there, staged as they were, and still in the folder it left', status(made.path) === changes && status(worktree) === changes, status(made.path))
  check('the setup command runs there', await until(() => existsSync(setupRan) && real(readFileSync(setupRan, 'utf8')) === real(current().cwd)), existsSync(setupRan) ? readFileSync(setupRan, 'utf8') : 'not run')
  await page.waitForTimeout(1500)
  check('and Claude waits for it', starts().length === before + 1, JSON.stringify(starts()))
  writeFileSync(setupGo, '')
  check('then starts there once, going on in the same conversation', await until(() => starts().length === before + 2) && starts().at(-1).cwd === real(current().cwd) && starts().at(-1).resumed && starts().at(-1).id === conversation, JSON.stringify(starts()))
  check('and answers there', await say('in the new worktree') && starts().length === before + 2, await page.locator('.pane').innerText())

  const hovers = () => page.locator('.sidebar .session', { hasText: 'Claude chat' }).evaluateAll((rows) => rows.map((row) => row.getAttribute('title')))
  await page.getByRole('button', { name: 'Show its sessions' }).first().click()
  check('the hover of its rows, under the project and the workbench, names the worktree’s branch', await until(async () => {
    const titles = await hovers()
    return titles.length === 2 && titles.every((title) => title.includes('Worktree: ' + current().worktree.branch))
  }), JSON.stringify(await hovers()))
  await captureWindow(app, join(shotsDir, 'claude-row-hover-worktree.png'))

  await open()
  await dialog.getByRole('radio', { name: 'Move only the conversation' }).click()
  await until(() => move.isEnabled())
  await move.click()
  await after.waitFor()
  await after.getByRole('button', { name: 'Close' }).click()
  const second = current().worktree
  check('without the changes, the new worktree is clean and they stay', second.path !== made.path && status(second.path) === '' && status(made.path) === changes, status(second.path))
  check('and it answers there too', await until(() => starts().length === before + 3) && await say('without the changes') && starts().at(-1).cwd === real(current().cwd), JSON.stringify(starts()))

  await page.locator('.sidebar .session', { hasText: 'Claude chat' }).first().click({ button: 'right' })
  const menu = page.locator('.session-menu')
  await menu.waitFor()
  check('removing is said to delete the worktree made for it', (await menu.innerText()).includes('Stops it and deletes its worktree'), await menu.innerText())
  await captureWindow(app, join(shotsDir, 'claude-row-menu-worktree.png'))
  await menu.getByText('Change working location…').click()
  check('its row in the sidebar offers to move it too', await until(() => dialog.isVisible()), await page.locator('.sidebar').innerText())
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await dialog.waitFor({ state: 'hidden' })
}

let app = await launch()
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForSelector('.chat', { timeout: 40000 })
  const list = page.locator('.chat-list')
  const box = page.locator('.composer textarea')
  const say = async (text) => {
    await box.fill(text)
    await box.press('Enter')
    return until(async () => (await list.innerText()).includes('Got it: ' + text) && (await page.locator('.composer .stop').count()) === 0)
  }
  check('the chat answers in the repository’s own folder', await say('write a note'), await page.locator('.pane').innerText())
  conversation = starts()[0]?.id
  check('its conversation is kept', await until(() => !!conversation && current().vendorSessionId === conversation))

  const dialog = page.getByRole('dialog', { name: 'Change working location' })
  const move = dialog.getByRole('button', { name: 'Move conversation' })
  const tab = (title) => page.locator('.pane .tab', { hasText: title })
  const open = async () => {
    await tab('Claude chat').click({ button: 'right' })
    await page.locator('.tab-menu').getByText('Change working location…').click()
    await dialog.getByRole('button', { name: 'Cancel' }).waitFor()
  }
  const cancel = async () => {
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const refused = async (why) => await until(async () => (await dialog.getByRole('alert').innerText()) === why) && starts().length === before && current().cwd === work
  let before = starts().length

  // A change on either side is never left behind or run into.
  const unsaved = join(work, 'unsaved.txt')
  writeFileSync(unsaved, 'not committed\n')
  await open()
  check('a change not committed here blocks the move', await until(() => dialog.getByText('main · Has uncommitted changes').isVisible()) && await move.isDisabled())
  await cancel()
  rmSync(unsaved)
  git(worktree, 'commit', '--allow-empty', '-m', 'Different commit')
  await open()
  check('so does another commit in the worktree', await until(() => dialog.getByText('Both locations must be on the same commit.').isVisible()) && await move.isDisabled())
  await cancel()
  git(worktree, 'reset', '--hard', 'HEAD^')

  await open()
  check('with nothing to lose, the move is offered', await until(() => move.isEnabled()), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'claude-work-location.png'))
  writeFileSync(unsaved, 'changed after looking\n')
  await move.click()
  check('a change made after that look stops the move, with Claude left running', await refused('The worktrees changed. Review them again before moving.'), await dialog.innerText())
  await cancel()
  rmSync(unsaved)

  // Claude at work is not stopped for a move.
  await box.fill('slow')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  await open()
  await until(() => move.isEnabled())
  await move.click()
  check('a turn under way stops the move', await refused('Wait for Claude to finish and try again.'), await dialog.innerText())
  await cancel()

  // A message kept for the end of that turn, its chat behind another tab: refused as it is, the
  // move takes nothing from it.
  await box.fill('kept for later')
  await box.press(command('Control+Enter'))
  await page.locator('.chat-sent-card', { hasText: 'kept for later' }).waitFor()
  await tab('Other chat').click()
  await page.locator('.chat[data-session-id="s_other"]').waitFor()
  await open()
  await until(() => move.isEnabled())
  await move.click()
  writeFileSync(finishSlow, '')
  check('from another tab too', await refused('Wait for Claude to finish and try again.'), await dialog.innerText())
  await cancel()
  check('the kept message is given once the turn ends', await until(() => given('kept for later') === 1), JSON.stringify(logged(messagesLog)))
  // Its turn takes long to begin. The result of the turn before it, come after it, does not count for it.
  await page.waitForTimeout(6000)
  await open()
  await until(() => move.isEnabled())
  await move.click()
  check('it stops the move too, until its own turn has been', await refused('Wait for Claude to finish and try again.'), await dialog.innerText())
  await cancel()
  writeFileSync(beginKept, '')
  await tab('Claude chat').click()
  check('and answered, once', await until(async () => (await list.innerText()).includes('Got it: kept for later')) && given('kept for later') === 1, await page.locator('.pane').innerText())
  await until(async () => (await page.locator('.composer .stop').count()) === 0)

  // Given to Claude, and its turn not begun yet: nothing on the page says that it works.
  await box.fill('late')
  await box.press('Enter')
  await until(() => given('late') === 1)
  await open()
  await until(() => move.isEnabled())
  await move.click()
  check('a message Claude has taken stops the move before its turn begins', await refused('Wait for Claude to finish and try again.') && (await page.locator('.composer .stop').count()) === 0, await dialog.innerText())
  writeFileSync(beginLate, '')
  await cancel()
  check('and is answered where it was sent', await until(async () => (await list.innerText()).includes('Got it: late')) && given('late') === 1 && starts().length === before, await page.locator('.pane').innerText())
  await until(async () => (await page.locator('.composer .stop').count()) === 0)

  // In a worktree it entered by itself, Claude Code would go back there wherever it is started.
  const projects = join(claudeConfig, 'projects')
  const transcript = join(projects, readdirSync(projects)[0], conversation + '.jsonl')
  const entered = (worktreeSession) => appendFileSync(transcript, JSON.stringify({ type: 'worktree-state', sessionId: conversation, worktreeSession }) + '\n')
  entered({ originalCwd: work, worktreePath: worktree })
  await open()
  await until(() => move.isEnabled())
  await move.click()
  check('Claude in a worktree of its own choice is not moved', await refused('Claude is in a worktree it entered by itself. Ask it to leave that worktree, then try again.'), await dialog.innerText())
  await cancel()
  entered(null)

  // The app's state cannot be written (a folder stands where its file goes).
  const cannotSave = async (words) => {
    const kept = stateFile + '.kept'
    renameSync(stateFile, kept)
    mkdirSync(join(stateFile, 'in-the-way'), { recursive: true })
    await open()
    await until(() => move.isEnabled())
    const running = starts().length
    const refusal = dialog.getByRole('alert')
    await move.click()
    await refusal.waitFor()
    const why = await refusal.innerText()
    rmSync(stateFile, { recursive: true })
    renameSync(kept, stateFile)
    check('a move that cannot be saved is said not to have been made', why === 'The new location could not be saved, so the conversation stays where it was.', why)
    await cancel()
    check('and Claude is started again once', await say(words) && starts().length === running + 1, JSON.stringify(starts()))
  }
  await cannotSave('still here')
  check('in the folder it was in', starts().at(-1).cwd === real(work) && current().cwd === work && !current().existingWorktree, JSON.stringify([current(), starts()]))
  before = starts().length

  await open()
  await until(() => move.isEnabled())
  await move.click()
  await dialog.waitFor({ state: 'hidden' })
  check('the chat moves into the same folder of the worktree', await until(() => current().cwd === destination && current().existingWorktree?.path === worktree), JSON.stringify(current()))
  check('Claude is started there once, going on in the same conversation', await until(() => starts().length === before + 1) &&
    starts().at(-1).cwd === real(destination) && starts().at(-1).resumed && starts().at(-1).id === conversation, JSON.stringify(starts()))
  check('the new location was saved before that', starts().at(-1).saved === destination, JSON.stringify(starts().at(-1)))
  check('what was said before is still shown', (await list.innerText()).includes('Got it: write a note'))
  check('and the next message is answered there', await say('after the move') && starts().length === before + 1 && current().vendorSessionId === conversation, await page.locator('.pane').innerText())

  // Claude Code leaves the files of the folder the chat was in before: that is said.
  // Only the rows near the view are drawn: on a low screen the first message is not, until it is scrolled to.
  await list.hover()
  await page.mouse.wheel(0, -5000)
  const typed = page.locator('.chat-user', { hasText: 'write a note' }).first()
  await typed.hover()
  await typed.getByRole('button', { name: 'Rewind to here' }).click()
  const rewindMenu = page.locator('.chat-rewind-menu')
  await rewindMenu.getByRole('menuitem', { name: 'Restore code and conversation' }).click()
  check('files left as they are by a rewind are told of', await until(async () => (await rewindMenu.innerText()).includes('Claude Code left some files as they are')), await page.locator('.pane').innerText())
  check('and the conversation goes on from where it was', await until(() => starts().length === before + 2) && starts().at(-1).id === conversation && current().vendorSessionId === conversation, JSON.stringify(starts()))
  await page.keyboard.press('Escape')

  await cannotSave('still there')
  check('in the worktree it was in', starts().at(-1).cwd === real(destination) && current().cwd === destination && current().existingWorktree?.path === worktree && !current().worktree, JSON.stringify([current(), starts()]))

  before = starts().length
  await open()
  await until(() => move.isEnabled())
  await move.click()
  await dialog.waitFor({ state: 'hidden' })
  check('it moves back to the repository’s own folder the same way', await until(() => current().cwd === work && !current().existingWorktree && starts().length === before + 1) &&
    starts().at(-1).cwd === real(work) && starts().at(-1).id === conversation, JSON.stringify([current(), starts()]))
  check('and answers there', await say('back again'), await page.locator('.pane').innerText())

  // Opened again, the app goes on with the same conversation in the folder it was moved to last.
  await open()
  await until(() => move.isEnabled())
  await move.click()
  await dialog.waitFor({ state: 'hidden' })
  await until(() => starts().length === before + 2)
  await closeApp(app)
  check('the closed app has the conversation and its new folder saved', current().vendorSessionId === conversation && current().cwd === destination && current().existingWorktree?.path === worktree, JSON.stringify(current()))
  app = await launch()
  const again = await app.firstWindow()
  await again.waitForSelector('.chat', { timeout: 40000 })
  check('opened again, Claude goes on with it there', await until(() => starts().length === before + 3, 30000) && starts().at(-1).cwd === real(destination) && starts().at(-1).resumed, JSON.stringify(starts()))
  check('and the conversation is shown', await until(async () => (await again.locator('.chat-list').innerText()).includes('Got it: back again')), await again.locator('.pane').innerText())
  await closeApp(app)

  // To another project, whose folder nobody trusted yet (the repository of the chat is).
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  saved.settings = { ...saved.settings, trustedFolders: [local, worktree] }
  writeFileSync(stateFile, JSON.stringify(saved))
  app = await launch({ OYAKATA_TRUST_ALL_FOLDERS: '' })
  await toAnotherProject(await app.firstWindow())
  await closeApp(app)

  const withSetup = JSON.parse(readFileSync(stateFile, 'utf8'))
  withSetup.settings = { ...withSetup.settings, worktreeSetups: { any: { folder: local, command: `node ${setupScript.replaceAll('\\', '/')}`, wait: true } } }
  writeFileSync(stateFile, JSON.stringify(withSetup))
  app = await launch()
  await toNewWorktree(await app.firstWindow())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
