// End-to-end check that Antigravity's usage is asked of a chat of it that is open and at rest, not of
// its CLI started anew, with nothing of it shown in the chat; and that the CLI is asked when the
// chat's words are not understood. Drives a build of the app with Playwright, hidden like
// layout.e2e.mjs.
//
// No real agent is started: the Antigravity command is set to a small stand-in (written below) that
// speaks ACP the way `agy acp` does, takes `/usage` there as 1.5.31 does, and answers `agy -p /usage`.
//
//   pnpm build && pnpm e2e usage-in-chat

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const agyHome = join(userData, 'agy-home')
mkdirSync(agyHome)
writeFileSync(join(agyHome, 'antigravity-oauth-token'), '')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const promptLog = join(userData, 'prompts.log')
/** The chat's own name for its conversation: a UUID, as the real one gives. Another shape is not kept. */
const SESSION = '0a0b0c0d-3333-7333-8444-955566677788'
/** While it is there, the chat's answer names a limit the app does not know. */
const reworded = join(userData, 'reworded')

const fake = join(userData, 'fake-agy.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, existsSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
if (args[0] === '--version') console.log('agy 1.5.31')
else if (args[0] === '-p') console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.23 }] }] } } }))
else if (args[0] === 'acp') {
  const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
  const update = (u) => out({ method: 'session/update', params: { sessionId: ${JSON.stringify(SESSION)}, update: u } })
  const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  // One prompt at a time, in the order they come, as the real one answers them.
  let turn = Promise.resolve()
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
      else if (m.method === 'session/new') {
        out({ id: m.id, result: { sessionId: ${JSON.stringify(SESSION)} } })
        update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'usage', description: 'Show session token usage and account quota' }] })
      } else if (m.method === 'session/prompt') {
        // Only the first block is what was typed: a note Oyakata adds to a first message comes after it.
        const text = (m.params.prompt[0]?.text ?? '')
        appendFileSync(${JSON.stringify(promptLog)}, text + '\\n')
        turn = turn.then(async () => {
          if (text === '/usage') {
            await new Promise((r) => setTimeout(r, 1500))
            say('### Session\\n- Context: 10920 / 1048576 tokens (1%)\\n\\n### Quota\\n- **Gemini Models**\\n')
            say(existsSync(${JSON.stringify(reworded)}) ? '  - Monthly Limit Remaining: 50%' : '  - Weekly Limit Remaining: 58% (resets 2099-12-23 16:02 JST)')
          } else say('Got it: ' + text + '.')
          out({ id: m.id, result: { stopReason: 'end_turn' } })
        })
      } else if (m.id !== undefined) out({ id: m.id, result: {} })
    }
  })
}
`,
)
const command = `node "${fake}"`
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_agy', vendor: 'antigravity', cwd: work, title: 'Antigravity chat', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_agy' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { antigravity: command } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20000) => {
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
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [])
/** What the CLI was started for, its chat and the list of its models apart. */
const asked = () => lines(argsLog).map((l) => JSON.parse(l)).filter((a) => a[0] === '--version' || a[0] === '-p').map((a) => a.slice(0, 2).join(' '))
const prompts = () => lines(promptLog)

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_ANTIGRAVITY_HOME: agyHome, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  const box = page.locator('.composer textarea')
  const list = page.locator('.chat-list')
  const bar = page.locator('.usage-vendor[data-vendor="antigravity"]')
  const says = async (part) => ((await bar.first().textContent().catch(() => '')) ?? '').includes(part)
  /** The bar's own reading, some minutes after the one before. */
  const readLater = async () => {
    await app.evaluate(() => {
      const now = Date.now.bind(Date)
      Date.now = () => now() + 20 * 60_000
    })
    await page.evaluate((antigravity) => window.oyakata.readUsage({ antigravity }, false, true), command)
  }

  await box.fill('hello')
  await box.press('Enter')
  check('the chat answers', await until(async () => (await list.innerText()).includes('Got it: hello.')))
  // The app asks as it opens, when the chat may not be open yet: what that started is let end first.
  await until(() => says('%'), 15000)
  await page.waitForTimeout(1000)
  const started = asked().length
  const before = prompts().filter((p) => p === '/usage').length

  await readLater()
  check('its usage is asked of the open chat', await until(() => prompts().filter((p) => p === '/usage').length === before + 1), prompts().join(' | '))
  // Sent while the agent answers the app: it waits that moment, and is answered.
  await box.fill('meanwhile')
  await box.press('Enter')
  check('what the chat says is on the bar', await until(() => says('42%')), await bar.first().textContent().catch(() => 'no bar'))
  check('a message sent meanwhile is answered after it', await until(async () => (await list.innerText()).includes('Got it: meanwhile.')) && prompts().at(-1) === 'meanwhile', prompts().join(' | '))
  check('and no CLI is started for it', asked().length === started, asked().join(' | '))
  const text = await list.innerText()
  check('nothing of it shows in the chat', !/usage|Quota|Weekly|58%/i.test(text), text)
  check('nor is the chat at work', await until(async () => (await page.locator('.composer .stop').count()) === 0))

  // The chat's words say something else than the app knows: the CLI's own report is read.
  writeFileSync(reworded, '')
  await readLater()
  check("when the chat's words are not understood, the CLI is asked", await until(() => asked().slice(started).includes('-p /usage'), 40000), asked().join(' | '))
  check('and its reading is on the bar', await until(() => says('77%')), await bar.first().textContent().catch(() => 'no bar'))
  check('with nothing of either in the chat', (await list.innerText()) === text, await list.innerText())
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
