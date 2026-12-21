// What a terminal printed is still there after the app and its session host were restarted (as
// after a restart of the computer): drawn above the new start, with a line saying so, once, and
// again after a second restart with what the run in between printed, though the first run left a
// full-screen program's screen up. What was kept for a session that is gone is removed. Three runs
// of the app on the same data folder.
//
//   pnpm build && node e2e/terminal-history.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. No agent is started: the session is a plain shell.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('terminal-history-')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

const shell = { id: 's_console', title: 'Console', cwd: work, vendor: 'shell', createdAt: 1, view: 'terminal' }
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [shell],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: shell.id } }],
  activeWorkbenchId: 'wb',
}))
const historyDir = join(userData, 'terminal-history')
const kept = join(historyDir, `${shell.id}.json`)
const hostPid = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const MARK = 'kept-across-restart'
const MARK2 = 'printed-in-between'
// The other screen of a full-screen program, left up as the app quits.
const FULL_SCREEN = `node -e "process.stdout.write(String.fromCharCode(27)+'[?1049h')"`
/** The app quits, and its host goes as on a restart of the computer. */
const restart = async (app, label) => {
  await closeApp(app, label)
  const pid = hostPid()
  if (pid && alive(pid)) process.kill(pid)
  return until(() => !pid || !alive(pid), 15_000)
}

const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })

// First run: the shell prints a line, and the app quits.
let app = await launch()
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  check('the shell starts', await until(async () => /[>$#]\s*$/m.test(await screen())), (await screen()).slice(-200))
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(`echo ${MARK}\r`)
  check('it prints the line', await until(async () => (await screen()).split(MARK).length > 2), (await screen()).slice(-200))
  await page.keyboard.type(`${FULL_SCREEN}\r`)
  await new Promise((r) => setTimeout(r, 2000))
} finally {
  check('the session host has gone', await restart(app, 'first run'))
}
check('what the terminal printed was written as the app quit', existsSync(kept) && readFileSync(kept, 'utf8').includes(MARK), existsSync(kept) ? `${statSync(kept).size} bytes` : 'no file')
check('readable by the user alone', process.platform === 'win32' || (statSync(kept).mode & 0o077) === 0, (statSync(kept).mode & 0o777).toString(8))
// Kept for a session that is not there any more.
writeFileSync(join(historyDir, 's_gone.json'), JSON.stringify({ text: 'old', savedAt: 1 }))

// Second run: a new shell, under what the first printed.
app = await launch()
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  check('what it printed before is drawn again, with a line saying so', await until(async () => {
    const text = await screen()
    const at = text.lastIndexOf(MARK)
    return at >= 0 && text.indexOf('Restored output, saved', at) > at
  }), (await screen()).slice(-300))
  // For a failure: what was kept, as written (temporary).
  const keptText = JSON.parse(readFileSync(kept, 'utf8')).text
  console.log('KEPT', JSON.stringify(keptText.slice(-900)))
  check('and a new shell starts below it', await until(async () => /Restored output, saved[^\n]*\n[\s\S]*[>$#]\s*$/.test(await screen())), (await screen()).slice(-300))
  check('it is drawn once', (await screen()).split('Restored output, saved').length === 2, (await screen()).slice(-300))
  check('what was kept for a session that is gone is removed', await until(() => !existsSync(join(historyDir, 's_gone.json'))))
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(`echo ${MARK2}\r`)
  check('the new shell prints a line', await until(async () => (await screen()).split(MARK2).length > 2), (await screen()).slice(-200))
} finally {
  await restart(app, 'second run')
}

// Third run: what the second printed is there too, not lost behind the first one's full screen.
app = await launch()
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  check('after a second restart, what the run in between printed is drawn again', await until(async () => {
    const text = await screen()
    const at = text.lastIndexOf(MARK2)
    return at >= 0 && text.indexOf('Restored output, saved', at) > at
  }), (await screen()).slice(-400))
} finally {
  await closeApp(app, 'third run')
}
const left = hostPid()
if (left && alive(left)) process.kill(left)

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
