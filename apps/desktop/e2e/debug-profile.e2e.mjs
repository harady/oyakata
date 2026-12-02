// End-to-end check of `oyakata debug profile`: asked from a session, the app measures for a while
// and keeps, in its logs folder, where its time went (CPU by function, for the main process and the
// window), what files the main process read, and the messages between the window and the main
// process; it answers at once, and takes one at a time. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/debug-profile.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The session is a plain shell; the command is sent to the app
// as the `oyakata` command sends it, from the session's own address.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('profile-')
const work = join(userData, 'work')
const printCliUrl = process.platform === 'win32' ? 'Write-Output ("URL=" + $env:OYAKATA_CLI_URL + "=END")' : 'echo "URL=$OYAKATA_CLI_URL=END"'

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_cli', vendor: 'shell', cwd: userData, title: 'Shell', createdAt: Date.now() }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_cli' } }],
    activeWorkbenchId: 'wb_main',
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const page = await app.firstWindow()
const terminalText = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
const waitForText = (pattern, timeout = 20_000) =>
  page
    .waitForFunction((source) => new RegExp(source).test(document.querySelector('.pane .xterm-rows')?.textContent ?? ''), pattern.source, { timeout })
    .then(() => true, () => false)

try {
  await page.waitForSelector('.pane .xterm-rows')
  await waitForText(/>\s*$|\$\s*$/)
  await page.locator('.pane .xterm').click()
  await page.keyboard.type(printCliUrl)
  await page.keyboard.press('Enter')
  await waitForText(/URL=http\S+=END/)
  const cliUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  const oyakata = (...args) =>
    fetch(cliUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_cli', args }) }).then((r) => r.json())

  const wrong = await oyakata('debug', 'profile', '--seconds', '1')
  check('a time out of range is explained', wrong.ok === false && /--seconds/.test(wrong.message), JSON.stringify(wrong))

  const asked = Date.now()
  const started = await oyakata('debug', 'profile', '--seconds', '6')
  check('it answers at once, saying where the result will be', started.ok === true && Date.now() - asked < 3000 && /summary\.txt/.test(started.message), JSON.stringify(started))
  const again = await oyakata('debug', 'profile')
  check('one at a time', again.ok === false && /already/.test(again.message), JSON.stringify(again))

  // Things to count meanwhile: the shell's lines, and a file the main process reads (as the app's
  // own code reads files: through the same module).
  await page.locator('.pane .xterm').click()
  await page.keyboard.type('echo measured')
  await page.keyboard.press('Enter')
  const marked = join(userData, 'read-me.txt')
  writeFileSync(marked, 'x'.repeat(5000))
  await app.evaluate((_, file) => {
    const fs = process.getBuiltinModule('node:fs')
    for (let i = 0; i < 3; i++) fs.readFileSync(file)
  }, marked)
  // Measuring changes nothing of how a file is read: a stream read a while after it is made still has all of it.
  const streamed = await app.evaluate(
    (_, file) =>
      new Promise((resolve) => {
        const stream = process.getBuiltinModule('node:fs').createReadStream(file)
        setTimeout(() => {
          let n = 0
          stream.on('data', (chunk) => (n += chunk.length))
          stream.on('end', () => resolve(n))
          stream.on('error', () => resolve(-1))
        }, 500)
      }),
    marked,
  )
  check('a stream read late still has all of its file while measuring', streamed === 5000, String(streamed))
  // Read through an opened file (as conversations are read), counted too.
  const handled = join(userData, 'read-by-handle.txt')
  writeFileSync(handled, 'y'.repeat(8192))
  await app.evaluate(async (_, file) => {
    const handle = await process.getBuiltinModule('node:fs').promises.open(file, 'r')
    try {
      await handle.read(Buffer.alloc(8192), 0, 8192, 0)
    } finally {
      await handle.close()
    }
  }, handled)

  const logs = join(userData, 'logs')
  const folder = () => readdirSync(logs).find((name) => name.startsWith('profile-'))
  const summaryOf = () => (folder() ? join(logs, folder(), 'summary.txt') : '')
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !(summaryOf() && existsSync(summaryOf()))) await page.waitForTimeout(500)
  check('the result is kept in the logs folder', !!summaryOf() && existsSync(summaryOf()), folder() ?? 'no folder')
  const summary = summaryOf() && existsSync(summaryOf()) ? readFileSync(summaryOf(), 'utf8') : ''
  const section = (title) => summary.split('\n== ').find((s) => s.startsWith(title)) ?? ''
  check('with the main process\'s CPU by function', /\d+\.\d\d s/.test(section('Main process CPU')), section('Main process CPU').slice(0, 300))
  check('and the window\'s', /\d+\.\d\d s/.test(section('Window 1 CPU')), summary.slice(0, 600))
  const readLine = section('Main process file reads').split('\n').find((l) => l.includes('readFile') && l.includes('read-me.txt')) ?? ''
  check('the files the main process read, by path, how often and how much', /^\s*2\.\d KB\/s\s+0\.\d \/s  readFile /.test(readLine), section('Main process file reads').slice(0, 400))
  const handleLine = section('Main process file reads').split('\n').find((l) => / read .*read-by-handle\.txt$/.test(l)) ?? ''
  check('and what is read through an opened file', /^\s*1\.\d KB\/s\s+0\.\d \/s  read /.test(handleLine), section('Main process file reads').slice(0, 400))
  check('and nothing more of them', !summary.includes('xxxxx') && !summary.includes('yyyyy'))
  check('the messages from the window, by kind', /to main/.test(section('Messages')), section('Messages').slice(0, 300))
  check('with the CPU profiles beside it', existsSync(join(logs, folder(), 'main.cpuprofile')) && existsSync(join(logs, folder(), 'window-1.cpuprofile')))

  // Done, another can be taken; and the app goes on as before (its reads no longer counted).
  const next = await oyakata('debug', 'profile', '--seconds', '5')
  check('once done, another can be taken', next.ok === true, JSON.stringify(next))
  const after = await oyakata('session', 'note', 'still working')
  check('the app goes on answering', after.ok === true, JSON.stringify(after))
  await page.waitForTimeout(6500)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
