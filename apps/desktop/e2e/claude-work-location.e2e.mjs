// End-to-end check of moving a Claude Code chat between the repository's own folder and a worktree:
// the same conversation goes on there, and nothing is moved while there is a change to lose. Hidden
// like layout.e2e.mjs. The same move of a Codex chat is checked in codex-chat-only.e2e.mjs.
//
// No real agent is started: the stand-in below speaks stream-json, keeps its conversation file as
// Claude Code does, and writes down the folder and options of each start.
//
//   pnpm build && node e2e/claude-work-location.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const claudeConfig = join(userData, 'claude-config')
const startsLog = join(userData, 'starts.log')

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

writeFileSync(
  join(userData, 'fake-claude.mjs'),
  `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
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
appendFileSync(${JSON.stringify(startsLog)}, JSON.stringify({ cwd: process.cwd(), id, resumed: args.includes('--resume') }) + '\\n')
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
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = '', held = false
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
      if (m.request.subtype === 'interrupt' && held) {
        held = false
        out({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' })
        await hook('Stop')
      }
      continue
    }
    if (m.type !== 'user') continue
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    record({ type: 'user', message: { role: 'user', content: m.message.content } })
    await hook('UserPromptSubmit')
    if (text === 'slow') {
      held = true
      continue
    }
    if (text === 'write a note') {
      record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_note', name: 'Write', input: { file_path: join(process.cwd(), 'note.txt'), content: 'hi' } }] } })
      record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_note', content: 'File created successfully' }] } })
    }
    const said = [{ type: 'text', text: 'Got it: ' + text }]
    record({ type: 'assistant', message: { id: 'msg_' + randomUUID(), role: 'assistant', content: said } })
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: said } })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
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
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Claude chat', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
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
const starts = () => (existsSync(startsLog) ? readFileSync(startsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const real = (path) => realpathSync.native(path)
const current = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const app = await electron.launch({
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
  },
})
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
  const conversation = starts()[0]?.id
  check('its conversation is kept', await until(() => !!conversation && current().vendorSessionId === conversation))

  const dialog = page.getByRole('dialog', { name: 'Change working location' })
  const move = dialog.getByRole('button', { name: 'Move conversation' })
  const open = async () => {
    await page.locator('.pane .tab.on, .pane .pane-title').first().click({ button: 'right' })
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
  await page.locator('.composer .stop').click()
  check('the turn can still be stopped as usual', await until(async () => (await page.locator('.composer .stop').count()) === 0))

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

  await open()
  await until(() => move.isEnabled())
  await move.click()
  await dialog.waitFor({ state: 'hidden' })
  check('the chat moves into the same folder of the worktree', await until(() => current().cwd === destination && current().existingWorktree?.path === worktree), JSON.stringify(current()))
  check('Claude is started there once, going on in the same conversation', await until(() => starts().length === before + 1) &&
    starts().at(-1).cwd === real(destination) && starts().at(-1).resumed && starts().at(-1).id === conversation, JSON.stringify(starts()))
  check('what was said before is still shown', (await list.innerText()).includes('Got it: write a note'))
  check('and the next message is answered there', await say('after the move') && starts().length === before + 1 && current().vendorSessionId === conversation, await page.locator('.pane').innerText())

  // Claude Code leaves the files of the folder the chat was in before: that is said.
  const typed = page.locator('.chat-user', { hasText: 'write a note' }).first()
  await typed.hover()
  await typed.getByRole('button', { name: 'Rewind to here' }).click()
  const rewindMenu = page.locator('.chat-rewind-menu')
  await rewindMenu.getByRole('menuitem', { name: 'Restore code and conversation' }).click()
  check('files left as they are by a rewind are told of', await until(async () => (await rewindMenu.innerText()).includes('Claude Code left some files as they are')), await page.locator('.pane').innerText())
  check('and the conversation goes on from where it was', await until(() => starts().length === before + 2) && starts().at(-1).id === conversation && current().vendorSessionId === conversation, JSON.stringify(starts()))
  await page.keyboard.press('Escape')

  before = starts().length
  await open()
  await until(() => move.isEnabled())
  await move.click()
  await dialog.waitFor({ state: 'hidden' })
  check('it moves back to the repository’s own folder the same way', await until(() => current().cwd === work && !current().existingWorktree && starts().length === before + 1) &&
    starts().at(-1).cwd === real(work) && starts().at(-1).id === conversation, JSON.stringify([current(), starts()]))
  check('and answers there', await say('back again'), await page.locator('.pane').innerText())
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
