// End-to-end check of a Codex chat in WSL: a Codex chat whose folder is in a distribution of WSL
// (wsl://<name>/<path>) runs `codex app-server` there, in that folder, as the user there. It is
// asked about first, as a folder nobody trusted yet; trusted, what is sent reaches it and its
// answer shows, and nothing it is told holds a path of this computer. Then the app closes and,
// opened again, shows the conversation and goes on with it. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-codex-chat
//
// No real agent is started: `codex` there is a small stand-in (written below, run by the Node the
// app sends there) that answers the app-server's requests the way Codex does and writes its
// conversation file. There is no `codex` on this computer.
// On Windows it needs WSL, as wsl-terminal.e2e.mjs does (OYAKATA_E2E_WSL), and passes without it.
// On Linux and macOS the other machine is this one, reached over SSH (see unixThere.mjs).

import { _electron as electron } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const there = unixThere()
if (!there) process.exit(0)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const { home } = there
const folder = there.run('mktemp', '-d', `${home}/oyakata-check-XXXXXX`)
const place = there.place(folder)
// Its own each run: a run again on the same machine finds the conversation of the one before there.
const THREAD = randomUUID()

// The stand-in there, found on the PATH of a login shell (Ubuntu's profile adds ~/.local/bin).
// It runs on the Node the app sends with its host, as there is none of its own.
there.write(`${home}/.local/bin/codex`, `#!/bin/sh
for node in "$HOME"/.oyakata/host/*/node; do
  [ -x "$node" ] && exec "$node" "$HOME/.local/bin/fake-codex.mjs" "$@"
done
echo 'no Node there' >&2
exit 1
`)
// What it is sent goes to sent.log in its folder, and how it was started to started.log.
there.write(`${home}/.local/bin/fake-codex.mjs`, `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
appendFileSync('started.log', JSON.stringify(args) + '\\n')
if (!args.includes('app-server')) process.exit(2)
const threadId = '${THREAD}'
const dir = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions', '2026', '11', '30')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-11-30T09-00-00-' + threadId + '.jsonl')
const line = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
if (!existsSync(file)) line('session_meta', { id: threadId, cwd: process.cwd(), timestamp: new Date().toISOString() })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let turn = null
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync('sent.log', JSON.stringify(m) + '\\n')
    if (m.id === undefined || !m.method) continue
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: m.params.approvalPolicy ?? 'on-request' } })
    } else if (m.method === 'thread/read') {
      out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: turn ? 'active' : m.params.threadId === threadId ? 'idle' : 'notLoaded' } } } })
    } else if (m.method === 'turn/start') {
      turn = 'turn-' + randomUUID() + '-' + ++n
      const said = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      // Told to, it runs the \`oyakata\` command there as Codex runs a command: by a shell, a login one too.
      if (said === 'run oyakata') {
        const run = (shell, flags, line) => { const r = spawnSync(shell, [flags, line], { encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || '') + ' [' + r.status + ']' }
        writeFileSync('cli-plain.txt', run('sh', '-c', 'oyakata session list'))
        writeFileSync('cli-login.txt', run('bash', '-lc', 'oyakata session list'))
        writeFileSync('cli-login-var.txt', run('bash', '-lc', '"$OYAKATA_CLI_BIN/oyakata" session list'))
      }
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      line('event_msg', { type: 'task_started', turn_id: turn })
      line('response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text: said }] })
      const text = 'Got it: ' + said + ' | ' + process.cwd() + ' | ' + process.platform + ' | ' + (process.env.USER ?? '-')
      const item = 'msg_' + randomUUID() + '_' + n
      out({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId: item, delta: text } })
      line('response_item', { type: 'message', role: 'assistant', id: item, content: [{ type: 'output_text', text }] })
      line('event_msg', { type: 'task_complete', turn_id: turn })
      out({ method: 'turn/completed', params: { threadId, turn: { id: turn, status: 'completed', error: null } } })
      turn = null
    } else out({ id: m.id, result: {} })
  }
})
`)

const seed = (trustedFolders) => writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: place, title: 'Codex in WSL', createdAt: 1, view: 'chat', chatOnly: true, launch: { model: 'gpt-6.2-sol' } }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: 'codex' }, ...(trustedFolders ? { trustedFolders } : {}) },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const readThere = (name) => {
  try {
    return there.run('cat', `${folder}/${name}`)
  } catch {
    return ''
  }
}
const sent = () => readThere('sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))

const launch = () => {
  // This check asks about the folder itself: the blanket answer other checks give is taken away.
  const env = { ...process.env, ...there.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
  delete env.OYAKATA_TRUST_ALL_FOLDERS
  return electron.launch({ executablePath: electronPath, args: [appDir], env })
}

const answer = (said) => `Got it: ${said} | ${folder} | ${there.system} | `
seed()
let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 30_000 })
  const said = () => page.locator('.pane .chat').first().innerText()
  check('it shows as a chat', await until(() => page.locator('.pane .chat').count().then((n) => n > 0), 60_000))

  // A folder there nobody trusted: asked about here, and nothing started there meanwhile.
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('the folder there is asked about first', await until(() => card.isVisible(), 60_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(0, 400))
  check('the question names it', (await card.innerText()).includes(folder), await card.innerText())
  await page.waitForTimeout(1500)
  check('nothing is started there while it waits', readThere('started.log') === '', readThere('started.log'))
  await card.getByRole('button', { name: 'Trust this folder' }).click()

  const box = page.locator('.composer textarea')
  // The first time, Node and the host are sent there: some minutes on a slow network.
  check('trusted, it can be written to', await until(() => box.isEnabled(), 240_000))
  check('it runs app-server there', await until(() => readThere('started.log').split('\n').some((l) => l.includes('"app-server"')), 240_000), readThere('started.log'))
  // What is sent before it runs is given back, as for any chat starting: sent once its conversation is open.
  check('told there too to read a message sent while it works after its current step', readThere('started.log').includes('"app-server","-c","features.instant_interrupt=false"'), readThere('started.log'))
  check('its conversation opens', await until(() => sent().some((m) => m.method === 'thread/start'), 60_000), readThere('sent.log').slice(0, 600))
  // Which machine it works on, and its model by name: no list of this computer names the one there.
  const foot = page.locator('.pane .pane-foot')
  check('its foot names the machine there, and does not say Local', await until(async () => (await foot.locator('.loc-machine').innerText()) === there.name) && !/Local/.test(await foot.innerText()), await foot.innerText())
  check('and its model by name, not by its ID', await until(async () => /GPT-6\.2-Sol/.test(await foot.innerText())), await foot.innerText())
  await box.fill('hello there')
  await box.press('Enter')
  check('it runs there, in the folder, as the user, and answers', await until(async () => (await said()).includes(answer('hello there')) && !(await said()).includes(`${answer('hello there')}root`), 120_000), (await said().catch(() => '')).slice(-600))
  const opened = sent().find((m) => m.method === 'thread/start')
  check('as a new one, not a resume of one nobody made', !sent().some((m) => m.method === 'thread/resume'))
  check('its conversation is opened in the folder there', opened?.params?.cwd === folder, JSON.stringify(opened))
  // A small picture attached is sent there, and Codex is given the path it has there.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  await box.evaluate((el, data) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'dot.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, png)
  check('a picture is attached', await until(() => page.locator('.composer .attachment').count().then((n) => n === 1)))
  await box.fill('with a picture')
  await box.press('Enter')
  check('a message with a picture is answered', await until(async () => (await said()).includes(answer('with a picture')), 60_000), (await said().catch(() => '')).slice(-600))
  const given = sent().filter((m) => m.method === 'turn/start').at(-1)?.params?.input?.find((x) => x.type === 'localImage')?.path ?? ''
  check('the picture is given by the path it has there', given.startsWith('/') && /\/sessions\/s_codex\/attached-[0-9a-f]{8}\//.test(given), given || readThere('sent.log').slice(-600))
  check('and is there whole', given !== '' && there.run('sh', '-c', 'base64 < "$1" | tr -d "\\n"', 'sh', given) === png)
  const all = readThere('sent.log')
  // The `oyakata` command there, as Codex runs a command.
  await box.fill('run oyakata')
  await box.press('Enter')
  check('a command it runs there has the oyakata command', await until(() => readThere('cli-plain.txt') !== '', 60_000) && readThere('cli-plain.txt').includes('Codex in WSL') && readThere('cli-plain.txt').endsWith('[0]'), readThere('cli-plain.txt'))
  // The last it runs, and then its answer: closed before that, the app keeps no answer to this one.
  await until(async () => readThere('cli-login-var.txt') !== '' && (await said()).includes(answer('run oyakata')), 60_000)
  check('a login shell there finds it by its variable', readThere('cli-login-var.txt').includes('Codex in WSL') && readThere('cli-login-var.txt').endsWith('[0]'), readThere('cli-login-var.txt'))
  // Ubuntu's profile keeps what is first on PATH (some others set PATH anew, and only the variable's way finds it).
  check('and by its name in a login shell there', readThere('cli-login.txt').includes('Codex in WSL') && readThere('cli-login.txt').endsWith('[0]'), readThere('cli-login.txt'))
  check('nothing it is told holds a path of this computer', !/(^|[^A-Za-z])[A-Z]:(\\\\|\/)/.test(all) && !/(wsl|ssh):\/\//.test(all), all.slice(0, 600))

  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  const said2 = () => page.locator('.pane .chat').first().innerText()
  check('opened again, the conversation shows', await until(async () => (await said2()).includes(answer('hello there')), 120_000), (await said2().catch(() => '')).slice(-600))
  check('the folder trusted is not asked about again', !(await page.getByRole('alertdialog', { name: 'Trust this folder?' }).isVisible()))
  const box2 = page.locator('.composer textarea')
  check('it can be written to again', await until(() => box2.isEnabled(), 120_000))
  await box2.fill('once more')
  await box2.press('Enter')
  check('it goes on with the same conversation there', await until(async () => (await said2()).includes(answer('once more')), 120_000), (await said2().catch(() => '')).slice(-600))
  const later = sent().filter((m) => m.method === 'turn/start').at(-1)
  check('in the same thread', later?.params?.threadId === THREAD, JSON.stringify(later))
  check('nothing says Codex is not installed', !(await page.locator('body').innerText()).includes('is not installed'))
  check('the app closes by itself', await closeApp(app, 'second'))

  // Its files cannot be written there (a file is where their folder goes), as on a full disk.
  const sessionsThere = there.run('find', `${home}/.oyakata`, '-type', 'd', '-name', 's_codex').split('\n').map((path) => path.trim()).filter(Boolean)
  check('its files there are found', sessionsThere.length > 0)
  for (const at of sessionsThere) {
    there.run('rm', '-rf', '--', at)
    there.write(at, '')
  }
  there.run('rm', '-f', '--', `${folder}/cli-plain.txt`)
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  const said3 = () => page.locator('.pane .chat').first().innerText()
  const box3 = page.locator('.composer textarea')
  check('where its files cannot be put there, it can be written to all the same', await until(() => box3.isEnabled(), 120_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-400))
  await box3.fill('run oyakata')
  await box3.press('Enter')
  check('and it answers', await until(async () => (await said3()).split(answer('run oyakata')).length > 2, 120_000), (await said3().catch(() => '')).slice(-600))
  check('without the oyakata command', await until(() => readThere('cli-plain.txt') !== '', 60_000) && !readThere('cli-plain.txt').includes('Codex in WSL') && !readThere('cli-plain.txt').endsWith('[0]'), readThere('cli-plain.txt'))
} finally {
  check('the app closes by itself', await closeApp(app, 'third'))
  try {
    there.run('rm', '-rf', '--', folder)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
