// A chat run over the Agent Client Protocol that is started again with another permission mode:
// what is sent then, and its reply, are shown, and it runs with the model and effort chosen. The
// stand-in agent works on its requests side by side, as Antigravity does: each option set is read
// and written back a moment later, so two at once lose one, and a message runs with what is set by then.
//
//   pnpm build && node e2e/acp-restart-options.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('acp-restart-')
const work = join(userData, 'work')
mkdirSync(work)
const starts = join(userData, 'starts.jsonl')
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
if (process.argv.includes('acp')) appendFileSync(${JSON.stringify(starts)}, JSON.stringify(process.argv.slice(2)) + '\\n')
const file = ${JSON.stringify(join(userData, 'history.json'))}
const history = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
const keep = (role, text) => { history.push({ role, text }); writeFileSync(file, JSON.stringify(history)) }
const sessionId = '0a0b0c0d-2222-7222-8333-944455566677'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
let options = { model: 'its-own', thought_level: 'high' }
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
    } else if (m.method === 'session/set_config_option') {
      const read = options
      setTimeout(() => {
        options = { ...read, [m.params.configId]: m.params.value }
        out({ id: m.id, result: {} })
      }, 100)
    } else if (m.method === 'session/prompt') {
      // The first message carries the app's own note beside what was typed.
      const text = m.params.prompt.map((p) => p.text ?? '').join('').replace(/<oyakata-note>[^]*<\\/oyakata-note>/, '').trim()
      keep('user', text)
      const said = 'Ran ' + text + ' with ' + options.model + ' at ' + options.thought_level + '.'
      keep('agent', said)
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: said } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  sessions: [{ id: 's', vendor: 'antigravity', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, launch: { model: 'm-chosen', effort: 'xhigh' } }],
  settings: { commands: { antigravity: `node '${script}'` } },
}))

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failures++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
try {
  const page = await app.firstWindow()
  const box = page.locator('.composer textarea').first()
  const chat = () => page.locator('.chat-list').first().innerText()
  const started = () => (existsSync(starts) ? readFileSync(starts, 'utf8').trim().split('\n').length : 0)
  const send = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  const answered = (text) => until(async () => (await chat()).includes(`Ran ${text} with m-chosen at xhigh.`))
  await until(() => box.isEnabled(), 40_000)
  await send('first')
  check('the first message runs with the model and effort chosen', await answered('first'), await chat())

  // There and back, a few times: whether the old agent's end is heard before the new one starts is a matter of moments.
  const modes = [/Bypass permissions/, /Accept edits/]
  for (let n = 0; n < 4; n++) {
    const before = started()
    await page.locator('.pane .permission-chip').click()
    await page.locator('.options-menu').getByRole('menuitemradio', { name: modes[n % 2] }).click()
    check(`change ${n + 1}: it is started again`, await until(async () => started() > before))
    // Sent at once, while it opens its conversation.
    await send(`after-${n + 1}`)
    check(`change ${n + 1}: the reply is shown, run with the model and effort chosen`, await answered(`after-${n + 1}`), await chat())
    check(`change ${n + 1}: nothing is said not to be delivered`, await until(async () => (await page.locator('.chat-sent-card').count()) === 0), await page.locator('.chat-sent').innerText().catch(() => ''))
  }
  const text = await chat()
  check('the whole conversation is there once', ['first', 'after-1', 'after-2', 'after-3', 'after-4'].every((w) => text.split(`Ran ${w} with`).length === 2), text)
} finally {
  await closeApp(app)
}
console.log(failures ? `${failures} checks failed` : 'All checks passed')
process.exitCode = failures ? 1 : 0
