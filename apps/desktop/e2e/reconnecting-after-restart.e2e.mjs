// End-to-end check that a terminal on another machine from before the app was closed says that it is being
// reconnected, when that takes more than a moment: in the terminal, on its tab and in the sidebar. Where it
// is connected in a moment nothing is said, and nothing is left of it afterwards: where it cannot be connected
// the terminal says why. What the shell there printed is kept once however often the app is opened, and
// still once after that shell has ended. Hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/reconnecting-after-restart.e2e.mjs
//
// On Linux and macOS, where connecting can be held up: the other machine is this one (see unixThere.mjs).

import headless from '@xterm/headless'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

if (process.platform === 'win32') {
  console.log('skipped: it needs Linux or macOS')
  process.exit(0)
}
const there = unixThere({ terminal: true })
if (!there) process.exit(0)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const folder = there.run('mktemp', '-d', `${there.home}/oyakata-early-XXXXXX`)
const held = join(data, 'held')
const refused = join(data, 'refused')
// `ssh` waits while the one file is there: a connection that takes its time. With the other it then fails.
const ssh = join(there.env.PATH.split(delimiter)[0], 'ssh')
renameSync(ssh, `${ssh}-now`)
writeFileSync(ssh, `#!/bin/sh\nwhile [ -e '${held}' ]; do sleep 0.2; done\n[ -e '${refused}' ] && { echo 'ssh: no route to that machine' >&2; exit 255; }\nexec '${ssh}-now' "$@"\n`, { mode: 0o755 })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_far', vendor: 'shell', cwd: there.place(folder), title: 'Shell there', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_far' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [there.place(folder)] },
}))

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
  await page.waitForSelector('.pane .xterm-helper-textarea', { state: 'attached' })
  return page
}
const quit = async () => {
  const { proc, browser, page } = now
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => Promise.resolve(proc.exitCode !== null || proc.signalCode !== null))
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const type = async (page, text) => {
  await page.locator('.pane .xterm-helper-textarea').focus()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
const file = (name) => {
  try {
    return there.run('cat', `${folder}/${name}`)
  } catch {
    return ''
  }
}
const screen = (page) => page.locator('.pane .xterm-rows').innerText()
const marks = async (page) => ({ screen: (await screen(page)).includes('Reconnecting…'), tab: await page.locator('.pane .tab .tab-status[title="Reconnecting…"]').count(), sidebar: await page.locator('.sidebar .status', { hasText: 'Reconnecting…' }).count() })
const NONE = JSON.stringify({ screen: false, tab: 0, sidebar: 0 })
const MARK = 'printed-there'
/** How many lines of what is kept for the next start are the mark alone, as a terminal shows them. */
const kept = async () => {
  const saved = JSON.parse(readFileSync(join(data, 'terminal-history', 's_far.json'), 'utf8'))
  const term = new headless.Terminal({ cols: saved.size?.cols ?? 80, rows: saved.size?.rows ?? 24, scrollback: 10_000, allowProposedApi: true })
  await new Promise((done) => term.write(saved.text, done))
  const buffer = term.buffer.active
  return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true).trimEnd()).filter((line) => line === MARK).length
}
const keptOnce = async (name) => {
  const times = await kept().catch((err) => String(err))
  check(name, times === 1, `${times} times`)
}

try {
  let page = await open()
  let pid = ''
  // The first time, Node and the host are sent there: some minutes on a slow network.
  for (const end = Date.now() + 240_000; Date.now() < end && !pid; await sleep(1500)) {
    if (!(await screen(page)).includes('$')) continue
    await type(page, 'echo $$ > first.txt')
    await until(async () => !!(pid = file('first.txt')), 5000)
  }
  check('a shell runs there', !!pid, await screen(page))
  await type(page, `echo ${MARK}`)
  check('it prints a line', await until(async () => (await screen(page)).split(MARK).length > 2), await screen(page))
  check('nothing says so once it is connected', JSON.stringify(await marks(page)) === NONE, JSON.stringify(await marks(page)))
  await quit()
  await keptOnce('what it printed is kept once')

  writeFileSync(held, '')
  page = await open()
  check('held up, the terminal, its tab and the sidebar say that it is reconnecting', await until(async () => JSON.stringify(await marks(page)) === JSON.stringify({ screen: true, tab: 1, sidebar: 1 })), JSON.stringify(await marks(page)))
  mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
  await page.screenshot({ path: join(appDir, '../../.scratch/e2e/reconnecting-after-restart.png'), timeout: 10_000 }).catch((err) => console.log('no picture: ' + err))
  rmSync(held)
  check('connected, none of them do', await until(async () => (await screen(page)).includes('first.txt') && JSON.stringify(await marks(page)) === NONE, 60_000), JSON.stringify([await marks(page), await screen(page)]))
  await type(page, 'echo $$ > now.txt')
  check('and the shell that ran on is there', await until(async () => file('now.txt') === pid))
  await quit()
  await keptOnce('opened again, it is kept once still')

  page = await open()
  const seen = []
  const from = Date.now()
  for (const end = Date.now() + 60_000; Date.now() < end && !(await screen(page)).includes('now.txt'); await sleep(50)) {
    const now = JSON.stringify(await marks(page))
    // A busy machine can take longer than that to connect: then it is said.
    if (Date.now() - from < 1500) seen.push(now)
  }
  check('in the first moments nothing is said', seen.every((s) => s === NONE), seen.find((s) => s !== NONE))
  await quit()
  await keptOnce('opened once more, it is kept once still')

  // The shell there ends: what it printed is from before the one started next.
  page = await open()
  await until(async () => (await screen(page)).includes('now.txt'), 60_000)
  await type(page, 'exit')
  await until(async () => (await page.locator('.sidebar .status', { hasText: 'Exited' }).count()) === 1)
  await quit()
  page = await open()
  let next = ''
  for (const end = Date.now() + 60_000; Date.now() < end && !next; await sleep(1500)) {
    await type(page, 'echo $$ > next.txt')
    await until(async () => !!(next = file('next.txt')), 5000)
  }
  check('a new shell starts in its place', !!next && next !== pid, await screen(page))
  await quit()
  await keptOnce('what the shell that ended printed is kept once')

  writeFileSync(held, '')
  writeFileSync(refused, '')
  page = await open()
  await until(async () => (await marks(page)).screen)
  await sleep(1000)
  check('held up again, it says so', (await marks(page)).screen, await screen(page))
  rmSync(held)
  // Across the width of the terminal, words may be broken over two lines.
  const says = async (words) => (await screen(page)).replace(/\s+/g, '').includes(words.replace(/\s+/g, ''))
  check('not connected in the end, the terminal says why, and no longer that it is reconnecting', await until(async () => (await says('Could not start:')) && (await says('To try again, press Restart above.')) && JSON.stringify(await marks(page)) === NONE, 90_000), JSON.stringify([await marks(page), await screen(page)]))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  rmSync(held, { force: true })
  rmSync(refused, { force: true })
  if (now) await now.page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(2000)
  const host = existsSync(join(data, 'session-host.json')) ? JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid : 0
  for (const p of [...pids, host]) if (p && alive(p)) process.kill(p)
}
process.exit(failed ? 1 : 0)
