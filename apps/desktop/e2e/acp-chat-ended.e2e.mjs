// A chat run over the Agent Client Protocol, whose agent is stopped or ends in the middle of a
// turn. No file has such a chat, only what the agent said as it ran: a call it left unfinished is
// shown as stopped, its last words are there (also after another workbench), and started again,
// the conversation it loads is shown once. The agent is a stand-in.
//
//   pnpm build && node e2e/acp-chat-ended.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('acp-ended-')
const work = join(userData, 'work')
mkdirSync(work)

// While this is there, the agent refuses to load a session.
const refuses = join(userData, 'refuses')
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
    else if (m.method === 'session/load' && existsSync(${JSON.stringify(refuses)})) out({ id: m.id, error: { code: -32603, message: 'Refused to load' } })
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

  // Another workbench and back: it is still there.
  await page.locator('.workbench', { hasText: 'Docs' }).first().click()
  await until(async () => (await page.locator('.composer-stopped').count()) === 0)
  await page.locator('.workbench', { hasText: 'Main' }).first().click()
  check('it is there after another workbench was shown', await until(async () => whole(await chatOf(page)) && (await page.locator('.composer-stopped').count()) === 1), await chatOf(page))

  // Started again, but the conversation cannot be loaded: the one shown stays.
  writeFileSync(refuses, '')
  await page.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('a restart that fails says why', await until(async () => (await page.locator('.composer-error').innerText()).includes('Refused to load')))
  check('and leaves the conversation', whole(await chatOf(page)), await chatOf(page))
  rmSync(refuses)

  // Started again, it loads the conversation in place of the one shown.
  await page.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('started again, it can be written to', await until(() => box.isEnabled()))
  await send('after that')
  check('and the conversation is there once', await until(async () => {
    const text = await chatOf(page)
    return text.includes('Got it: after that') && whole(text) && count(text, 'Got it: hello again') === 1
  }), await chatOf(page))
} finally {
  await closeApp(app)
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
