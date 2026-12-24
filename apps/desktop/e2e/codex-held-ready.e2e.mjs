// Codex is still starting when the app reads back its held mail. Wait for its input box,
// and give it the next message only after the turn started by the first has ended.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { shortenMainWaits } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder('codex-mail-ready-')
const work = join(data, 'work')
const standIn = join(data, 'codex.mjs')
const heldFile = join(data, 'held-messages.json')
const submitted = join(data, 'submitted.jsonl')
const showDraft = join(data, 'show-draft')
const clearDraft = join(data, 'clear-draft')
const finish = join(data, 'finish-first-turn')
const messages = ['First held message', 'Second held message']
mkdirSync(work)
writeFileSync(heldFile, JSON.stringify({
  savedAt: Date.now(),
  messages: messages.map((text, index) => ({ to: 's_codex', text, id: `held-${index}`, at: Date.now() + index })),
}))
writeFileSync(standIn, String.raw`
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const data = process.env.OYAKATA_USER_DATA
const show = (text) => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004h' + text + '\r\n')
const box = (content) => show(content + '\r\n\r\n  model · ~/work')
const readyBox = () => box('› \x1b[2mAsk Codex to do anything\x1b[22m')
const relay = join(data, 'session-hooks', process.env.OYAKATA_SESSION_ID, process.platform === 'win32' ? 'codex-hook.cmd' : 'codex-hook.sh')
const url = /["'](http:[^"']+)["']/.exec((readFileSync(relay, 'utf8') + (existsSync(relay.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(relay.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1]
const hook = (name, extra) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ hook_event_name: name, session_id: 'test-conversation', ...extra }),
})

show('Loading the conversation…')
let ready = false
let input = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  if (!ready) {
    appendFileSync(join(data, 'early-input'), chunk)
    return
  }
  input += chunk
  const paste = /\x1b\[200~([\s\S]+?)\x1b\[201~\r/.exec(input)
  if (!paste) return
  input = input.slice(paste.index + paste[0].length)
  const text = paste[1]
  appendFileSync(join(data, 'submitted.jsonl'), JSON.stringify(text) + '\n')
  show('Working…')
  void hook('UserPromptSubmit', { prompt: text })
})
setInterval(() => {
  if (!ready && existsSync(join(data, 'show-draft'))) {
    ready = true
    box('› \r\n  Unsent second line')
  }
  const clearDraft = join(data, 'clear-draft')
  if (existsSync(clearDraft)) {
    rmSync(clearDraft)
    readyBox()
  }
  const cue = join(data, 'finish-first-turn')
  if (!existsSync(cue)) return
  rmSync(cue)
  readyBox()
  void hook('Stop')
}, 100)
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex', createdAt: 1, chosenPermission: 'read-only', launch: { permission: 'read-only' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { codex: `node '${standIn}'` } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  CODEX_HOME: join(data, 'codex-home'), CLAUDE_CONFIG_DIR: join(data, 'claude-home'),
} })
const held = () => JSON.parse(readFileSync(heldFile, 'utf8')).messages.map((message) => message.text)
const turns = () => existsSync(submitted) ? readFileSync(submitted, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
const until = async (condition, timeout = 20_000) => {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await condition()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

try {
  // Count refusals from the actual window, retrying held mail more often (AGAIN_MS).
  await shortenMainWaits(app, { 2_000: 500 })
  await app.evaluate(({ ipcMain }) => {
    globalThis.refusals = []
    ipcMain.on('phone:act-done', (_, n, ok, why) => {
      if (!ok && why) globalThis.refusals.push(why)
    })
  })
  const refused = (why) => app.evaluate((_, why) => globalThis.refusals.includes(why), why)
  const page = await app.firstWindow()
  await page.locator('.xterm-rows').getByText('Loading the conversation…').waitFor()
  assert.ok(await until(() => refused('no-input-box')), 'the startup screen refused delivery')
  assert.deepEqual(held(), messages, 'both remain held as Codex starts')
  writeFileSync(showDraft, '')
  await page.locator('.xterm-rows').getByText('Unsent second line').waitFor()
  assert.ok(await until(() => refused('draft')), 'the unsent second line refused delivery')
  assert.deepEqual(turns(), [])
  assert.deepEqual(held(), messages, 'a draft under a blank first line keeps both messages held')
  writeFileSync(clearDraft, '')
  assert.ok(await until(() => turns().length > 0 && held().length < 2), 'the first message goes in when the input box opens')
  assert.ok(!existsSync(join(data, 'early-input')), 'nothing was typed into the startup screen')
  assert.deepEqual(turns(), [messages[0]], 'only the first message went in')
  assert.deepEqual(held(), [messages[1]], 'the next stays held while the first turn works')
  writeFileSync(finish, '')
  assert.ok(await until(() => turns().length === 2 && held().length === 0), 'the next message goes in once the first turn ends')
  assert.deepEqual(turns(), messages, 'both messages go in separately and in order')
  console.log('PASS Codex takes held mail after startup, one message per turn')
} finally {
  await app.close()
}
