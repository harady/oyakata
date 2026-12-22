// A chat run over the Agent Client Protocol, whose agent is stopped or ends in the middle of a
// turn. No file has such a chat, only what the agent said as it ran: a call it left unfinished is
// shown as stopped, its last words are there (also for a window opened later), and started again,
// the conversation it loads is shown once. The agent is a stand-in.
//
//   pnpm build && node e2e/acp-chat-ended.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('acp-ended-')
const work = join(userData, 'work')
mkdirSync(work)

const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `import { existsSync, readFileSync, writeFileSync } from 'node:fs'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const file = ${JSON.stringify(join(userData, 'history.json'))}
const history = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
const keep = (role, text) => { history.push({ role, text }); writeFileSync(file, JSON.stringify(history)) }
const sessionId = '0a0b0c0d-2222-7222-8333-944455566677'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
const say = (text) => { keep('agent', text); update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }) }
let held = null
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId } })
    else if (m.method === 'session/load') {
      for (const h of history) update({ sessionUpdate: h.role + '_message_chunk', content: { type: 'text', text: h.text } })
      out({ id: m.id, result: null })
    } else if (m.method === 'session/cancel') {
      if (held !== null) out({ id: held, result: { stopReason: 'cancelled' } })
      held = null
    } else if (m.method === 'session/prompt') {
      const text = m.params.prompt.map((p) => p.text ?? '').join('')
      keep('user', text)
      if (text === 'wait') {
        update({ sessionUpdate: 'tool_call', toolCallId: 'call_1', status: 'in_progress', kind: 'execute', title: 'sleep 600' })
        held = m.id
      } else if (text === 'break') {
        say('These are the last words.')
        process.exitCode = 3
        process.stdin.destroy()
      } else {
        say('Got it: ' + text)
        out({ id: m.id, result: { stopReason: 'end_turn' } })
      }
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [
    { id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } },
    { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_docs', sessionId: null } },
  ],
  sessions: [{ id: 's', vendor: 'antigravity', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true }],
  settings: { commands: { antigravity: `node '${script}'` } },
}))

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failures++
}
const until = async (fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
try {
  const page = await app.firstWindow()
  const box = page.locator('.composer textarea').first()
  const chatOf = (w) => w.locator('.chat-list').first().innerText()
  const count = (text, part) => text.split(part).length - 1
  const send = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  await until(() => box.isEnabled(), 40_000)
  await send('hello')
  check('the agent answers', await until(async () => (await chatOf(page)).includes('Got it: hello')))

  // Stopped while a command runs: the agent says no more of the command.
  await send('wait')
  const icon = page.locator('.chat-tool', { hasText: 'sleep 600' }).last().locator('> summary .tool-icon')
  check('a call under way shows as running', await until(async () => (await icon.getAttribute('aria-label')) === 'Running'))
  await box.press('Escape')
  check('stopped with its turn, it shows as interrupted', await until(async () => (await icon.getAttribute('aria-label')) === 'Interrupted'), await icon.getAttribute('aria-label'))
  await send('hello again')
  check('and stays so once another turn has run', (await until(async () => (await chatOf(page)).includes('Got it: hello again'))) && (await icon.getAttribute('aria-label')) === 'Interrupted')

  // The agent ends in the middle of a turn, right after its last words.
  await send('break')
  check('the agent has ended', await until(async () => (await page.locator('.composer-stopped').count()) === 1))
  const whole = (text) => count(text, 'These are the last words.') === 1 && count(text, 'break') === 1
  check('its last words are there, after the message', await until(async () => whole(await chatOf(page))), await chatOf(page))
  check('and nothing waits as still being sent', await until(async () => (await page.locator('.chat-sent').count()) === 0))

  // A window opened later shows it too.
  await page.locator('.workbench', { hasText: 'Docs' }).first().click()
  // Until the app has heard that this window left the workbench, opening it only brings this window forward.
  await until(async () => {
    if (app.windows().length < 2) await page.evaluate(() => window.oyakata.openWindow('wb'))
    return until(async () => app.windows().length > 1, 2_000)
  })
  const later = app.windows().find((w) => w !== page)
  check('the workbench opens in a second window', !!later)
  check('a window opened later shows the conversation', await until(async () => whole(await chatOf(later)) && (await chatOf(later)).includes('Got it: hello')), await later.locator('.pane').first().innerText().catch(() => ''))

  // Started again, it loads the conversation.
  await later.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('started again, it can be written to', await until(() => later.locator('.composer textarea').first().isEnabled()))
  check('and the conversation is there once', await until(async () => {
    const text = await chatOf(later)
    return whole(text) && count(text, 'Got it: hello again') === 1
  }), await chatOf(later))
} finally {
  await closeApp(app)
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
