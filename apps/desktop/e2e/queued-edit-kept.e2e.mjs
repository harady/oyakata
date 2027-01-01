// End-to-end check that what is typed while changing a queued message is not lost. The tab left without
// saving: the words are in the message box when it is opened again, and the message has left the queue.
// The queue sent by hand meanwhile: the message goes with the words written there. The app closed while it is changed:
// after the restart the words are in the box, and the message as it was does not go. Taken back into the box: a picture
// that goes by its path stays so, and Up while one is changed brings the words written there, once.
// Runs hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/queued-edit-kept.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in, which works on a message that starts
// with "slow" until a file is there.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}
const standIn = `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = process.env.OYAKATA_E2E_DIR
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
// The hooks the app passed, as Claude Code calls them: they say when a turn begins and ends.
const value = (name) => args[args.indexOf(name) + 1]
const hooks = args.includes('--settings') ? JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} : {}
const id = args.includes('--resume') ? value('--resume') : value('--session-id')
const hook = async (name, extra = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
void hook('SessionStart')
let n = 0
const finish = (text) => {
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + ++n, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Finished: ' + text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  void hook('Stop')
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, 'received.log'), JSON.stringify(text) + '\\n')
    void hook('UserPromptSubmit', { prompt: text })
    if (!text.startsWith('slow')) { setTimeout(() => finish(text), 50); continue }
    const waits = setInterval(() => {
      if (!existsSync(join(data, 'finish'))) return
      clearInterval(waits)
      finish(text)
    }, 50)
  }
})
`

const data = tempFolder()
mkdirSync(join(data, 'work'))
writeFileSync(join(data, 'stand-in.mjs'), standIn)
const session = (id, title, createdAt) => ({ id, vendor: 'claude', title, view: 'chat', chatOnly: true, cwd: join(data, 'work'), createdAt })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  sessions: [session('s_docs', 'Docs', 1), session('s_other', 'Other', 2)],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_docs', tabs: ['s_docs', 's_other'] } }],
  settings: { commands: { claude: `node '${join(data, 'stand-in.mjs')}'` } },
}))
const received = () => {
  try {
    return readFileSync(join(data, 'received.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

const launch = () => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
})
let app = await launch()
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  const chat = page.locator('.chat[data-session-id="s_docs"]')
  const box = chat.locator('.composer textarea:not([aria-label="Edit queued message"])')
  const rows = chat.locator('.queued-message-row')
  const editor = chat.getByRole('textbox', { name: 'Edit queued message' })
  const queued = async () => (await rows.locator('.chat-sent-text').allInnerTexts()).map((s) => s.trim()).join()
  const open = async (title) => {
    await page.locator('.sidebar .session', { hasText: title }).click()
    await page.locator('.pane [role="tab"][aria-selected="true"]', { hasText: title }).waitFor()
  }
  const queue = async (text) => {
    await box.fill(text)
    await box.press('Control+Enter')
    await rows.filter({ hasText: text }).waitFor()
  }
  const change = async (from, to) => {
    await rows.filter({ hasText: from }).getByRole('button', { name: 'Edit', exact: true }).click()
    await editor.fill(to)
  }

  await until(() => box.isEnabled())
  await box.fill('slow one')
  await box.press('Enter')
  check('the agent works', await until(() => received().includes('slow one')), received().join(' | '))
  await chat.locator('.composer .stop').waitFor()

  const picture = join(data, 'work', 'dot.png')
  writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  await page.evaluate((path) => window.oyakata.addDraftAttachment('s_docs', { path, named: true }), picture)
  await page.reload()
  const byPath = chat.locator('.composer-attachments > li.named')
  await byPath.waitFor()
  // The page loaded again hears anew that the agent works.
  await sleep(1500)
  await queue('about this picture')
  await rows.getByRole('button', { name: 'Cancel queued message' }).click()
  check('a picture that goes by its path stays so when taken back from the queue', await until(async () => (await byPath.count()) === 1), await chat.locator('.composer-attachments > li').evaluateAll((all) => all.map((x) => x.className).join()))
  await chat.locator('.attachment-remove').click()
  await box.fill('')

  for (const text of ['one', 'two']) await queue(text)
  await change('two', 'two, rewritten')
  await box.press('ArrowUp')
  await sleep(800)
  check('Up while the last one is changed brings the words written there, once', (await box.inputValue()) === 'two, rewritten' && (await queued()) === 'one', `${JSON.stringify(await box.inputValue())} / ${await queued()}`)
  await rows.getByRole('button', { name: 'Cancel queued message' }).click()
  await box.fill('')

  for (const text of ['first', 'second', 'third']) await queue(text)
  await box.fill('being written')

  await change('second', 'second, rewritten')
  await open('Other')
  await open('Docs')
  check('the tab left and opened again, what was written is in the box, before what was there', await until(async () => (await box.inputValue()) === 'second, rewritten\n\nbeing written'), JSON.stringify(await box.inputValue()))
  check('and the message has left the queue', (await queued()) === 'first,third', await queued())

  await rows.filter({ hasText: 'first' }).getByRole('button', { name: 'Edit', exact: true }).click()
  await open('Other')
  await open('Docs')
  check('one opened and not changed stays queued as it was', await until(async () => (await queued()) === 'first,third') && (await box.inputValue()) === 'second, rewritten\n\nbeing written', `${await queued()} / ${await box.inputValue()}`)

  await change('first', 'first, rewritten')
  await change('third', 'third, rewritten')
  check('another opened, the change of the one before goes into the box', (await box.inputValue()).startsWith('first, rewritten\n\n') && (await rows.count()) === 1, await box.inputValue())
  await box.fill('')
  await box.press('Control+Shift+Enter')
  check('sent by hand while it is changed, the message goes with the words written there', await until(() => received().length === 2) && received()[1] === 'third, rewritten', received().join(' | '))
  await sleep(1000)
  check('once, and nothing comes back into the box', received().length === 2 && (await box.inputValue()) === '' && (await rows.count()) === 0, `${received().join(' | ')} / ${await box.inputValue()}`)

  await box.fill('slow two')
  await box.press('Enter')
  await until(() => received().length === 3)
  await chat.locator('.composer .stop').waitFor()
  for (const text of ['fourth', 'fifth']) await queue(text)
  await change('fourth', 'fourth, rewritten')
  await closeApp(app)
  app = await launch()
  const again = await app.firstWindow()
  again.setDefaultTimeout(20_000)
  const after = again.locator('.chat[data-session-id="s_docs"]')
  const boxAfter = after.locator('.composer textarea:not([aria-label="Edit queued message"])')
  const left = async () => (await after.locator('.queued-message-row .chat-sent-text').allInnerTexts()).map((s) => s.trim()).join()
  check('closed while it is changed, after the restart what was written is in the box', await until(async () => (await boxAfter.inputValue()) === 'fourth, rewritten'), JSON.stringify(await boxAfter.inputValue()))
  check('and the message as it was is not in the queue any more', await until(async () => (await left()) === 'fifth'), await left())
  // The app asks the agent cut off to go on, and the queue follows that turn: long enough for both.
  await until(() => received().includes('fifth'), 30_000)
  check('and it is never sent as it was', !received().some((m) => m.startsWith('fourth')), received().join(' | '))
} catch (err) {
  check('the check went through', false, String(err))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
