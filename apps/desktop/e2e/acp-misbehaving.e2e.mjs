// A chat over the Agent Client Protocol whose agent does not keep to the protocol: it sends
// kinds of notice the app does not know, a line of megabytes, text that is not JSON, the same
// tool call twice, a permission question it never withdraws, or goes silent. The chat must not
// freeze, must say why when it cannot go on, and must let the person stop or start again.
// The agent is a stand-in.
//
//   pnpm build && node e2e/acp-misbehaving.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('acp-misbehaving-')
const work = join(userData, 'work')
mkdirSync(work)

// The stand-in started in the folder "quiet" does not answer its hello, until this file is there.
const answers = join(userData, 'answers')
const quiet = join(userData, 'quiet')
mkdirSync(quiet)
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `import { existsSync } from 'node:fs'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const sessionId = '0a0b0c0d-3333-7333-8333-944455566677'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.method === 'initialize') { if (!process.cwd().endsWith('quiet') || existsSync(${JSON.stringify(answers)})) out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } }) }
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId } })
    else if (m.method === 'session/cancel') { /* never answers its prompt */ }
    else if (m.method === 'session/prompt') {
      const text = m.params.prompt.map((p) => p.text ?? '').join('')
      const done = () => out({ id: m.id, result: { stopReason: 'end_turn' } })
      if (text === 'unknown') {
        update({ sessionUpdate: 'something_new', value: 1 })
        update({ sessionUpdate: 'tool_call' })
        update({ sessionUpdate: 'agent_message_chunk' })
        update({ sessionUpdate: 'plan', entries: 'none' })
        out({ method: 'session/update', params: {} })
        out({ method: 'brand/new', params: { a: 1 } })
        out({ id: 901, method: 'brand/ask', params: { a: 1 } })
        out({ id: 902, method: 'fs/read_text_file', params: { sessionId, path: 'a.txt' } })
        say('Seen: unknown')
        done()
      } else if (text === 'huge') {
        process.stdout.write('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"x","pad":"' + 'a'.repeat(6_000_000) + '"}}\\n')
        say('Seen: huge')
        done()
      } else if (text === 'noise') {
        process.stdout.write('Starting up...\\n{not json\\n\\n')
        say('Seen: noise')
        done()
      } else if (text === 'twice') {
        for (const status of ['in_progress', 'in_progress', 'completed']) update({ sessionUpdate: 'tool_call', toolCallId: 'same', status, kind: 'execute', title: 'echo twice' })
        say('Seen: twice')
        done()
      } else if (text === 'abandon') {
        out({ id: 900, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'ask_1', title: 'Write a file', kind: 'edit' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } })
        say('Seen: abandon')
        done()
      } else if (text === 'silent') {
        say('Thinking...')
      } else {
        say('Got it: ' + text)
        done()
      }
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [
    { id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } },
    { id: 'wb_quiet', name: 'Quiet', layout: { kind: 'pane', id: 'p_quiet', sessionId: 'q' } },
  ],
  sessions: [
    { id: 's', vendor: 'antigravity', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 'q', vendor: 'antigravity', cwd: quiet, title: 'Quiet', createdAt: 2, view: 'chat', chatOnly: true },
  ],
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
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_ACP_OPEN_MS: '4000', OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
try {
  const page = await app.firstWindow()
  const box = page.locator('.composer textarea').first()
  const chatOf = () => page.locator('.chat-list').first().innerText()
  const send = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  await until(() => box.isEnabled(), 40_000)
  await send('hi')
  check('the agent answers', await until(async () => (await chatOf()).includes('Got it: hi')))
  for (const word of ['unknown', 'noise', 'twice', 'huge', 'abandon']) {
    await send(word)
    check(`${word}: the chat goes on after it`, await until(async () => (await chatOf()).includes('Seen: ' + word)), await chatOf())
    if (word === 'unknown') check('what it asked in a way the app does not know is said, and what it asked of the app itself is not', (await chatOf()).includes('(brand/ask), so it was not answered') && !(await chatOf()).includes('fs/read_text_file'), await chatOf())
  }
  await send('after')
  check('and still answers', await until(async () => (await chatOf()).includes('Got it: after')))

  // An agent that never ends its turn: stopping lets the person write again.
  await send('silent')
  check('a silent turn shows as working', await until(async () => (await page.locator('.composer-stop, [aria-label="Stop"]').count()) > 0))
  await box.press('Escape')
  await send('then')
  check('stopped, the chat is written to again', await until(async () => (await chatOf()).includes('Got it: then')), await chatOf())

  // An agent that does not answer its hello: the chat says so, and the other chat is not touched.
  await page.locator('.workbench', { hasText: 'Quiet' }).first().click()
  check('a hello left unanswered is said to be', await until(async () => (await page.locator('.composer-error').innerText()).includes('did not open a conversation')), (await page.locator('body').innerText()).slice(0, 1500))
  writeFileSync(answers, '')
  await page.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('and starting it again works', await until(() => box.isEnabled()))
  await page.locator('.workbench', { hasText: 'Main' }).first().click()
  await send('still here')
  check('the chat beside it is not touched', await until(async () => (await chatOf()).includes('Got it: still here')))
} finally {
  await closeApp(app)
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
