// The desktop command reads the conversation before opening the save dialog and never sends a turn.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
for (const vendor of ['claude', 'codex']) {
  const data = tempFolder('chat-export-')
  const claude = vendor === 'claude'
  const prefix = claude ? 'chat-export' : 'codex-export'
  const work = join(data, 'project')
  const config = join(data, 'config')
  const logs = claude ? join(config, 'projects', 'project') : join(config, 'sessions', '2026', '01', '02')
  mkdirSync(work)
  mkdirSync(logs, { recursive: true })
  const id = randomUUID()
  const file = join(logs, (claude ? '' : 'rollout-2026-01-02T12-00-00-') + id + '.jsonl')
  const saved = join(data, 'conversation.md')
  const script = join(data, 'stand-in.mjs')
  writeFileSync(script, `import { appendFileSync } from 'node:fs'
  if (process.argv.includes('--version')) { console.log('2.1.348'); process.exit(0) }
  if (process.argv.includes('auth')) { console.log('{"loggedIn":true}'); process.exit(0) }
  if (process.argv.includes('login')) { console.log('Logged in using a test account'); process.exit(0) }
  if (process.argv.includes('app-server')) process.exit(0)
  process.stdin.on('data', d => appendFileSync(${JSON.stringify(join(data, 'sent'))}, d))
  `)
  const mail = '[Oyakata: a message sent with oyakata session send from the shell session "Planning".]\n\nAny new filters?'
  const lines = claude ? [
    { type: 'user', uuid: 'one', message: { role: 'user', content: 'What changed in this release?' } },
    { type: 'user', uuid: 'mail', message: { role: 'user', content: mail } },
    { type: 'user', uuid: 'hidden', isMeta: true, message: { role: 'user', content: 'internal' } },
    { type: 'assistant', uuid: 'two', message: { role: 'assistant', content: [{ type: 'text', text: 'The release includes a new search filter.' }] } },
  ] : [
    { type: 'session_meta', payload: { id, cwd: work } },
    { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'internal' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'What changed in this release?' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: mail }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The release includes a new search filter.' }] } },
  ]
  writeFileSync(file, lines.map((line) => JSON.stringify(line) + '\n').join(''))
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
    workbenches: [{ id: 'wb', name: 'Workspace', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
    sessions: [{ id: 's', vendor, cwd: work, title: 'Release notes', createdAt: 1, view: 'chat', vendorSessionId: id }],
    settings: { trustedFolders: [work], commands: { [vendor]: `node '${script}'` } },
  }))
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', [claude ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME']: config },
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(15_000)
    await page.locator('.chat').getByText('The release includes a new search filter.').waitFor()
    const box = page.locator('.composer textarea')
    const pick = (path) => app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async (first, second) => {
        const options = second ?? first
        globalThis.picked = options.defaultPath
        return { canceled: !filePath, filePath }
      }
    }, path)
    await pick('')
    await box.fill('/exp')
    await box.press('End')
    const command = page.locator('.picker-label').getByText('/export', { exact: true })
    await command.waitFor()
    await captureWindow(app, join(shots, prefix + '-picker.png'))
    await command.click()
    await page.waitForFunction(async () => !document.body.innerText.includes('Reading the conversation') && !document.querySelector('.composer .picker'))
    assert.equal(await app.evaluate(() => globalThis.picked), 'conversation.md')
    assert.equal(await box.inputValue(), '/exp')
    assert.ok(!existsSync(saved))
    await pick(saved)
    await box.fill('/export')
    await box.press('End')
    await box.press('Enter')
    await page.getByText('Conversation saved.', { exact: true }).waitFor()
    assert.equal(await box.inputValue(), '')
    const text = readFileSync(saved, 'utf8')
    assert.equal(text, `## You\n\nWhat changed in this release?\n\n## Session — Planning\n\nAny new filters?\n\n## ${claude ? 'Claude Code' : 'Codex'}\n\nThe release includes a new search filter.\n`)
    await captureWindow(app, join(shots, prefix + '-saved.png'))
    const question = { id: 'scope', question: 'Which changes?' }
    const more = claude ? [
      { type: 'system', uuid: 'cmd', subtype: 'local_command', content: '<command-name>/recap</command-name>' },
      { type: 'assistant', uuid: 'ask', message: { content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [question] } }] } },
      { type: 'user', uuid: 'answer', message: { content: [{ type: 'tool_result', tool_use_id: 'q', content: 'User answered: "Which changes?"="Search". Internal details.' }] } },
    ] : [
      { type: 'response_item', payload: { type: 'function_call', name: 'request_user_input', call_id: 'q', arguments: JSON.stringify({ questions: [question] }) } },
      { type: 'response_item', payload: { type: 'function_call_output', call_id: 'q', output: JSON.stringify({ answers: { scope: { answers: ['Search'] } }, extra: 'internal' }) } },
    ]
    appendFileSync(file, more.map((line) => JSON.stringify(line) + '\n').join(''))
    await box.fill('/export')
    await box.press('End')
    await box.press('Enter')
    await page.waitForFunction(() => document.querySelector('.composer textarea').value === '')
    const updated = readFileSync(saved, 'utf8')
    assert.equal(updated, text + '\n' + (claude ? '## You\n\n/recap\n\n### AskUserQuestion' : '### request_user_input') + '\n\n**Question** Which changes?\n\n**You** Search\n')
    appendFileSync(file, '{"type":')
    await app.evaluate(() => { globalThis.picked = null })
    await box.fill('/export')
    await box.press('End')
    await box.press('Enter')
    await page.getByText('The conversation could not be read.', { exact: true }).waitFor()
    assert.equal(await app.evaluate(() => globalThis.picked), null)
    assert.equal(readFileSync(saved, 'utf8'), updated)
    assert.equal(await box.inputValue(), '/export')
    assert.ok(!existsSync(join(data, 'sent')) || !readFileSync(join(data, 'sent'), 'utf8').includes('/export'))
    console.log('PASS', vendor, 'pick, cancel, save, refuse an incomplete conversation and keep the draft')
  } finally {
    await closeApp(app)
  }
}
