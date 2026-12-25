// Opening an excerpt from History selects the message that produced it, even outside the
// initially loaded part and with a more recent match. All transcripts are generated here.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const executablePath = createRequire(join(appDir, 'package.json'))('electron')
const first = 'Use the winter map for the December edition.'
const second = 'Check the winter map again before printing.'
const latest = 'The print preview is ready.'
const query = 'winter map'

for (const vendor of ['claude', 'codex']) {
  const claude = vendor === 'claude'
  const language = claude ? 'en' : 'ja'
  const home = tempFolder('history-match-')
  const work = join(home, 'maps')
  const config = join(home, 'claude')
  const codex = join(home, 'codex')
  const folder = claude ? join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-')) : join(codex, 'sessions', '2026', '01', '02')
  mkdirSync(work)
  mkdirSync(folder, { recursive: true })
  const id = '019a0000-1111-7222-8333-444455557777'
  const file = join(folder, (claude ? '' : 'rollout-2026-01-02T00-00-00-') + id + '.jsonl')
  const rows = []
  const start = Date.now() - 3 * 86400000
  const push = (data, time = start) => rows.push(JSON.stringify({ timestamp: new Date(time).toISOString(), ...data }))
  if (!claude) push({ type: 'session_meta', payload: { id, cwd: work, source: 'cli', originator: 'codex-tui', timestamp: new Date(start).toISOString() } })
  const say = (role, text, time) => push(claude
    ? { type: role, uuid: 'm' + rows.length, sessionId: id, cwd: work, message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } }
    : { type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } }, time)
  say('user', 'Prepare the December edition.')
  say('assistant', 'Which illustration should it use?')
  say('user', first)
  say('assistant', 'I will keep the caption below the picture.')
  const output = 'Generated drawing data. '.repeat(8000)
  for (let i = 0; i < 55; i++) {
    push(claude
      ? { type: 'user', uuid: 'r' + i, sessionId: id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool' + i, content: output }] } }
      : { type: 'response_item', payload: { type: 'function_call_output', call_id: 'tool' + i, output } })
  }
  push(claude ? { type: 'system', subtype: 'compact_boundary', uuid: 'b', sessionId: id, compactMetadata: { trigger: 'auto', preTokens: 120000 } }
    : { type: 'compacted', payload: { message: 'The page is in progress.', replacement_history: [] } })
  say('user', second, Date.now())
  say('assistant', 'The margins look good.', Date.now())
  say('user', 'Show the preview.', Date.now())
  say('assistant', latest, Date.now())
  writeFileSync(file, rows.join('\n') + '\n')
  const script = join(home, 'stand-in.mjs')
  writeFileSync(script, "if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }\nprocess.stdin.resume()")
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'w',
    workbenches: [{ id: 'w', name: 'Design', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
    sessions: [{ id: 's', vendor, cwd: work, title: 'December edition', createdAt: start, view: 'chat', chatOnly: claude, vendorSessionId: id, launch: { permission: 'default' }, chosenPermission: 'default' }],
    settings: { commands: { [vendor]: 'node "' + script + '"' } },
  }))
  const app = await electron.launch({ executablePath, args: [appDir], env: {
    ...process.env, OYAKATA_HIDDEN: '1', DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: language, OYAKATA_USER_DATA: home,
    OYAKATA_SESSION_ID: '', OYAKATA_CLI_URL: '', CLAUDE_CONFIG_DIR: config, CODEX_HOME: codex, GROK_HOME: join(home, 'grok'), OYAKATA_ANTIGRAVITY_HOME: join(home, 'agy'),
  } })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    const chat = page.locator('.pane .chat')
    const draft = chat.locator('.composer textarea').first()
    const current = chat.locator('[data-chat-find-current]')
    const find = chat.locator('.terminal-search input')
    const end = chat.locator('.chat-list').getByText(latest, { exact: true }).first()
    await end.waitFor()
    await draft.fill('Keep this draft')
    await page.locator('.side-toggle').click()
    const side = page.locator('.right-side')
    await side.getByRole('tab', { name: claude ? 'History' : '履歴' }).click()
    await side.locator('.history-search').fill(query)
    const excerpt = side.getByRole('link').filter({ hasText: first })
    await excerpt.waitFor()
    await side.locator('.history-head').first().click()
    await side.locator('.history-details .primary').click()
    await end.waitFor()
    assert.equal(await find.count(), 0)
    const matched = await page.evaluate(async ([word, agent, session]) => {
      const { matches } = await window.oyakata.searchPastConversations(word, [agent])
      const line = matches[0]
      const selected = await window.oyakata.findInChat('history', agent, session, word, line)
      const all = await window.oyakata.findInChat('history', agent, session, word, [[0, null]])
      return { line: Object.keys(line), at: line.at, length: line.length, size: line.size, selected, all }
    }, [query, vendor, id])
    console.log('History line and chat matches', JSON.stringify(matched))
    assert.equal(matched.selected?.hits[0]?.id, matched.all.hits[0].id)
    if (claude) await excerpt.click()
    else await excerpt.press('Enter')
    await current.filter({ hasText: first }).waitFor()
    await chat.locator('.ts-count').getByText('1 / 2', { exact: true }).waitFor()
    assert.equal(await find.inputValue(), query)
    assert.equal(await draft.inputValue(), 'Keep this draft')
    await captureWindow(app, join(shots, 'history-match-' + language + '.png'))
    await find.press('Enter')
    await current.filter({ hasText: second }).waitFor()
    await find.press('Escape')
    await excerpt.click()
    await current.filter({ hasText: first }).waitFor()
    await find.press('Escape')
    // A shorter file still contains the word, but the old result must not target a different message.
    writeFileSync(file, rows.slice(-4).join('\n') + '\n')
    await excerpt.click()
    await find.waitFor()
    await end.waitFor()
    assert.equal(await find.inputValue(), query)
    assert.equal(await current.count(), 0)
    console.log('PASS', vendor, 'open excerpt, step, return and handle a shortened transcript')
  } catch (e) {
    await captureWindow(app, join(shots, 'history-match-failed-' + language + '.png'))
    throw e
  } finally { await app.close() }
}
console.log('all passed')
