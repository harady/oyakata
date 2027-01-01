// A terminal drawn again (its tab left for a while, then shown) still has what it printed before
// the app and its session host were restarted, once, and what it printed since, once: on the screen
// and in what is kept for the next start. Also after the app alone was restarted, its host left
// running. Four runs of the app on the same data folder.
//
//   pnpm build && node e2e/terminal-history-redraw.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. No agent is started: the sessions are plain shells. The clock
// moves only in the page, so the wait before a hidden terminal is dropped is not sat through.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import headless from '@xterm/headless'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, tempFolder } from './testData.mjs'

const { Terminal } = headless
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('terminal-history-redraw-')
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

const shells = [['s_console', 'Console'], ['s_other', 'Other']].map(([id, title], i) => ({ id, title, cwd: work, vendor: 'shell', createdAt: i + 1, view: 'terminal' }))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: shells,
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_console', tabs: shells.map((s) => s.id) } }],
  activeWorkbenchId: 'wb',
}))
const kept = join(userData, 'terminal-history', 's_console.json')
const hostPid = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const BEFORE = 'printed-before-restart'
const SINCE = 'printed-since'
const LABEL = 'Restored output, saved'
/** The app quits, and its host goes as on a restart of the computer. */
const restart = async (app, label) => {
  await closeApp(app, label)
  const pid = hostPid()
  if (pid && alive(pid)) process.kill(pid)
  return until(() => !pid || !alive(pid), 15_000)
}

/** All the terminal holds, read from the top down with the wheel; views that overlap are joined once. */
const wholeTerminal = async (page) => {
  const rows = page.locator('.pane .xterm-rows').first()
  const view = async () => (await rows.innerText()).split('\n')
  const turn = async (deltaY) => {
    await page.mouse.wheel(0, deltaY)
    // The page's clock stands still: it is moved on for the terminal to draw.
    await page.clock.runFor(100)
    await new Promise((r) => setTimeout(r, 120))
    return view()
  }
  await page.locator('.pane .xterm').first().hover()
  let lines = await view()
  for (let i = 0; i < 200; i++) {
    const up = await turn(-300)
    const still = up.join('\n') === lines.join('\n')
    lines = up
    if (still) break
  }
  let all = lines
  for (let i = 0; i < 200; i++) {
    const down = await turn(300)
    if (down.join('\n') === lines.join('\n')) break
    lines = down
    let k = Math.min(all.length, down.length)
    while (k > 0 && all.slice(-k).join('\n') !== down.slice(0, k).join('\n')) k--
    all = all.concat(down.slice(k))
  }
  return all.map((l) => l.trimEnd())
}
/** How many lines are the mark alone: what `echo` printed, not the line that was typed. */
const printed = (lines, mark) => lines.filter((l) => l === mark).length
const labels = (lines) => lines.filter((l) => l.includes(LABEL)).length

const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const screenOf = (page) => () => page.locator('.pane .xterm-rows').first().innerText()
const open = async (app) => {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.pane .xterm').first().waitFor({ timeout: 20_000 })
  return page
}
const echo = async (page, mark) => {
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type(`echo ${mark}\r`)
  return until(async () => (await screenOf(page)()).split(mark).length > 2)
}
const select = (page, title) => page.locator('.pane .tab').getByText(title, { exact: true }).click()
/** Another tab is shown until the terminal left is dropped, then it is shown again, drawn anew. */
const drawAgain = async (page) => {
  await select(page, 'Other')
  await page.clock.runFor(1000)
  await page.clock.fastForward('06:00')
  const dropped = await until(async () => {
    await page.clock.runFor(1000)
    return (await page.locator('.xterm').count()) === 1
  })
  await select(page, 'Console')
  await until(async () => {
    await page.clock.runFor(500)
    return (await screenOf(page)()).includes(SINCE)
  })
  await page.clock.runFor(1000)
  return dropped
}

let app = await launch()
try {
  const page = await open(app)
  check('the shell starts', await until(async () => /[>$#]\s*$/m.test(await screenOf(page)())))
  check('it prints a line', await echo(page, BEFORE))
} finally {
  check('the session host has gone', await restart(app, 'first run'))
}

app = await launch()
try {
  const page = await open(app)
  check('a new shell starts', await until(async () => /[>$#]\s*$/.test(await screenOf(page)())))
  check('it prints a line', await echo(page, SINCE))
  await page.clock.install()
  for (const time of ['once', 'twice']) {
    check(`the terminal is dropped while out of sight (${time})`, await drawAgain(page))
    const lines = await wholeTerminal(page)
    check(`drawn again ${time}, what was printed before the restart is there, once`, printed(lines, BEFORE) === 1 && labels(lines) === 1, `${printed(lines, BEFORE)} lines, ${labels(lines)} labels`)
    check(`drawn again ${time}, what was printed since is there, once`, printed(lines, SINCE) === 1, `${printed(lines, SINCE)} lines`)
  }
} finally {
  // The app alone goes: its host, and the shell in it, run on.
  await closeApp(app, 'second run')
}
/** The lines of what is kept, as a terminal of the size it was printed at shows them, its scrollback too. */
const plain = async () => {
  const file = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : { text: '' }
  const term = new Terminal({ cols: file.size?.cols ?? 80, rows: file.size?.rows ?? 24, scrollback: 10_000, allowProposedApi: true })
  await new Promise((done) => term.write(file.text, done))
  const buffer = term.buffer.active
  return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '')
}
const keptOnce = async (name) => {
  const lines = await plain()
  check(name, printed(lines, BEFORE) === 1 && printed(lines, SINCE) === 1, `${printed(lines, BEFORE)} before, ${printed(lines, SINCE)} since`)
}
await keptOnce('each is kept once')

app = await launch()
try {
  const page = await open(app)
  // The same shell, drawn from what the host sends: its prompt is on the screen.
  check('the shell is taken up as it runs', await until(async () => /[>$#]\s*$/.test(await screenOf(page)())))
  await page.clock.install()
  const lines = await wholeTerminal(page)
  check('what was printed before the restart is above it still, once', printed(lines, BEFORE) === 1 && printed(lines, SINCE) === 1, `${printed(lines, BEFORE)} before, ${printed(lines, SINCE)} since`)
} finally {
  check('the session host has gone', await restart(app, 'third run'))
}
await keptOnce('each is kept once still')

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
