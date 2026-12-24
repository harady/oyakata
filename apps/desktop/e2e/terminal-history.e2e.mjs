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

/**
 * All the terminal holds, its scrollback too, as it shows it: scrolled to the top with the wheel (to
 * the page only; each turn moves a few lines), read down a few lines at a time, then back at the
 * bottom. Views that overlap are joined as they come.
 */
const wholeTerminal = async (page) => {
  const rows = page.locator('.pane .xterm-rows').first()
  const settle = () => new Promise((r) => setTimeout(r, 120))
  const scrollUntilStill = async (deltaY) => {
    let last = null
    for (let i = 0; i < 200; i++) {
      await page.mouse.wheel(0, deltaY)
      await settle()
      const view = await rows.innerText()
      if (view === last) return
      last = view
    }
  }
  await page.locator('.pane .xterm').first().hover()
  await scrollUntilStill(-300)
  const views = [await rows.innerText()]
  for (let i = 0; i < 200; i++) {
    await page.mouse.wheel(0, 300)
    await settle()
    const view = await rows.innerText()
    if (view === views.at(-1)) break
    views.push(view)
  }
  await scrollUntilStill(300)
  return { top: views[0], all: views.join('\n') }
}
const LABEL = 'Restored output, saved'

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
let rowsShown = 0
app = await launch()
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  // The new shell draws its screen; what was kept is above it, in the scrollback.
  check('a new shell starts, on a screen of its own', await until(async () => /[>$#]\s*$/.test(await screen()) && !(await screen()).includes(LABEL)), (await screen()).slice(-300))
  const { top } = await wholeTerminal(page)
  const at = top.lastIndexOf(MARK)
  check('what it printed before is above it, with a line saying so', at >= 0 && top.indexOf(LABEL, at) > at, top.slice(-400))
  check('drawn once', top.split(LABEL).length === 2, top.slice(-400))
  check('what was kept for a session that is gone is removed', await until(() => !existsSync(join(historyDir, 's_gone.json'))))
  rowsShown = await page.locator('.pane .xterm-rows > div').count()
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(`echo ${MARK2}\r`)
  check('the new shell prints a line', await until(async () => (await screen()).split(MARK2).length > 2), (await screen()).slice(-200))
} finally {
  await restart(app, 'second run')
}
// What the second run kept, read from the file: if the third run lacks something, this says whether
// it was not written (the main process) or not drawn again (the page).
{
  const file = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : {}
  const text = file.text ?? ''
  check('with the size it was printed at', rowsShown > 0 && file.size?.rows === rowsShown, `${JSON.stringify(file.size)}, ${rowsShown} rows shown`)
  // Fewer, and the new shell's clearing of its screen takes what was kept with it.
  const room = Math.max(0, ...[...text.matchAll(/\r(\n+)\x1b\[H/g)].map((m) => m[1].length))
  check('and what was kept moved up by all the rows of the screen', room === rowsShown, `${room} of ${rowsShown}`)
  // Without the screen's codes: the colours and modes (CSI), and the notes a shell sends of itself
  // (OSC, such as the context systemd's profile script tells on Ubuntu).
  const plain = text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '')
  check('what the second run printed was written as the app quit: the line, its output and the prompt after', /echo printed-in-between\n(?:[^\n]*\n)*?printed-in-between\n(?:[ \t]*\n)*[^\n]*[>$#] ?$/.test(plain), JSON.stringify(plain.slice(-300)))
}

// Third run: what the second printed is there too, not lost behind the first one's full screen.
app = await launch()
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  check('a new shell starts again', await until(async () => /[>$#]\s*$/.test(await screen()) && !(await screen()).includes(LABEL)), (await screen()).slice(-300))
  const { all } = await wholeTerminal(page)
  const at = all.lastIndexOf(MARK2)
  check('after a second restart, what the run in between printed is above it too', all.includes(MARK) && at >= 0 && all.indexOf(LABEL, at) > at, all.slice(-600))
} finally {
  await closeApp(app, 'third run')
}
const left = hostPid()
if (left && alive(left)) process.kill(left)

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
