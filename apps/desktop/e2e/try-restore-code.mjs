// A trial, not to be merged: the real Claude Code with a stand-in model; edits, the person's own changes, then Rewind to here.
import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { captureWindow } from './captureWindow.mjs'
import { tempFolder } from './testData.mjs'
import { standInModels } from './standInModels.mjs'
const out = resolve('shots'); mkdirSync(out, { recursive: true })
const appDir = resolve(import.meta.dirname, '..'), home = homedir()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let n = 0
const server = createServer((req, res) => { let raw = ''; req.on('data', d => raw += d).on('end', () => {
  if (!req.url.split('?')[0].endsWith('/v1/messages')) { res.statusCode = 404; return res.end('{}') }
  const body = JSON.parse(raw); const texts = m => typeof m.content === 'string' ? [m.content] : m.content.map(p => p.text ?? '')
  const at = body.messages.findLastIndex(m => m.role === 'user' && texts(m).some(t => t.startsWith('steps:')))
  const steps = at < 0 ? [] : JSON.parse(texts(body.messages[at]).find(t => t.startsWith('steps:')).slice(6))
  const done = body.messages.slice(at + 1).filter(m => m.role === 'assistant').length
  const step = body.tools?.length ? steps[done] : undefined
  const id = Date.now() + '_' + ++n
  const block = step ? { type: 'tool_use', id: 'toolu_' + id, name: step[0], input: {} } : { type: 'text', text: '' }
  if (step?.[0] === 'SLEEP') return setTimeout(() => res.destroy(), 60000).unref()
  if (!body.stream) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ id: 'msg_' + id, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })) }
  res.setHeader('content-type', 'text/event-stream')
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  send('message_start', { message: { id: 'msg_' + id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
  send('content_block_start', { index: 0, content_block: block })
  send('content_block_delta', { index: 0, delta: step ? { type: 'input_json_delta', partial_json: JSON.stringify(step[1]) } : { type: 'text_delta', text: 'Done.' } })
  send('content_block_stop', { index: 0 }); send('message_delta', { delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }); send('message_stop', {}); res.end()
}) })

await new Promise(r => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}`
delete process.env.CLAUDE_CONFIG_DIR
mkdirSync(join(home, '.claude'), { recursive: true })
writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } }))

const codexModels = createServer((req, res) => { let raw = ''; req.on('data', d => raw += d).on('end', () => {
  if (!req.url.split('?')[0].endsWith('/responses')) { res.statusCode = 404; return res.end('{}') }
  const body = JSON.parse(raw), items = body.input ?? []; const say = (o) => JSON.stringify(o)
  const at = items.findLastIndex((i) => i.role === 'user' && say(i.content).includes('steps:'))
  const steps = at < 0 ? [] : JSON.parse(items[at].content.map((c) => c.text ?? '').find((t) => t.includes('steps:')).split('steps:')[1])
  const outs = items.slice(at + 1).filter((i) => /_output$/.test(i.type ?? '')); if (outs.length) console.log('CODEX TOOL', say(outs.at(-1).output).slice(0, 400))
  const step = steps[outs.length], names = (body.tools ?? []).map((t) => t.name); const id = Date.now() + '_' + ++n
  const script = say(items).includes('tools.exec_command') || names.includes('exec')
  let item = { type: 'message', id: 'msg_' + id, role: 'assistant', content: [{ type: 'output_text', text: 'Done.', annotations: [] }] }
  if (step) {
    if (script) item = { type: 'custom_tool_call', id: 'ctc_' + id, call_id: 'call_' + id, name: 'exec', input: step[0] === 'patch' ? `text(JSON.stringify(await tools.apply_patch(${say(step[1])})))` : `text(JSON.stringify(await tools.exec_command(${say({ cmd: step[1] })})))` }
    else if (step[0] === 'patch' && names.includes('apply_patch')) item = { type: 'custom_tool_call', id: 'ctc_' + id, call_id: 'call_' + id, name: 'apply_patch', input: step[1] }
    else { const name = names.find((x) => /exec_command|shell_command/.test(x)); item = { type: 'function_call', id: 'fc_' + id, call_id: 'call_' + id, name, arguments: say(name === 'exec_command' ? { cmd: step[1] } : { command: step[1] }) } }
  }
  if (!codexModels.told) { codexModels.told = true; console.log('CODEX TOOLS', names.join(','), 'script', script) }
  res.setHeader('content-type', 'text/event-stream'); const send = (type, data) => res.write(`event: ${type}\ndata: ${say({ type, ...data })}\n\n`)
  const response = { id: 'resp_' + id, object: 'response', status: 'in_progress', output: [] }
  send('response.created', { response }); send('response.output_item.added', { output_index: 0, item }); send('response.output_item.done', { output_index: 0, item })
  send('response.completed', { response: { ...response, status: 'completed', output: [item], usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } } }); res.end()
}) })
await new Promise((r) => codexModels.listen(0, '127.0.0.1', r))
const codexUrl = `http://127.0.0.1:${codexModels.address().port}/v1`
mkdirSync(join(home, '.codex'), { recursive: true }); process.env.CODEX_HOME = join(home, '.codex')
const acp = join(home, 'acp.mjs')
writeFileSync(acp, `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n'); const sessionId = 'talk-1'; let rest = ''
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
process.stdin.setEncoding('utf8').on('data', (d) => { rest += d; for (let i; (i = rest.indexOf('\\n')) >= 0;) { const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1)
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'Talker', version: '0.1.0' }, agentCapabilities: {}, authMethods: [] } })
  else if (m.method === 'session/new') out({ id: m.id, result: { sessionId } })
  else if (m.method === 'session/prompt') { const f = join(process.cwd(), 'a.txt'), g = join(process.cwd(), 'new.txt')
    writeFileSync(f, 'a1 agent\\nMINE BEFORE\\n'); writeFileSync(g, 'new by agent\\n')
    update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit a.txt', kind: 'edit', status: 'completed', locations: [{ path: f }], content: [{ type: 'diff', path: f, oldText: 'a0\\nMINE BEFORE\\n', newText: 'a1 agent\\nMINE BEFORE\\n' }] })
    update({ sessionUpdate: 'tool_call', toolCallId: 't2', title: 'Write new.txt', kind: 'edit', status: 'completed', locations: [{ path: g }], content: [{ type: 'diff', path: g, oldText: null, newText: 'new by agent\\n' }] })
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } }); out({ id: m.id, result: { stopReason: 'end_turn' } }) }
  else if (m.id !== undefined && m.method) out({ id: m.id, result: {} }) } })
`)
for (const vendor of ['codex']) for (const kind of vendor === 'claude' ? ['stop'] : ['git', 'commit', 'nogit']) {
  const work = join(home, `my-app-${vendor}-${kind}`); mkdirSync(work)
  const f = (x) => join(work, x), put = (x, t) => writeFileSync(f(x), t), all = () => ['a.txt', 'b.txt', 'new.txt', 'bash.txt'].map((x) => x + '=' + (existsSync(f(x)) ? JSON.stringify(readFileSync(f(x), 'utf8')) : 'none')).join(' ')
  const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { cwd: work, encoding: 'utf8' })
  put('a.txt', 'a0\n'); put('b.txt', 'b0\n'); put('bash.txt', 'bash0\n')
  if (kind !== 'nogit') { g('init', '-q', '-b', 'main'); g('config', 'core.autocrlf', 'false'); g('config', 'user.name', 'T'); g('config', 'user.email', 't@example.com'); g('add', '.'); g('commit', '-qm', 'start') }
  put('a.txt', 'a0\nMINE BEFORE\n')
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [work.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }, [work]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }))
  writeFileSync(join(home, '.codex/config.toml'), `model_provider = "standin"\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${codexUrl}"\nwire_api = "responses"\nexperimental_bearer_token = "stand-in"\n[projects.'${work}']\ntrust_level = "trusted"\n`)
  const userData = tempFolder(), permission = { codex: 'full-access', claude: 'bypassPermissions' }[vendor]
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true,
    sessions: [{ id: 's_1', vendor, cwd: work, title: 'My app', createdAt: 1, view: 'chat', chatOnly: true, ...(permission ? { launch: { permission }, chosenPermission: permission } : {}) }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_1' } }], activeWorkbenchId: 'wb', settings: { trustedFolders: [work], defaultSessionView: 'chat', customAgents: [{ id: 'custom-talker', label: 'Talker', command: 'node --version', acp: `node '${acp}'` }] } }))
  const app = await electron.launch({ executablePath: electronPath, args: [appDir, '--no-sandbox'], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', DO_NOT_TRACK: '1' } })
  const say = (k, v) => console.log('RESULT', vendor, kind, k, typeof v === 'string' ? v.replace(/\s*\n\s*/g, ' / ') : JSON.stringify(v))
  try {
    const page = await app.firstWindow(); page.setDefaultTimeout(30000)
    const box = page.locator('.composer textarea'); await box.waitFor(); await sleep(4000)
    const shot = (name) => captureWindow(app, join(out, `${vendor}-${kind}-${name}.png`))
    const rest = async (n) => { await page.waitForFunction((n) => document.querySelectorAll('.chat-user').length >= n && !document.querySelector('.composer .stop') && !document.querySelector('.chat-streaming'), n, { timeout: 90000 }); await sleep(3000) }
    const send = async (steps) => { await box.fill('steps:' + JSON.stringify(steps)); await box.press('Enter') }
    const commit = 'git add -A; git commit -qm agent'
    if (vendor === 'claude') {
      await send([['Read', { file_path: f('a.txt') }], ['Edit', { file_path: f('a.txt'), old_string: 'a0', new_string: 'a1 agent' }], ['Write', { file_path: f('new.txt'), content: 'new by agent\n' }], ['SLEEP']])
      for (let i = 0; i < 60 && !existsSync(f('new.txt')); i++) await sleep(500)
      await sleep(2000); await page.locator('.composer .stop').click(); await rest(1)
    } else {
      const patch = `*** Begin Patch\n*** Update File: a.txt\n@@\n-a0\n+a1 agent\n*** Add File: new.txt\n+new by agent\n*** End Patch`
      await send([['patch', patch], ['cmd', 'echo changed > bash.txt'], ...(kind === 'commit' ? [['cmd', commit]] : [])]); await rest(1)
      if (vendor !== 'codex' && kind === 'commit') g('commit', '-qam', 'agent')
    }
    say('files', all()); say('chat', (await page.locator('.chat-list').innerText()).slice(0, 700)); await shot('chat')
    const m = page.locator('.chat-user').first(); await m.scrollIntoViewIfNeeded(); await m.hover()
    say('actions', await m.locator('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label'))))
    const back = m.getByRole('button', { name: 'Rewind to here' })
    if (await back.count()) { await back.click(); await page.locator('.chat-rewind-menu').waitFor(); await sleep(500); say('menu', await page.locator('.chat-rewind-menu').innerText()); await shot('menu'); await page.locator('.chat-rewind-menu [role=menuitem]').last().click() }
    const pencil = m.getByRole('button', { name: 'Edit message' })
    if (await pencil.count()) { await m.hover(); await pencil.click(); say('edit', await page.locator('.chat-edit').innerText()); await page.keyboard.press('Escape') }
    await page.locator('.pane-head').first().click({ position: { x: 5, y: 5 } }); await page.keyboard.press('Control+Shift+D'); await sleep(4000)
    const side = page.locator('.right-side'), scope = side.locator('select', { has: page.locator('option[value="unstaged"]') })
    say('changes', await side.innerText()); await shot('changes')
    if (await side.locator('option[value=":last-turn"]').count()) { await side.locator('select', { has: page.locator('option[value=":last-turn"]') }).selectOption(':last-turn'); await sleep(2000); say('last turn', await side.innerText()); say('last turn buttons', await side.locator('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') || b.innerText))); await shot('last-turn'); await side.locator('select', { has: page.locator('option[value=":last-turn"]') }).selectOption({ index: 0 }); await sleep(1500) }
    if (kind !== 'nogit') {
      await scope.selectOption('unstaged'); await sleep(2500); say('unstaged', await side.innerText())
      const d = side.getByRole('button', { name: 'Discard changes in a.txt' })
      if (await d.count()) { await d.click(); await sleep(2500); say('asked', await page.evaluate(() => globalThis.oyakataTestDialogs)); say('after discard', all()) }
      const c = side.locator('button', { hasText: 'agent' }).first(); if (kind === 'commit' && await c.count()) { await c.click(); await sleep(2000); say('commit', (await side.innerText()).slice(0, 900)); await shot('commit') }
    }
  } catch (e) { say('STOP', e.message.slice(0, 600)); const p = app.windows()[0]; if (p) { say('page', (await p.locator('body').innerText().catch(() => '')).slice(0, 1200)); await captureWindow(app, join(out, `${vendor}-${kind}-stop.png`)).catch(() => {}) } } finally { await app.close().catch(() => {}) }
}
server.close(); codexModels.close(); process.exit(0)
