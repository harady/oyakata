// End-to-end check of the goal row: the goal an agent works toward across turns (/goal), shown in
// one row above the message box only while there is one, and changed from there. Hidden like
// layout.e2e.mjs.
//
// No real agent is started. The Codex stand-in keeps a goal as Codex's app-server does
// (thread/goal/get, set and clear, telling of each change). The Claude Code stand-in records a goal
// in its conversation file as Claude Code 2.1.341 does (goal_status lines), for the /goal it is sent.
//
//   pnpm build && node e2e/goal-row.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const conversation = '11111111-2222-4333-8444-666666666666'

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
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const linesOf = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

/** Starts the app on one chat of `vendor`, its stand-in written by `standIn`. */
async function open(vendor, standIn) {
  const userData = tempFolder()
  const work = join(userData, 'work')
  mkdirSync(work, { recursive: true })
  const log = join(userData, 'received.log')
  const env = { CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex-home') }
  const command = standIn({ userData, log, env })
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_chat', vendor, cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }, { id: 's_other', vendor: 'shell', cwd: work, title: 'Other', createdAt: 2 }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat', tabs: ['s_chat', 's_other'] } }],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { [vendor]: command } },
    }),
  )
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: {
      ...process.env,
      ...env,
      [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''),
      OYAKATA_USER_DATA: userData,
      OYAKATA_HIDDEN: '1',
      OYAKATA_LANGUAGE: 'en',
      OYAKATA_KEEP_SESSIONS: '0',
    },
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  const box = page.locator('.composer textarea').last()
  const row = page.locator('.chat-goal')
  return {
    app,
    page,
    log,
    row,
    state: () => row.locator('.chat-goal-state').innerText(),
    words: () => row.locator('.chat-goal-objective').innerText(),
    button: (name) => row.getByRole('button', { name, exact: true }),
    send: async (text) => {
      await box.fill(text)
      await box.press('Enter')
    },
    boxText: () => box.inputValue(),
    /** Looks at the other tab and comes back: the chat is taken off the page and put on again. */
    away: async () => {
      const tabs = page.locator('.pane .tab')
      await tabs.nth(1).click()
      await row.waitFor({ state: 'detached' })
      await tabs.first().click()
    },
    /** A picture of the message box and what is above it, to see the row as drawn. */
    shot: async (name) => {
      const area = await page.locator('.composer').last().boundingBox()
      await captureWindow(app, join(shotsDir, `goal-row-${name}.png`), area ? {
        x: Math.floor(area.x), y: Math.max(0, Math.floor(area.y) - 8), width: Math.ceil(area.width), height: Math.ceil(area.height) + 8,
      } : undefined)
    },
  }
}

// --- Codex -------------------------------------------------------------------------------------

const codex = await open('codex', ({ userData, log, env }) => {
  const folder = join(env.CODEX_HOME, 'sessions', '2026', '12', '11')
  mkdirSync(folder, { recursive: true })
  const message = (role, text) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } }) + '\n'
  writeFileSync(join(folder, `rollout-2026-12-11T09-00-00-${conversation}.jsonl`), message('user', 'Earlier question') + message('assistant', 'Earlier answer'))
  const fake = join(userData, 'fake-codex.mjs')
  writeFileSync(
    fake,
    `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') {
  console.log('Logged in using ChatGPT')
  process.exit(0)
}
if (!args.includes('app-server')) process.exit(0)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const log = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n')
let goal = null
let threadId = ''
const tell = () => out(goal ? { method: 'thread/goal/updated', params: { threadId, turnId: null, goal } } : { method: 'thread/goal/cleared', params: { threadId } })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method) log({ method: m.method, params: m.params })
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.173.0 (fixtures)' } })
    else if (m.method === 'thread/resume') {
      threadId = m.params.threadId
      goal = { threadId, objective: 'Make the tests pass', status: 'active', tokenBudget: null, tokensUsed: 1200, timeUsedSeconds: 754, createdAt: 1, updatedAt: 1 }
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in' } })
    } else if (m.method === 'thread/goal/get') out({ id: m.id, result: { goal } })
    else if (m.method === 'thread/goal/set') {
      const p = m.params
      const fresh = p.objective && p.status === 'active'
      goal = { ...(goal ?? { threadId, tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 2 }), ...(fresh ? { tokensUsed: 0, timeUsedSeconds: 0 } : {}), ...(p.objective ? { objective: p.objective } : {}), ...(p.status ? { status: p.status } : {}), updatedAt: 3 }
      out({ id: m.id, result: { goal } })
      tell()
      // Codex finds this one met a moment later, of itself.
      if (p.objective === 'Reach the end') setTimeout(() => { goal = { ...goal, status: 'complete' }; tell() }, 300)
    } else if (m.method === 'thread/goal/clear') {
      goal = null
      out({ id: m.id, result: { cleared: true } })
      tell()
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`,
  )
  return process.platform === 'win32' ? `node "${fake}"` : `node '${fake}'`
})
try {
  const { log, row, state, words, button, send, boxText, page, shot, away } = codex
  const asked = (method) => linesOf(log).filter((l) => l.method === method)
  const lastSet = () => asked('thread/goal/set').at(-1)?.params

  check('Codex is asked for the goal it keeps once the conversation opens', await until(() => asked('thread/goal/get').length === 1, 30000))
  check('its goal shows in a row above the message box', await until(async () => (await state()) === 'Pursuing goal' && (await words()) === 'Make the tests pass'))
  check('with the time Codex worked toward it', (await row.locator('.chat-goal-meta').innerText()) === '12m')
  await shot('codex')

  await button('Pause').click()
  check('Pause asks Codex to pause it, as the person', await until(() => lastSet()?.status === 'paused' && lastSet()?.origin === 'user'), JSON.stringify(lastSet()))
  check('and the row says it is paused, offering to resume it', await until(async () => (await state()) === 'Goal paused' && (await button('Resume').count()) === 1 && (await button('Pause').count()) === 0))
  await shot('codex-paused')
  await button('Resume').click()
  check('Resume sets it going again', await until(async () => lastSet()?.status === 'active' && (await state()) === 'Pursuing goal'))

  await button('Edit').click()
  const editor = row.locator('textarea.chat-goal-words')
  check('Edit changes its words in the row itself', await until(async () => (await editor.inputValue()) === 'Make the tests pass'))
  await editor.fill('Make every test pass')
  await away()
  check('what is being written over the goal is there after another tab', await until(async () => (await editor.inputValue({ timeout: 1000 })) === 'Make every test pass', 5000))
  if ((await editor.count()) === 0) await button('Edit').click()
  await editor.press('Escape')
  check('Esc leaves it as it was', await until(async () => (await editor.count()) === 0 && (await words()) === 'Make the tests pass') && asked('thread/goal/set').length === 2)
  await away()
  check('left with Esc, it is not brought back', await until(async () => (await words()) === 'Make the tests pass') && (await editor.count()) === 0)
  await button('Edit').click()
  await editor.fill('Make every test pass')
  // Its words in a colour of their own, not that of the button behind them.
  const readable = (name) => button(name).evaluate((b) => { const s = getComputedStyle(b); return s.color !== s.backgroundColor })
  check('Save and Cancel can be read while editing', await readable('Save') && await readable('Cancel'))
  await shot('codex-editing')
  await editor.press('Enter')
  check('Enter gives Codex the new words, keeping how it stands', await until(async () => lastSet()?.objective === 'Make every test pass' && lastSet()?.status === undefined && (await words()) === 'Make every test pass'), JSON.stringify(lastSet()))

  await send('/goal clear')
  check('/goal clear typed in the box clears it', await until(async () => asked('thread/goal/clear').length === 1 && (await row.count()) === 0))
  check('and the box is emptied, with nothing sent as a message', await until(async () => (await boxText()) === '') && asked('turn/start').length === 0)

  await send('/goal')
  check('/goal alone with no goal says what to write', await until(async () => (await page.locator('.composer-note[role=alert]').innerText()).includes('Write the goal after /goal.')))

  await send('/goal Reach the end')
  check('/goal with words sets a new one going', await until(async () => lastSet()?.objective === 'Reach the end' && lastSet()?.status === 'active' && (await words()) === 'Reach the end'), JSON.stringify(lastSet()))
  check('once Codex finds it met, the row says so', await until(async () => (await state()) === 'Goal met' && (await button('Pause').count()) === 0 && (await button('Resume').count()) === 0))
  await shot('codex-met')
  await pause(300)
  check('a goal command never went to Codex as a message', asked('turn/start').length === 0, JSON.stringify(asked('turn/start')))
  await button('Clear').click()
  check('Clear takes the row away', await until(async () => asked('thread/goal/clear').length === 2 && (await row.count()) === 0))
} finally {
  await closeApp(codex.app)
}

// --- Claude Code -------------------------------------------------------------------------------

const GOAL = 'count.txt holds 3'
const claude = await open('claude', ({ userData, log, env }) => {
  const folder = join(env.CLAUDE_CONFIG_DIR, 'projects', 'work')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${conversation}.jsonl`)
  const goalLine = (uuid, attachment) => JSON.stringify({ type: 'attachment', uuid, isSidechain: false, attachment: { type: 'goal_status', ...attachment } })
  writeFileSync(file, [
    JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: '<command-name>/goal</command-name>\n<command-message>goal</command-message>\n<command-args>' + GOAL + '</command-args>' } }),
    goalLine('g1', { met: false, sentinel: true, condition: GOAL }),
    JSON.stringify({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Wrote 1.' }] } }),
    goalLine('g2', { met: false, condition: GOAL, reason: 'count.txt holds only 1.' }),
  ].join('\n') + '\n')
  const fake = join(userData, 'fake-claude.mjs')
  writeFileSync(
    fake,
    `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.341 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const log = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n')
const record = (o) => appendFileSync(${JSON.stringify(file)}, JSON.stringify(o) + '\\n')
let goal = ${JSON.stringify(GOAL)}
let n = 0
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type !== 'user') continue
    const content = m.message.content
    const text = typeof content === 'string' ? content : content.map((b) => b.text ?? '').join('')
    log({ method: 'user', text })
    const command = /^\\/goal(?:\\s+([\\s\\S]*))?$/.exec(text.trim())
    if (!command) continue
    const words = (command[1] ?? '').trim()
    record({ type: 'user', uuid: 'cmd' + ++n, message: { role: 'user', content: '<command-name>/goal</command-name>\\n<command-message>goal</command-message>\\n<command-args>' + words + '</command-args>' } })
    if (words === 'clear') {
      if (goal) record({ type: 'attachment', uuid: 'goal' + n, attachment: { type: 'goal_status', met: true, sentinel: true, condition: goal } })
      goal = null
    } else if (words) {
      goal = words
      record({ type: 'attachment', uuid: 'goal' + n, attachment: { type: 'goal_status', met: false, sentinel: true, condition: goal } })
    }
  }
})
setInterval(() => {}, 1000)
`,
  )
  writeFileSync(
    join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
    process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
    { mode: 0o755 },
  )
  return 'claude'
})
try {
  const { log, row, state, words, button, page, shot, away } = claude
  const sentToClaude = () => linesOf(log).filter((l) => l.method === 'user').map((l) => l.text)
  const list = page.locator('.chat-list')

  check("Claude Code's goal, read from its conversation, shows in the row", await until(async () => (await state()) === 'Pursuing goal' && (await words()) === GOAL, 30000))
  check('with how many times it was checked', (await row.locator('.chat-goal-meta').innerText()) === '1 check')
  check('and each step of it shows in the conversation', await until(async () => {
    const text = await list.innerText()
    return text.includes('Goal set') && text.includes('Goal not met yet')
  }))
  check('Claude Code cannot pause a goal: no Pause', (await button('Pause').count()) === 0 && (await button('Resume').count()) === 0)
  await row.locator('.chat-goal-objective').click()
  check('a click shows the whole goal with what its last check said', await until(async () => (await row.locator('.chat-goal-check').innerText()).includes('count.txt holds only 1.')))
  await shot('claude-open')

  await button('Edit').click()
  const editor = row.locator('textarea.chat-goal-words')
  await editor.fill('count.txt holds 5')
  await away()
  check('Claude Code’s goal too: what is being written over it is there after another tab', await until(async () => (await editor.inputValue({ timeout: 1000 })) === 'count.txt holds 5', 5000))
  if ((await editor.count()) === 0) { await button('Edit').click(); await editor.fill('count.txt holds 5') }
  await editor.press('Enter')
  check('new words go to Claude Code as its /goal', await until(() => sentToClaude().includes('/goal count.txt holds 5')), JSON.stringify(sentToClaude()))
  check('and the row follows the goal it set', await until(async () => (await words()) === 'count.txt holds 5' && (await row.locator('.chat-goal-meta').count()) === 0))

  await button('Clear').click()
  check('Clear sends /goal clear', await until(() => sentToClaude().includes('/goal clear')), JSON.stringify(sentToClaude()))
  check('and once Claude Code cleared it, the row goes', await until(async () => (await row.count()) === 0))
  check('the conversation saying it was cleared', await until(async () => (await list.innerText()).includes('Goal cleared')))
  await pause(500)
  check('each was sent once', sentToClaude().filter((t) => t.startsWith('/goal')).length === 2, JSON.stringify(sentToClaude()))
} finally {
  await closeApp(claude.app)
}
process.exit(failed ? 1 : 0)
