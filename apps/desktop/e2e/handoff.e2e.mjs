// End-to-end check of handing a conversation to another vendor, driving a
// build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No real agent is started: a Claude Code
// conversation file is written in a temporary CLAUDE_CONFIG_DIR, and both
// vendor commands are set to a stand-in for the source terminal and the new chat.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const ID = '6f1e2d3c-4b5a-4987-8765-0123456789ab'
const projectDir = join(claudeConfig, 'projects', 'e2e-project')
mkdirSync(projectDir, { recursive: true })
const transcript = join(projectDir, `${ID}.jsonl`)
const lines = [
  { type: 'user', uuid: 'h1', message: { role: 'user', content: 'Add a dark mode switch to the settings page' } },
  { type: 'assistant', uuid: 'h2', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'src/settings.tsx' } }] } },
  { type: 'user', uuid: 'h3', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'export function Settings() {}' }] } },
  { type: 'assistant', uuid: 'h4', message: { content: [{ type: 'text', text: 'I added the switch. The test for it still fails.' }] } },
  { type: 'user', uuid: 'h5', message: { role: 'user', content: 'Please fix that test next' } },
]
writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')

// The source draws a prompt. The destination writes down the prompt it receives over app-server.
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const who = process.argv[2]
const out = join(process.env.OYAKATA_E2E_OUT, who + '.txt')
if (process.argv.includes('app-server')) {
  const thread = '12345678-1111-4222-8333-0123456789ab'
  const reply = (value) => console.log(JSON.stringify(value))
  createInterface({ input: process.stdin }).on('line', (line) => {
    const request = JSON.parse(line)
    if (request.method === 'initialize') reply({ id: request.id, result: { userAgent: 'stand-in' } })
    else if (request.method === 'thread/start') reply({ id: request.id, result: { thread: { id: thread, cwd: request.params.cwd } } })
    else if (request.method === 'turn/start') {
      appendFileSync(out, request.params.input.map((input) => input.text ?? '').join(''))
      reply({ id: request.id, result: { turn: { id: 'turn', status: 'inProgress' } } })
      reply({ method: 'turn/completed', params: { threadId: thread, turn: { id: 'turn', status: 'completed' } } })
    }
  })
} else {
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n> ')
let buf = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  // A paste ends with its closing marker; Enter after it sends.
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0 && /\\r/.test(buf.slice(end))) {
    const text = buf.slice(0, end).replace('\\x1b[200~', '')
    appendFileSync(out, text)
    buf = ''
    process.stdout.write('\\r\\ngot ' + text.length + ' characters\\r\\n')
  }
})
}
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_claude', vendor: 'claude', cwd: repo, title: 'Dark mode', createdAt: 0, vendorSessionId: ID }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_claude' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${fake}' claude`, codex: `node '${fake}' codex` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('claude stand-in ready'), null, { timeout: 30_000 })
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Tab', exact: true })
  const handOff = menu.getByRole('menuitem', { name: 'Hand off to', exact: true })
  check('the tab’s menu groups hand-off into a single row', (await handOff.count()) === 1 &&
    (await menu.locator(':scope > .menu-list > .menu-item', { hasText: 'Hand off' }).count()) === 0)
  await handOff.hover()
  const sub = menu.getByRole('menu', { name: 'Hand off to', exact: true })
  await sub.waitFor()
  const choices = await sub.getByRole('menuitemradio').allInnerTexts()
  check('the hand-off submenu lists the other agents', choices.join(',') === 'Codex,Grok Build,Antigravity', choices.join(','))
  await shot('handoff-1-menu.png')
  await sub.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()

  await page.waitForFunction(() => document.querySelectorAll('.pane .tab').length === 2, null, { timeout: 10_000 })
  const tabs = await page.locator('.pane .tab').evaluateAll((els) => els.map((e) => e.dataset.vendor + (e.classList.contains('on') ? ' on' : '')))
  check('Codex opens in a tab after Claude Code, and no pane is split', (await page.locator('.pane').count()) === 1 && tabs.join(',') === 'claude,codex on', tabs.join(','))
  const title = await page.locator('.pane .tab.on .tab-title').innerText()
  check('its title says where it came from', title === 'Dark mode → Codex', title)

  const out = join(userData, 'codex.txt')
  const deadline = Date.now() + 30_000
  while (!existsSync(out) && Date.now() < deadline) await page.waitForTimeout(300)
  const got = existsSync(out) ? readFileSync(out, 'utf8') : ''
  check('Codex gets the brief as its first message, once ready', got.includes('started with Claude in this folder'), got.slice(0, 120))
  check('the brief has the first request and the latest one', got.includes('User: Add a dark mode switch to the settings page') && got.includes('User: Please fix that test next'))
  check('with the answer and the tool call in order', /User: Add a dark mode[\s\S]*\(Read: src\/settings\.tsx — done\)[\s\S]*Claude: I added the switch[\s\S]*Please fix that test next/.test(got))
  check('and where the full conversation is', got.includes(transcript))
  check('the brief is sent only once', got.split('started with Claude in').length === 2)
  check('Claude Code was not sent anything', !existsSync(join(userData, 'claude.txt')))
  await page.waitForTimeout(600)
  const sessions = saved().sessions
  check('the new session is saved as a chat in the same folder', sessions.length === 2 && sessions[1].vendor === 'codex' && sessions[1].cwd === repo && sessions[1].chatOnly === true)
  check('the source conversation file is untouched', readFileSync(transcript, 'utf8') === lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  await shot('handoff-2-tab.png')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
