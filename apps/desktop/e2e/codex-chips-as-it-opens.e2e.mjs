// End-to-end check that the chips under a Codex chat no model was chosen for name what its conversation
// runs with, before any new reply, and that its model menu lists what the Codex there offers: gone on with from its record, and taken up by the app that opens next
// while it runs on (an update). On this computer, and on another machine, which is reached only a while
// after the chat shows. Hidden like layout.e2e.mjs; no real agent is started: Codex is a stand-in.
//
//   pnpm build && node e2e/codex-chips-as-it-opens.e2e.mjs
//
// The other machine is as in waiting-far-restart.e2e.mjs: on Windows it needs WSL, and is left out without it.

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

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

const THREAD = '0a0b0c0d-1111-7222-8333-944455566693'
const RECORD = `sessions/2026/12/24/rollout-2026-12-24T09-00-00-${THREAD}.jsonl`
const line = (type, payload) => JSON.stringify({ timestamp: '2026-12-24T09:00:00.000Z', type, payload }) + '\n'
/** A conversation with one turn, run by another model than the default, only reading. */
const record = (cwd) => line('session_meta', { id: THREAD, cwd, timestamp: '2026-12-24T09:00:00.000Z' }) +
  line('event_msg', { type: 'task_started', turn_id: 'turn-1' }) +
  line('turn_context', { cwd, model: 'gpt-6-luna', effort: 'high', approval_policy: 'on-request', sandbox_policy: { type: 'read-only' } }) +
  line('response_item', { type: 'message', role: 'user', id: 'u-1', content: [{ type: 'input_text', text: 'hello' }] }) +
  line('response_item', { type: 'message', role: 'assistant', id: 'm-1', content: [{ type: 'output_text', text: 'Recorded answer' }] }) +
  line('event_msg', { type: 'task_complete', turn_id: 'turn-1' })
const model = (slug, name, priority) => ({ slug, display_name: name, visibility: 'list', priority, supported_reasoning_levels: [{ effort: 'medium' }, { effort: 'high' }], default_reasoning_level: 'medium', service_tiers: [] })
const standIn = `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: ${JSON.stringify([model('gpt-6-sol', 'GPT-6-Sol', 0), model('gpt-6-luna', 'GPT-6-Luna', 1)])} })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
process.stdin.on('end', () => process.exit(0))
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (process.env.OYAKATA_SESSION_ID) appendFileSync('asked.log', m.method + '\\n')
    if (m.id === undefined || !m.method) continue
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.180.0 (fixtures)' } })
    else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: m.params.cwd }, model: 'gpt-6-luna', reasoningEffort: 'high', sandbox: { type: 'readOnly' }, approvalPolicy: 'on-request' } })
    else if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: 'idle' } } } })
    else out({ id: m.id, result: {} })
  }
})
`

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
let port = 9900 + Math.floor(Math.random() * 400)

/** Goes through it in one place: `cwd` as the session names it, `asked` what the stand-in there was asked. */
async function goThrough(where, { data, cwd, command, extra, asked, clean }) {
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_codex', vendor: 'codex', vendorSessionId: THREAD, cwd, title: 'Codex chat', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_codex' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: command }, trustedFolders: [cwd] },
  }))
  const pids = []
  let now = null
  // Driven over its debugging port: the driver that starts an app ends what the app started with it.
  const open = async () => {
    const at = ++port
    const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${at}`], {
      env: { ...env, ...extra, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' }, stdio: 'ignore',
    })
    pids.push(proc.pid)
    let browser = null
    await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${at}`).catch(() => null)), 60_000)
    let page = null
    await until(() => !!(page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html'))), 30_000)
    now = { proc, browser, page }
    await page.waitForSelector('.composer textarea')
    return page
  }
  const quit = async () => {
    const { proc, browser, page } = now
    void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
    void browser.close().catch(() => {})
    if (!exited) throw new Error(`App ${proc.pid} did not quit`)
  }
  const chip = async (page, name) => (await page.locator(`.pane .${name}`).innerText({ timeout: 1000 }).catch(() => 'none')).replace(/\s+/g, ' ').trim()
  const count = (method) => asked().split('\n').filter((l) => l === method).length
  try {
    let page = await open()
    check(`${where}: the conversation is gone on with`, await until(() => count('thread/resume') === 1, 240_000), asked())
    check(`${where}: its model chip names the model it runs, not the default`, await until(async () => (await chip(page, 'model-chip')) === 'GPT-6-Luna · high'), await chip(page, 'model-chip'))
    check(`${where}: and its permission chip the one it runs in`, await until(async () => (await chip(page, 'permission-chip')) === 'Read only'), await chip(page, 'permission-chip'))

    // Its models are the ones Codex there lists: asked on a machine, they may come in while the menu is open.
    await page.locator('.pane .model-chip').click()
    const menu = page.locator('.options-menu').first()
    const listed = async () => (await menu.locator('.menu-item .mi-label').allInnerTexts()).filter((name) => /^GPT/.test(name)).join()
    check(`${where}: its model menu lists what Codex there offers`, await until(async () => (await listed()) === 'GPT-6-Sol,GPT-6-Luna'), await menu.innerText())
    await menu.locator('.menu-item', { hasText: 'Other model' }).first().click()
    const example = await page.locator('.menu-form input').getAttribute('placeholder')
    check(`${where}: and the example of an ID is one of them`, example === 'for example gpt-6-sol', String(example))
    await page.keyboard.press('Escape')
    await quit()

    page = await open()
    check(`${where}: the app that opens next takes it up`, await until(() => count('thread/read') > 0, 120_000), asked())
    check(`${where}: its model chip names the model still`, await until(async () => (await chip(page, 'model-chip')) === 'GPT-6-Luna · high', 30_000), await chip(page, 'model-chip'))
    check(`${where}: and its permission chip the one it runs in`, await until(async () => (await chip(page, 'permission-chip')) === 'Read only', 30_000), await chip(page, 'permission-chip'))
    check(`${where}: in the one Codex that ran on, asked for no turn`, count('thread/resume') === 1 && count('turn/start') === 0, asked())
  } catch (err) {
    check(`${where}: the check ran to its end`, false, String(err))
  } finally {
    mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
    if (failed) await now?.page?.screenshot({ path: join(appDir, '../../.scratch/e2e/codex-chips-as-it-opens.png'), timeout: 10_000 }).catch(() => {})
    await now?.page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    await sleep(2000)
    const host = existsSync(join(data, 'session-host.json')) ? JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid : 0
    clean?.()
    for (const pid of [...pids, host]) if (pid && alive(pid)) process.kill(pid)
  }
}

const data = tempFolder()
const work = join(data, 'work')
for (const dir of [work, dirname(join(data, 'codex-home', RECORD))]) mkdirSync(dir, { recursive: true })
writeFileSync(join(data, 'codex-home', RECORD), record(work))
writeFileSync(join(data, 'codex-stand-in.mjs'), standIn)
const quote = process.platform === 'win32' ? '"' : "'"
await goThrough('here', {
  data,
  cwd: work,
  command: `node ${quote}${join(data, 'codex-stand-in.mjs')}${quote}`,
  extra: { CODEX_HOME: join(data, 'codex-home'), CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
  asked: () => (existsSync(join(work, 'asked.log')) ? readFileSync(join(work, 'asked.log'), 'utf8') : ''),
})

const there = unixThere()
if (there) {
  const folder = there.run('mktemp', '-d', `${there.home}/oyakata-chips-XXXXXX`)
  there.write(`${there.home}/.codex/${RECORD}`, record(folder))
  there.write(`${there.home}/.local/bin/codex`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/chips-codex.mjs" "$@"
done
exit 1
`)
  there.write(`${there.home}/.local/bin/chips-codex.mjs`, standIn)
  await goThrough('on another machine', {
    data: tempFolder(),
    cwd: there.place(folder),
    command: 'codex',
    extra: there.env,
    asked: () => {
      try {
        return there.run('cat', `${folder}/asked.log`)
      } catch {
        return ''
      }
    },
    // What runs there goes on without the app, as it should: ended here. In WSL the numbers are not this computer's.
    clean: () => {
      const ran = there.run('ps', '-axo', 'pid=,command=').split('\n').filter((l) => l.includes(`${there.home}/`) && /chips-codex|\.oyakata/.test(l)).map((l) => l.trim().split(/\s+/)[0])
      if (ran.length) try { there.run('kill', ...ran) } catch { /* One ended with another. */ }
    },
  })
}
process.exit(failed ? 1 : 0)
