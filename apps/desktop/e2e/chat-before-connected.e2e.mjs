// End-to-end check of messages sent to a chat on another machine right after the app was opened again (an update),
// while that machine is still being connected to: they wait in the queue, go once each and in order when it is
// there, and are put back in the box when it is not in time, though not while one is being changed. Hidden like layout.e2e.mjs; no real agent is started.
//
//   pnpm build && node e2e/chat-before-connected.e2e.mjs
//
// On Linux and macOS, where connecting can be held up: the other machine is this one (see unixThere.mjs). On Windows
// it needs WSL (OYAKATA_E2E_WSL), where connecting takes the time it takes: only what arrives is looked at.

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const there = unixThere()
if (!there) process.exit(0)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const folder = there.run('mktemp', '-d', `${there.home}/oyakata-early-chat-XXXXXX`)
const held = join(data, 'held')
const cut = join(data, 'cut')
const holds = process.platform !== 'win32'
if (holds) {
  // `ssh` waits while the first file is there: a connection that takes its time. With the second, the machine is not reached.
  const ssh = join(there.env.PATH.split(delimiter)[0], 'ssh')
  renameSync(ssh, `${ssh}-now`)
  writeFileSync(ssh, `#!/bin/sh\nwhile [ -e '${held}' ]; do sleep 0.2; done\nif [ -e '${cut}' ]; then echo 'ssh: connect to host dev-box port 22: Connection timed out' >&2; exit 255; fi\nexec '${ssh}-now' "$@"\n`, { mode: 0o755 })
}

there.write(`${there.home}/.local/bin/claude`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/early-chat-claude.mjs" "$@"
done
exit 1
`)
// As Claude Code does, it takes what it is sent at once, and records it as it comes to read it: after the
// turn under way. "hold" is worked on until the file "go" is there. Its hooks tell its status.
there.write(`${there.home}/.local/bin/early-chat-claude.mjs`, `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-early-chat')
mkdirSync(dir, { recursive: true })
let n = 0
let last = null
const record = (o) => {
  const uuid = randomUUID().slice(0, 8) + '-0000-4000-8000-' + String(++n).padStart(12, '0')
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
const hook = async (name, extra = {}) => {
  const h = hooks[name]?.[0]?.hooks?.[0]
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(h?.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, name) => ((h.allowedEnvVars ?? []).includes(name) ? process.env[name] ?? '' : all))
  if (h?.url) await fetch(h.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const queue = []
let running = false
const run = async () => {
  if (running) return
  running = true
  while (queue.length) {
    const text = queue.shift()
    await hook('UserPromptSubmit', { prompt: text })
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })
    while (text === 'hold' && !existsSync('go')) await new Promise((r) => setTimeout(r, 100))
    const message = { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Answer to ' + text }], usage: { input_tokens: 2, output_tokens: 3 } }
    record({ type: 'assistant', message })
    out({ type: 'assistant', parent_tool_use_id: null, message })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    await hook('Stop')
  }
  running = false
}
let rest = ''
process.stdin.on('end', () => process.exit(0))
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const c = m.message.content
    const text = (typeof c === 'string' ? c : c.filter((x) => x.type === 'text').map((x) => x.text).join('')).replace(/<oyakata-note>[^]*<\\/oyakata-note>/, '').trim()
    appendFileSync('received.log', text + '\\n')
    queue.push(text)
    void run()
  }
})
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_far', vendor: 'claude', cwd: there.place(folder), title: 'Claude there', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_far' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [there.place(folder)] },
}))

/** The message box, and not the one a message in the queue is changed in. */
const BOX = '.composer textarea:not([aria-label="Edit queued message"])'
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve(fn()).catch(() => false)) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Driven over its debugging port: the driver that starts an app ends what the app started with it.
let port = 9900 + Math.floor(Math.random() * 400)
const pids = []
let now = null
const open = async () => {
  const at = ++port
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${at}`], {
    env: { ...env, ...there.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' }, stdio: 'ignore',
  })
  pids.push(proc.pid)
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${at}`).catch(() => null)), 60_000)
  let page = null
  await until(() => Promise.resolve(!!(page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')))), 30_000)
  now = { proc, browser, page }
  await page.waitForSelector(BOX)
  return page
}
const quit = async () => {
  const { proc, browser, page } = now
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => Promise.resolve(proc.exitCode !== null || proc.signalCode !== null))
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const received = () => {
  try {
    return there.run('cat', `${folder}/received.log`).split('\n').filter(Boolean)
  } catch {
    return []
  }
}
const send = async (page, text) => {
  const box = page.locator(BOX)
  await until(() => box.isEnabled(), 240_000)
  await box.fill(text)
  await box.press('Enter')
}
const cards = async (page) => (await page.locator('.chat-sent-card').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim())
const chat = (page) => page.locator('.chat-list').innerText()
const boxed = (page) => page.locator(BOX).inputValue()
const got = (...texts) => received().filter((l) => texts.includes(l)).join()

try {
  let page = await open()
  await send(page, 'first')
  check('the chat there answers', await until(async () => (await chat(page)).includes('Answer to first'), 240_000))
  await quit()

  if (holds) writeFileSync(held, '')
  page = await open()
  await send(page, 'one')
  await send(page, 'two')
  if (holds) {
    check('sent before it is connected, both wait in the queue', await until(async () => { const c = await cards(page); return c.length === 2 && c[0].startsWith('Queued one') && c[1].startsWith('Queued two') }), JSON.stringify([await cards(page), await boxed(page)]))
    await page.screenshot({ path: join(shots, 'chat-before-connected-queued.png'), timeout: 10_000 }).catch(() => {})
    const refused = page.locator('.composer-note', { hasText: 'The message could not be sent. Try again in a moment.' })
    check('and the box is empty, with nothing said to have failed', (await boxed(page)) === '' && !(await refused.count()))
    for (const command of ['/btw what is this?', '/cost']) {
      await send(page, command)
      check(`a command does not wait: it stays in the box, and is said to go in a moment (${command})`, await until(async () => (await refused.count()) === 1 && (await boxed(page)) === command && (await cards(page)).length === 2, 5000), JSON.stringify([await boxed(page), await cards(page)]))
    }
    await page.screenshot({ path: join(shots, 'chat-before-connected-command.png'), timeout: 10_000 }).catch(() => {})
    // A long text that is pasted is attached as a file. Where the box holds one, it is sent with it, or stays with it.
    await page.locator(BOX).evaluate((el, text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, 'A long line of notes.\n'.repeat(3000))
    const files = page.locator('.composer-attachments .attachment')
    await until(async () => (await files.count()) === 1)
    await page.locator(BOX).fill('see the notes')
    await page.locator(BOX).press('Enter')
    // What was said of the command is there until it is sent: looked at once that is over.
    await sleep(1500)
    check('one with a file does not wait either: it stays in the box with its file, and the same is said', await until(async () => (await refused.count()) === 1 && (await boxed(page)) === 'see the notes' && (await files.count()) === 1 && (await cards(page)).length === 2, 10_000), JSON.stringify([await boxed(page), await files.count(), await cards(page), await refused.count()]))
    await page.screenshot({ path: join(shots, 'chat-before-connected-file.png'), timeout: 10_000 }).catch(() => {})
    rmSync(held)
  }
  check('connected, both are answered', await until(async () => (await chat(page)).includes('Answer to two'), 90_000), JSON.stringify([received(), await cards(page), await boxed(page)]))
  check('and each went once, in order', got('one', 'two') === 'one,two', got('one', 'two'))
  check('with none left waiting', await until(async () => !(await cards(page)).length), JSON.stringify(await cards(page)))
  if (holds) {
    check('the one with a file did not go by itself, and is still in the box', !received().some((l) => l.includes('see the notes')) && (await boxed(page)) === 'see the notes' && (await page.locator('.composer-attachments .attachment').count()) === 1, JSON.stringify([received(), await boxed(page)]))
    await page.locator(BOX).press('Enter')
    check('sent again, it goes with its file, once', await until(async () => received().filter((l) => l.includes('see the notes')).length === 1 && !(await boxed(page)) && !(await page.locator('.composer-attachments .attachment').count()), 60_000), JSON.stringify([received(), await boxed(page)]))
    await until(async () => /Answer to [^]*see the notes/.test(await chat(page)))
  }

  await send(page, 'hold')
  await until(() => Promise.resolve(got('hold') === 'hold'))
  await quit()
  if (holds) writeFileSync(held, '')
  page = await open()
  await send(page, 'after hold')
  if (holds) {
    await until(async () => (await cards(page)).some((c) => c.startsWith('Queued after hold')))
    rmSync(held)
  }
  await sleep(8000)
  there.write(`${folder}/go`, '')
  check('sent while its agent works there, it is answered after that turn', await until(async () => /Answer to hold[^]*Answer to after hold/.test(await chat(page)), 90_000), JSON.stringify([received(), await cards(page), await boxed(page)]))
  check('and went once', got('after hold') === 'after hold', got('after hold'))
  await quit()

  if (holds) {
    writeFileSync(held, '')
    page = await open()
    await send(page, 'too early')
    await send(page, 'taken back')
    await until(async () => (await cards(page)).length === 2)
    await page.locator('.chat-sent-card', { hasText: 'taken back' }).getByRole('button', { name: 'Cancel queued message' }).click()
    check('one can be cancelled as any in the queue', await until(async () => (await cards(page)).length === 1), JSON.stringify(await cards(page)))
    await page.locator(BOX).fill('half written')
    await page.locator(BOX).blur()
    await page.locator('.chat-sent-card').getByRole('button', { name: 'Edit', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'Edit queued message' })
    await editor.fill('too early, changed')
    await sleep(33_000)
    const edited = async () => ((await editor.count()) ? await editor.inputValue() : null)
    check('not connected in time while it is being changed, what is typed there stays', (await edited()) === 'too early, changed' && (await boxed(page)) === 'half written', JSON.stringify([await edited(), await boxed(page)]))
    await page.screenshot({ path: join(shots, 'chat-before-connected-changed.png'), timeout: 10_000 }).catch(() => {})
    if (await editor.count()) await page.getByRole('button', { name: 'Save', exact: true }).click()
    check('saved, it is back in the box, before what was being written', await until(async () => (await boxed(page)) === 'too early, changed\n\nhalf written' && !(await cards(page)).length, 5000), JSON.stringify([await cards(page), await boxed(page)]))
    check('without taking the keyboard', !(await page.locator(BOX).evaluate((e) => e === document.activeElement)))
    await page.locator(BOX).fill('too early')
    rmSync(held)
    await until(async () => !(await page.locator('.sidebar .status', { hasText: 'Reconnecting…' }).count()), 60_000)
    await sleep(5000)
    check('and it does not go by itself', got('too early', 'taken back') === '', got('too early', 'taken back'))
    await page.locator(BOX).press('Enter')
    check('sent again by the person, it goes once', await until(async () => (await chat(page)).includes('Answer to too early'), 60_000) && got('too early') === 'too early', JSON.stringify([received(), await cards(page), await boxed(page)]))
    await quit()

    // The machine is down: as before, the chat says that its agent is not running, and offers to connect again.
    writeFileSync(held, '')
    writeFileSync(cut, '')
    page = await open()
    await send(page, 'while down')
    await until(async () => (await cards(page)).length === 1)
    await page.locator(BOX).fill('half written')
    rmSync(held)
    const box = page.locator(BOX)
    const restart = page.locator('.pane').getByRole('button', { name: 'Restart', exact: true }).locator('visible=true').first()
    check('not reached, the box is closed and Restart is offered', await until(async () => await box.isDisabled() && await restart.isVisible(), 60_000), JSON.stringify([await box.isDisabled(), await restart.count()]))
    check('with both the message and what was being written in the box', (await boxed(page)) === 'while down\n\nhalf written' && !(await cards(page)).length, JSON.stringify([await boxed(page), await cards(page)]))
    await page.screenshot({ path: join(shots, 'chat-before-connected-down.png'), timeout: 10_000 }).catch(() => {})
    // Restart pressed twice, the second time with a message waiting for the first.
    rmSync(cut)
    writeFileSync(held, '')
    await restart.click()
    await until(() => box.isEnabled(), 60_000)
    await box.fill('sent between')
    await box.press('Enter')
    await until(async () => (await cards(page)).length === 1)
    check('a message sent after Restart waits, and Restart can be pressed again', (await cards(page)).length === 1 && await restart.isVisible(), JSON.stringify([await cards(page), await restart.count()]))
    await restart.click()
    await sleep(2000)
    check('pressed again, it goes on waiting', (await cards(page)).length === 1 && (await boxed(page)) === '', JSON.stringify([await cards(page), await boxed(page)]))
    rmSync(held)
    check('and goes once connected, once', await until(async () => (await chat(page)).includes('Answer to sent between'), 60_000) && got('sent between') === 'sent between', JSON.stringify([received(), await cards(page), await boxed(page)]))
    await until(() => box.isEnabled(), 60_000)
    await box.fill('while down')
    await box.press('Enter')
    check('and once connected again it goes, once', await until(async () => (await chat(page)).includes('Answer to while down'), 60_000) && got('while down') === 'while down', JSON.stringify([received(), await cards(page), await boxed(page)]))
  }
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  rmSync(held, { force: true })
  rmSync(cut, { force: true })
  if (failed) await now?.page?.screenshot({ path: join(appDir, '../../.scratch/e2e/chat-before-connected.png'), timeout: 10_000 }).catch(() => {})
  if (now) await now.page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(2000)
  const host = existsSync(join(data, 'session-host.json')) ? JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid : 0
  // What runs on the other machine goes on without the app, as it should: ended here. In WSL the numbers are not this computer's.
  const ran = there.run('ps', '-axo', 'pid=,command=').split('\n').filter((l) => l.includes(`${there.home}/`) && /early-chat-claude|\.oyakata/.test(l)).map((l) => l.trim().split(/\s+/)[0])
  if (ran.length) try { there.run('kill', ...ran) } catch { /* One ended with another. */ }
  // What its conversation says was used would be counted by the checks that run there after this one.
  try { there.run('rm', '-rf', '--', `${there.home}/.claude/projects/e2e-early-chat`, folder) } catch { /* Left to the machine. */ }
  for (const p of [...pids, host]) if (p && alive(p)) process.kill(p)
}
process.exit(failed ? 1 : 0)
