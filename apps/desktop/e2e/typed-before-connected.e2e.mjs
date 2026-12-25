// End-to-end check of what is typed in a terminal on another machine right after the app was closed and
// opened again (an update), before the app has connected there: it reaches the shell that ran on, whole and
// in order. When connecting takes too long, none of it does, and a line says so. Hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/typed-before-connected.e2e.mjs
//
// On Windows it needs WSL, as wsl-terminal.e2e.mjs does (OYAKATA_E2E_WSL), and passes without it. On Linux
// and macOS the other machine is this one, reached over SSH (see unixThere.mjs), where connecting is held up.

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const there = unixThere({ terminal: true })
if (!there) process.exit(0)

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const folder = there.run('mktemp', '-d', `${there.home}/oyakata-early-XXXXXX`)
const held = join(data, 'held')
if (process.platform !== 'win32') {
  // `ssh` waits while the file is there: a connection that takes its time.
  const ssh = join(there.env.PATH.split(delimiter)[0], 'ssh')
  renameSync(ssh, `${ssh}-now`)
  writeFileSync(ssh, `#!/bin/sh\nwhile [ -e '${held}' ]; do sleep 0.2; done\nexec '${ssh}-now' "$@"\n`, { mode: 0o755 })
}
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
const line = (page) => page.locator('.keys-not-sent')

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
  await quit()

  if (process.platform !== 'win32') writeFileSync(held, '')
  page = await open()
  await type(page, 'echo $$ whole and in order > early.txt')
  await type(page, 'echo second > second.txt')
  if (process.platform !== 'win32') {
    await sleep(4000)
    check('nothing typed before it is connected has gone', file('early.txt') === '')
    rmSync(held)
  }
  check('once connected, all of it reaches the shell that ran on', await until(async () => file('early.txt') === `${pid} whole and in order` && file('second.txt') === 'second', 60_000), JSON.stringify([pid, file('early.txt'), file('second.txt'), await screen(page)]))
  check('and nothing says it was not sent', (await line(page).count()) === 0)
  await type(page, 'echo after > after.txt')
  check('what is typed next goes too', await until(async () => file('after.txt') === 'after'))
  await quit()

  if (process.platform !== 'win32') {
    writeFileSync(held, '')
    page = await open()
    await type(page, 'echo late > late.txt')
    check('when it takes too long, a line says it was not sent', await until(() => line(page).isVisible(), 45_000))
    mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
    await page.screenshot({ path: join(appDir, '../../.scratch/e2e/typed-before-connected.png'), timeout: 10_000 }).catch((err) => console.log('no picture: ' + err))
    rmSync(held)
    let there2 = false
    for (const end = Date.now() + 60_000; Date.now() < end && !there2; await sleep(1500)) {
      await type(page, 'echo $$ > now.txt')
      there2 = file('now.txt') === pid
    }
    check('once connected, the shell that ran on is there', there2, await screen(page))
    check('and none of what was let go of reached it', file('late.txt') === '' && !(await screen(page)).includes('late'), await screen(page))
    await line(page).getByRole('button', { name: 'Close' }).click()
    check('the line can be closed', (await line(page).count()) === 0)
  }
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  rmSync(held, { force: true })
  if (now) await now.page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  await sleep(2000)
  const host = existsSync(join(data, 'session-host.json')) ? JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid : 0
  for (const p of [...pids, host]) if (p && alive(p)) process.kill(p)
}
process.exit(failed ? 1 : 0)
