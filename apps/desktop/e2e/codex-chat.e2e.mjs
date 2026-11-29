// End-to-end check of the chat view for Codex, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Codex command
// is set to a small stand-in (written below) that writes a conversation file
// the way Codex does, in a temporary CODEX_HOME, and answers what it receives
// in its terminal.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const codexHome = join(userData, 'codex-home')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const ID = '019a0000-1111-7222-8333-444455556666'
const day = join(codexHome, 'sessions', '2026', '01', '02')
mkdirSync(day, { recursive: true })
const file = join(day, `rollout-2026-01-02T03-04-05-${ID}.jsonl`)
// Another conversation in the same folder, which must not be shown.
writeFileSync(
  join(day, 'rollout-2026-01-02T03-00-00-019a0000-9999-7222-8333-444455556666.jsonl'),
  JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'another conversation' }] } }) + '\n',
)

const item = (payload) => ({ timestamp: '2026-01-02T03:04:05Z', type: 'response_item', payload })
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
const history = [
  { type: 'session_meta', payload: { id: ID, cwd: repo } },
  item({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<permissions instructions>secret</permissions instructions>' }] }),
  item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for the repo\n\n<INSTRUCTIONS>rules</INSTRUCTIONS>' }, { type: 'input_text', text: '<environment_context>\n  <cwd>/w</cwd>\n</environment_context>' }] }),
  item({ type: 'message', id: 'u1', role: 'user', content: [{ type: 'input_text', text: '<image name=[Image #1]>' }, { type: 'input_image', image_url: PNG }, { type: 'input_text', text: '</image>' }, { type: 'input_text', text: 'What does the docs folder hold?' }] }),
  item({ type: 'reasoning', id: 'r1', summary: [], encrypted_content: 'zzz' }),
  item({ type: 'function_call', name: 'shell_command', arguments: JSON.stringify({ command: 'ls docs', workdir: repo }), call_id: 'call_1' }),
  item({ type: 'function_call_output', call_id: 'call_1', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nrequirements.md\nroadmap.md' }),
  item({ type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: docs/roadmap.md\n@@\n-a\n+b\n*** End Patch', call_id: 'call_2' }),
  item({ type: 'custom_tool_call_output', call_id: 'call_2', output: 'Exit code: 1\nOutput:\npatch did not apply' }),
  item({ type: 'message', id: 'a1', role: 'assistant', content: [{ type: 'output_text', text: 'Two files:\n\n| File | What |\n|---|---|\n| requirements.md | The requirements |\n| roadmap.md | What is next |\n\nSee **roadmap.md**.' }] }),
  { type: 'event_msg', payload: { type: 'turn_aborted', turn_id: 't1', reason: 'interrupted' } },
]
writeFileSync(file, history.map((h) => JSON.stringify(h)).join('\n') + '\n')

// The stand-in agent. Bracketed paste on, as the Codex terminal app has it.
const fake = join(userData, 'fake-codex.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, readFileSync } from 'node:fs'
const file = process.env.OYAKATA_E2E_ROLLOUT
// The app's hook relay, from the -c options it starts Codex with; its address is in the script.
const relay = process.argv.slice(2).map((a) => /command='([^']+)'/.exec(a)?.[1]).find(Boolean)
const endpoint = relay ? /(http:\\/\\/127\\.0\\.0\\.1:[^"' ]+)/.exec(readFileSync(relay, 'utf8'))?.[1] : undefined
const hook = (name) =>
  endpoint && fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: '${ID}' }) }).catch(() => {})
process.stdout.write('\\x1b[?2004h' + 'stand-in codex ready\\r\\n')
let n = 0
let buf = ''
const line = (payload) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload })
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.search(/[\\r\\n]/)) >= 0) {
    const raw = buf.slice(0, i)
    buf = buf.slice(i + 1)
    const text = raw.replace(/\\x1b\\[20[01]~/g, '').trim()
    if (!text) continue
    n++
    // 'model <id>' is a whole turn as Codex records it: the turn's settings, its tokens, and the hooks around it.
    if (text.startsWith('model ')) {
      void hook('UserPromptSubmit')
      const turn = { type: 'turn_context', payload: { model: text.slice(6), effort: 'high', approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' } } }
      const tokens = { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: 64600 }, model_context_window: 258400 } } }
      appendFileSync(file, JSON.stringify(turn) + '\\n' + JSON.stringify(tokens) + '\\n')
      setTimeout(() => void hook('Stop'), 300)
    }
    appendFileSync(
      file,
      [
        line({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] }),
        line({ type: 'message', id: 'mu' + n, role: 'user', content: [{ type: 'input_text', text }] }),
        line({ type: 'message', id: 'ma' + n, role: 'assistant', content: [{ type: 'output_text', text: 'Codex echo: ' + text }] }),
      ].join('\\n') + '\\n',
    )
    process.stdout.write('got: ' + text + '\\r\\n')
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    // A conversation to resume, as after an app restart.
    sessions: [{ id: 's_codex', vendor: 'codex', cwd: repo, title: 'Docs', createdAt: 0, vendorSessionId: ID }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: `node '${fake}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome, OYAKATA_E2E_ROLLOUT: file },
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


// Terminal or chat is chosen from the tab's right-click menu.
const tabMenuItems = async () => {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  const items = await page.locator('.tab-menu .menu-item .mi-label').allInnerTexts()
  await page.keyboard.press('Escape')
  return items
}
const showAs = async (name) => {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitemradio', { name, exact: true }).click()
}

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in codex ready'), null, { timeout: 30_000 })
  check('a Codex tab offers Chat, Terminal and Rename on right-click', (await tabMenuItems()).join(',') === 'Chat,Terminal,Rename…,Close tab')
  check('the pane header has no Terminal | Chat switch', (await page.locator('.view-switch').count()) === 0)

  await showAs('Chat')
  const chat = page.locator('.chat')
  await chat.locator('.md table').waitFor({ timeout: 15_000 })
  const users = await chat.locator('.chat-user-text').allInnerTexts()
  check('only what the user wrote is shown as their message', users.join(' | ') === 'What does the docs folder hold?', users.join(' | '))
  check('the pasted image is shown', (await chat.locator('.chat-images img').count()) === 1)
  const all = await chat.innerText()
  check('instructions, the environment and other conversations are left out', !/AGENTS\.md|environment_context|permissions instructions|another conversation/.test(all))
  // The two calls between replies show as one row; it opens to list them.
  const run = chat.locator('.chat-tool-run')
  const runText = (await run.locator('summary').first().innerText()).replace(/\s+/g, ' ').trim()
  check('the calls between two replies are one row saying what they did', runText === '✕ Edited 1 file · Ran 1 command · 1 failed', runText)
  await run.locator('summary').first().click()
  const tools = run.locator('.tool-run-calls .chat-tool')
  const shell = (await tools.nth(0).locator('summary').innerText()).replace(/\s+/g, ' ')
  check('a shell call shows its command and that it finished', shell.includes('Shell ls docs') && (await tools.nth(0).getAttribute('class')).includes('done'), shell)
  const edit = (await tools.nth(1).locator('summary').innerText()).replace(/\s+/g, ' ')
  check('a patch shows its file, and a failed one is marked', edit.includes('Edit docs/roadmap.md') && (await tools.nth(1).getAttribute('class')).includes('error'), edit)
  check('the answer’s table is a real table', (await chat.locator('.md table td').count()) === 4)
  check('an interruption is noted', (await chat.locator('.chat-notice').innerText()).includes('Interrupted'))
  await shot('codex-chat-1-history.png')

  const box = chat.getByRole('textbox')
  await box.fill('Please summarize the roadmap')
  await box.press('Enter')
  await chat.getByText('Codex echo: Please summarize the roadmap').waitFor({ timeout: 15_000 })
  check('a message reaches Codex and its answer is shown', true)
  const after = await chat.locator('.chat-user-text').allInnerTexts()
  check('the sent message appears once', after.filter((t) => t === 'Please summarize the roadmap').length === 1, after.join(' | '))
  await shot('codex-chat-2-sent.png')

  await showAs('Terminal')
  const reached = await page
    .waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('got: Please summarize the roadmap'), null, { timeout: 5_000 })
    .then(() => true, () => false)
  check('the stand-in got it in its terminal', reached)

  // At the end of each turn the chips read Codex's model and context from its conversation file.
  await showAs('Chat')
  await box.fill('model gpt-test-1')
  await box.press('Enter')
  const contextChip = page.locator('.context-chip')
  check('the context Codex reports shows next to its chips', await contextChip.waitFor({ timeout: 10_000 }).then(async () => (await contextChip.innerText()).trim() === '25%', () => false))
  await box.fill('model gpt-test-2')
  await box.press('Enter')
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0].launch ?? {}
  const followed = await page
    .waitForFunction(() => document.querySelector('.model-chip')?.textContent?.startsWith('gpt-test-2'), null, { timeout: 10_000 })
    .then(() => true, () => false)
  check('a model changed in Codex moves its chip', followed, await page.locator('.model-chip').innerText())
  await page.waitForTimeout(800)
  check('and becomes the session’s launch option', saved().model === 'gpt-test-2', JSON.stringify(saved()))
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
