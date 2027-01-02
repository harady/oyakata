// End-to-end check of a chat in WSL: a Claude Code chat whose folder is in a distribution of WSL
// (wsl://<name>/<path>) runs there, in its stream mode, in that folder, with the environment of the
// user's programs there; what is sent reaches it and its answer shows. Then the app closes (its
// sessions end) and, opened again, shows the conversation read from its file there. Removed, it is
// resumed from the History tab. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-chat
//
// No real agent is started: `claude` there is a small stand-in (written below, run by the Node the
// app sends there) that speaks stream-json and writes its conversation file as Claude Code does.
// There is no `claude` on this computer: nothing of it is asked here.
// On Windows it needs WSL, as wsl-terminal.e2e.mjs does (OYAKATA_E2E_WSL), and passes without it.
// On Linux and macOS the other machine is this one, reached over SSH (see unixThere.mjs).

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedRepository, checkChangesThere } from './farChanges.mjs'
import { checkFilesThere, nameFileInChat } from './farFiles.mjs'
import { checkHistoryThere } from './farHistory.mjs'
import { CHANGES_FILE, checkCodePutBackThere, PUTS_BACK } from './farRewind.mjs'
import { closeApp, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const there = unixThere()
if (!there) process.exit(0)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const { home } = there
const folder = there.run('mktemp', '-d', `${home}/oyakata-check-XXXXXX`)
const begunIn = there.run('mktemp', '-d', `${home}/oyakata-check-XXXXXX`)
const place = there.place(folder)
const gitThere = (...args) => there.run('git', '-C', folder, ...args)
changedRepository((name, text) => there.write(`${folder}/${name}`, text), gitThere, `${folder}/.git/pushed.git`)

// The stand-in there, found on the PATH of a login shell (Ubuntu's profile adds ~/.local/bin).
// It runs on the Node the app sends with its host, as there is none of its own.
there.write(`${home}/.local/bin/claude`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/fake-claude.mjs" "$@"
done
echo 'no Node there' >&2
exit 1
`)
there.write(`${home}/.local/bin/fake-claude.mjs`, `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { getPriority, homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
// The priority a chat's program was started at, and that of what it starts.
if (args.includes('--settings')) appendFileSync('priority.log', getPriority() + ' ' + execFileSync(process.execPath, ['-p', 'os.getPriority()'], { encoding: 'utf8' }).trim() + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
${PUTS_BACK}const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
if (args.includes('--resume') && !existsSync(file)) {
  console.error('No conversation found with session ID: ' + id)
  process.exit(1)
}
let n = 0
let last = null
const record = (o) => {
  const uuid = randomUUID().slice(0, 8) + '-0000-4000-8000-' + String(++n).padStart(12, '0')
  appendFileSync(file, JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
// The hooks in the settings file it was given there, called one after another as Claude Code calls
// them; what each answered is noted in its folder.
const hooks = (() => {
  try {
    return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
  } catch {
    return {}
  }
})()
let calls = Promise.resolve()
const hook = (name) => {
  calls = calls.then(async () => {
    const hook = hooks[name]?.[0]?.hooks?.[0]
    const url = hook?.url
    // Its headers, with the variables they name filled in, as Claude Code fills them.
    const headers = { 'content-type': 'application/json' }
    for (const [k, v] of Object.entries(hook?.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, n) => ((hook.allowedEnvVars ?? []).includes(n) ? process.env[n] ?? '' : all))
    const code = url ? await fetch(url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file }) }).then((r) => r.status, () => 'failed') : 'none'
    appendFileSync('hooks.log', name + ' ' + code + '\\n')
  })
}
out({ type: 'system', subtype: 'init', model: 'claude-opus-5-6', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      const response = m.request.subtype === 'initialize' ? { commands: [], models: [] } : {}
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } })
      continue
    }
    if (m.type === 'control_response') {
      const r = m.response.response ?? {}
      appendFileSync('asked.log', m.response.request_id + ' ' + r.behavior + '\\n')
      const text = 'Answered: ' + m.response.request_id + ' ' + r.behavior
      const mid = 'msg_' + m.response.request_id
      out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
      record({ type: 'assistant', message: { id: mid, role: 'assistant', content: [{ type: 'text', text }] } })
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, output_tokens: 3 } } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
      continue
    }
    if (m.type !== 'user') continue
    const content = m.message.content
    const said = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    // Told to, it ends, as a chat that stopped.
    if (said === 'bye') process.exit(0)
    if (said.startsWith('may I ')) {
      const rid = 'ask-' + said.slice(6)
      out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'echo ' + rid }, tool_use_id: 'toolu_' + rid } })
      continue
    }
    hook('UserPromptSubmit')
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: said }] } })
${CHANGES_FILE}    const text = 'Got it: ' + said + ' | ' + process.cwd() + ' | ' + process.platform + ' | ' + (process.env.USER ?? '-')
      // A file it was given comes first, by its path.
      + (existsSync(said.split('\\n')[0]) ? ' | read ' + readFileSync(said.split('\\n')[0]).length : '')
    const mid = 'msg_' + randomUUID()
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
    record({ type: 'assistant', message: { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, output_tokens: 9 } } })
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, output_tokens: 9 } } })
    // What it says of its plan's usage: that of the sign-in there.
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600, unifiedWindows: { five_hour: { utilization: 0.93, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    hook('Stop')
  }
})
`)

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_chat', vendor: 'claude', cwd: place, title: 'Chat in WSL', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb_main',
  // Set for this computer: not what runs there.
  settings: { commands: { claude: 'C:\\only-here\\claude.exe' } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, ...there.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})

const answer = `Got it: hello there | ${folder} | ${there.system} | `
let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 30_000 })
  const said = () => page.locator('.pane .chat').first().innerText()
  check('it shows as a chat', await until(() => page.locator('.pane .chat').count().then((n) => n > 0), 60_000))
  const box = page.locator('.composer textarea')
  // The first time, Node and the host are sent there: some minutes on a slow network.
  check('it can be written to', await until(() => box.isEnabled(), 240_000))
  // Which machine it works on, and its model by name: no list of this computer names the one there.
  const foot = page.locator('.pane .pane-foot')
  check('its foot names the machine there, and does not say Local', await until(async () => (await foot.locator('.loc-machine').innerText()) === there.name) && !/Local/.test(await foot.innerText()), await foot.innerText())
  check('and its model by name, not by its ID', await until(async () => /Opus 5\.6/.test(await foot.innerText())) && !/claude-opus/.test(await foot.innerText()), await foot.innerText())
  await box.fill('hello there')
  await box.press('Enter')
  const called = () => {
    try {
      return there.run('cat', `${folder}/hooks.log`)
    } catch {
      return ''
    }
  }
  check('it runs there, in the folder, as the user, and answers', await until(async () => (await said()).includes(answer) && !(await said()).includes(`${answer}root`), 120_000), (await said().catch(() => '')).slice(-600))

  // Its hooks post to the host there, which takes them.
  check('its hooks reach the host there', await until(() => /^UserPromptSubmit 20\d$/m.test(called()) && /^Stop 20\d$/m.test(called()), 30_000), called())
  // Over SSH nothing there gives way to who sits at this computer; a distribution of WSL is this computer.
  // The usual one is not 0 everywhere: GitHub's Macs run everything above it.
  const priority = there.run('cat', `${folder}/priority.log`).trim().split('\n').pop()
  const usual = there.run('sh', '-c', 'ps -o nice= -p $$').trim()
  check(`it runs ${place.startsWith('wsl:') ? 'below normal priority' : 'at the usual priority'} there, and what it starts too`, priority === (place.startsWith('wsl:') ? '10 10' : `${usual} ${usual}`), `${priority}, usually ${usual}`)
  const claudeUsage = page.locator('footer.usage-bar .usage-vendor[data-vendor="claude"]')
  await new Promise((r) => setTimeout(r, 3000))
  check('what it says of its plan stays out of the usage of this PC', !/93%/.test(await claudeUsage.innerText().catch(() => '')), await claudeUsage.innerText().catch(() => 'none'))

  // The usage breakdown counts what was used there, too. Asked for as its dialog does: the usage bar has nothing to open it from here.
  const counted = await page.evaluate(async () => {
    window.oyakata.openUsageBreakdown()
    let answer = null
    for (let i = 0; i < 60 && (!answer || answer.progress.reading || !answer.machines.some((m) => m.countedAt)); i++) {
      await new Promise((r) => setTimeout(r, 500))
      answer = await window.oyakata.usageBreakdown(Date.now() - 24 * 3_600_000)
    }
    window.oyakata.closeUsageBreakdown()
    return answer
  })
  check('what it used there is in the usage breakdown', counted?.conversations.find((c) => c.sessionId === 's_chat')?.models['claude-stand-in']?.output > 0, JSON.stringify(counted))

  const readThere = (name) => {
    try {
      return there.run('cat', `${folder}/${name}`)
    } catch {
      return ''
    }
  }
  // It asks to run a command: the question shows, and it waits for the answer.
  await box.fill('may I one')
  await box.press('Enter')
  const cardone = page.locator('.composer .approval').filter({ hasText: 'ask-one' })
  check('what it asks shows as an approval', await until(() => cardone.isVisible(), 60_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-600))
  await page.waitForTimeout(3000)
  check('and it waits until answered', readThere('asked.log').trim() === '' && (await cardone.isVisible()), readThere('asked.log'))
  await cardone.getByRole('button', { name: 'Yes', exact: true }).click()
  check('answered, it goes on', await until(async () => readThere('asked.log').includes('ask-one allow') && (await page.locator('.pane .chat').first().innerText()).includes('Answered: ask-one allow'), 60_000), readThere('asked.log'))

  // A file attached is sent there, and the agent reads it by the path it has there.
  const pasted = 'First line\n' + 'Another line\n'.repeat(3000)
  await box.evaluate((el, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, pasted)
  check('a long paste is attached as a file', await until(() => page.locator('.composer .attachment').count().then((n) => n === 1)))
  await box.fill('with a file')
  await box.press('Enter')
  check('the agent there reads the file attached', await until(async () => (await said()).includes(`read ${pasted.length}`), 60_000), (await said().catch(() => '')).slice(-600))
  check('by the path it has there', /\.oyakata\/data\/[0-9a-f]+\/sessions\/s_chat\/attached-[0-9a-f]+\/pasted-/.test(await said()), (await said()).slice(-600))

  await nameFileInChat(page, check, until, app, place)
  await checkCodePutBackThere(page, check, until, { read: readThere, write: (name, text) => there.write(`${folder}/${name}`, text), remove: (name) => there.run('rm', '-f', '--', `${folder}/${name}`) })

  // Closed (its session ends), and opened again: the conversation, read from its file there.
  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  check('opened again, the conversation read there shows', await until(async () => (await page.locator('.pane .chat').first().innerText()).includes(answer), 120_000), (await page.locator('.pane .chat').first().innerText().catch(() => '')).slice(-600))
  await checkChangesThere(page, check, until, gitThere, { pushes: true })
  // It ends there: its pane offers to start it again, and, Claude Code being only there, says
  // nothing of it missing here.
  const box2 = page.locator('.composer textarea')
  await until(() => box2.isEnabled(), 60_000)
  // It asks to run a command: the question shows, and it waits for the answer.
  await box2.fill('may I two')
  await box2.press('Enter')
  const cardtwo = page.locator('.composer .approval').filter({ hasText: 'ask-two' })
  check('opened again, what it asks still shows as an approval', await until(() => cardtwo.isVisible(), 60_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-600))
  await page.waitForTimeout(3000)
  check('and it still waits until answered', readThere('asked.log').trim() === 'ask-one allow' && (await cardtwo.isVisible()), readThere('asked.log'))
  await cardtwo.getByRole('button', { name: 'Yes', exact: true }).click()
  check('answered again, it goes on', await until(async () => readThere('asked.log').includes('ask-two allow') && (await page.locator('.pane .chat').first().innerText()).includes('Answered: ask-two allow'), 60_000), readThere('asked.log'))
  await box2.fill('bye')
  await box2.press('Enter')
  check('ended, it can be started again', await until(() => page.getByRole('button', { name: 'Restart' }).isVisible(), 60_000), (await page.locator('body').innerText().catch(() => '')).slice(-600))
  check('nothing says Claude Code is not installed', !(await page.locator('body').innerText()).includes('is not installed'))
  // The machine is still reached: its files can be looked at when the agent has ended.
  await checkFilesThere(page, check, until, { app, write: (name, text) => there.write(`${folder}/${name}`, text), place, chat: true })

  // Removed, its conversation stays there, and the History tab resumes it.
  const record = (id) => `${home}/.claude/projects/e2e-project/${id}.jsonl`
  await checkHistoryThere(app, page, check, until, {
    begunIn, ranThere: () => there.run('ls', '--', begunIn).includes('priority.log'), title: 'Chat in WSL', machine: there.name, said: answer,
    writeRecord: (id, text) => there.write(record(id), text), readRecord: (id) => there.run('cat', record(id)), deleteRecord: (id) => there.run('rm', '--', record(id)),
    moveFolder: (away) => there.run('mv', '--', ...(away ? [folder, `${folder}-away`] : [`${folder}-away`, folder])),
  })
} finally {
  check('the app closes by itself', await closeApp(app, 'second'))
  try {
    there.run('rm', '-rf', '--', folder, begunIn)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
