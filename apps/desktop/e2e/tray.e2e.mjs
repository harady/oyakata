// End-to-end check of closing the window: the app runs on by its icon in the notification
// area (the menu bar on macOS), with its sessions; the first close says where it went; the
// icon opens the window again, or quits completely; opened at login, the app starts there with no
// window. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/tray.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. A test run puts no icon on the screen: what the icon would
// do is called through globalThis.oyakataTestTray, and what it would say is kept there.

import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { giveCue, rootArgs, tempFolder } from './testData.mjs'

if (process.platform === 'linux') {
  // Linux quits on closing, as before (the icon often has no place to show there).
  console.log('skipped: closing the window quits on Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(join(userData, 'work'))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: join(userData, 'work'), title: 'One', createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(150)
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const appEnv = (language) => ({ ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language })
const launch = (language = 'en') => electron.launch({ executablePath: electronPath, args: [appDir], env: appEnv(language) })
const toldFile = join(userData, 'told-of-tray')
const hostNote = join(userData, 'session-host.json')

let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 20_000 })
  const questions = questionsOf(() => page)
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
  const closeWindow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  const tray = () => app.evaluate(() => ({ words: globalThis.oyakataTestTray?.words, told: globalThis.oyakataTestTray?.told }))
  const screen = () => page.locator('.pane .xterm-rows').first().innerText()
  const run = async (line) => {
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }

  await until(async () => /\S/.test(await screen()), 20_000)
  await page.waitForTimeout(1500)
  await run('echo BEFORE-CLOSE')
  await until(async () => (await screen()).includes('BEFORE-CLOSE'))
  check('the icon offers to open and to quit completely', JSON.stringify((await tray()).words) === JSON.stringify({ open: 'Open', quit: 'Quit completely' }), JSON.stringify((await tray()).words))

  // Closed: the window goes, the app and its session stay, with no question.
  await questions.clear()
  await closeWindow()
  check('closing the window hides it, and the app runs on', await until(async () => JSON.stringify(await visible()) === '[false]'), JSON.stringify(await visible()))
  check('with no question asked', (await questions.asked()).length === 0, (await questions.asked()).join(' | '))
  const told = (await tray()).told
  check(
    'the first close says where the app went, and how to stop it',
    told?.length === 1 && /keeps running at the bottom right\. To stop it, right-click its icon → Quit completely\./.test(told[0].content) || (process.platform === 'darwin' && /menu bar/.test(told?.[0]?.content)),
    JSON.stringify(told),
  )
  check('and remembers it said so', existsSync(toldFile))
  check('the session host runs on', existsSync(hostNote))

  // The icon opens it again, with the same session.
  await app.evaluate(() => globalThis.oyakataTestTray.open())
  check('the icon opens the window again', await until(async () => JSON.stringify(await visible()) === '[true]'), JSON.stringify(await visible()))
  await run('echo AFTER-OPEN')
  check('with the session as it was, still running', await until(async () => /BEFORE-CLOSE[\s\S]*AFTER-OPEN/.test(await screen())), (await screen()).slice(-200))

  // Closed again: nothing more is said.
  await closeWindow()
  await until(async () => JSON.stringify(await visible()) === '[false]')
  await page.waitForTimeout(500)
  check('a second close says nothing more', (await tray()).told.length === 1, JSON.stringify((await tray()).told))

  // Started again while closed (from its shortcut, say): the window comes back.
  const second = spawn(electronPath, [appDir, ...rootArgs], { env: appEnv('en'), stdio: 'ignore' })
  const secondEnded = await until(() => second.exitCode !== null, 20_000)
  check('starting the app again while it is closed shows its window', secondEnded && (await until(async () => JSON.stringify(await visible()) === '[true]')), `${second.exitCode} ${JSON.stringify(await visible())}`)

  // Quitting completely from the icon ends it all, session host included. (Its process is taken
  // first: once the app has gone, the driver no longer answers for it.)
  const proc = app.process()
  await app.evaluate(() => globalThis.oyakataTestTray.quit())
  const quit = await until(() => proc.exitCode !== null, 20_000)
  check('quitting completely from the icon quits the app', quit)
  check('and ends the session host', await until(() => !existsSync(hostNote)), String(existsSync(hostNote)))
  await app.close().catch(() => {})

  // In Japanese, the icon's words; the note is said once only, across starts too.
  app = await launch('ja')
  page = await app.firstWindow({ timeout: 20_000 })
  check('the icon’s words follow the app’s language', await until(async () => JSON.stringify((await tray()).words) === JSON.stringify({ open: '開く', quit: '完全に終了' })), JSON.stringify((await tray()).words))
  await closeWindow()
  await until(async () => JSON.stringify(await visible()) === '[false]')
  await page.waitForTimeout(500)
  check('the note is not said again after a restart', (await tray()).told.length === 0, JSON.stringify((await tray()).told))
  rmSync(toldFile, { force: true })
  await app.evaluate(() => globalThis.oyakataTestTray.open())
  await closeWindow()
  const toldJa = await until(async () => (await tray()).told.length === 1) && (await tray()).told[0]
  check(
    'and in Japanese',
    toldJa?.title === 'Oyakata' && (toldJa.content === 'Oyakata は右下で動き続けています。止めるときは右クリック → 完全に終了' || (process.platform === 'darwin' && toldJa.content.includes('メニューバー'))),
    JSON.stringify(toldJa),
  )
} finally {
  await app.close().catch(() => {})
  await sleep(800)
}

// Folded: a window closed a while is let go, with its page; the app, its sessions and its host
// run on, and opening it again makes the window anew, its terminal drawn again from what it
// printed. Quitting completely meanwhile asks first when an agent works (the app itself asks, with
// no page to). A page slow to answer is neither let go nor taken to agree.
{
  const foldData = tempFolder()
  const cues = join(foldData, 'cues')
  for (const dir of [join(foldData, 'work'), cues, join(foldData, 'claude-home')]) mkdirSync(dir)
  const standIn = join(foldData, 'stand-in.mjs')
  writeFileSync(
    standIn,
    `import { existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const hook = (name) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  return url && fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in' }) }).catch(() => {})
}
const cue = process.env.OYAKATA_E2E_CUE_DIR + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  if (what === 'work') void hook('UserPromptSubmit')
  if (what === 'stop') void hook('Stop')
}, 150)
process.stdin.resume()
`,
  )
  writeFileSync(
    join(foldData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [
        { id: 's_one', vendor: 'shell', cwd: join(foldData, 'work'), title: 'One', createdAt: 1 },
        { id: 's_agent', vendor: 'claude', cwd: join(foldData, 'work'), title: 'Agent', createdAt: 2 },
      ],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_agent', tabs: ['s_one', 's_agent'] } }],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { claude: `node '${standIn}'` } },
    }),
  )
  const cue = (what) => giveCue(join(cues, 's_agent'), what)
  const foldApp = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...env, OYAKATA_USER_DATA: foldData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_FOLD_AFTER_MS: '2000', OYAKATA_E2E_CUE_DIR: cues.replace(/\\/g, '/'), CLAUDE_CONFIG_DIR: join(foldData, 'claude-home') },
  })
  const proc = foldApp.process()
  try {
    let page = await foldApp.firstWindow({ timeout: 20_000 })
    const text = () => page.locator('.pane .xterm-rows').first().innerText()
    const windows = () => foldApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    await until(async () => /stand-in agent ready/.test(await text()), 20_000)
    await page.locator('.pane .tab', { hasText: 'One' }).click()
    await until(async () => /\S/.test(await text()), 20_000)
    await page.waitForTimeout(1500)
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type('echo BEFORE-FOLD')
    await page.keyboard.press('Enter')
    await until(async () => /BEFORE-FOLD\s/.test(await text()))

    await foldApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    check('a window closed a while is folded: no window, and the app runs on', await until(async () => (await windows()) === 0, 15_000) && proc.exitCode === null)
    check('with its session host', existsSync(join(foldData, 'session-host.json')))

    // An agent working meanwhile: quitting completely asks first, the app itself, and a no keeps it.
    cue('work')
    await sleep(1500)
    await foldApp.evaluate(() => {
      globalThis.oyakataTestMainSayNo = true
      globalThis.oyakataTestTray.quit()
    })
    const asked = () => foldApp.evaluate(() => globalThis.oyakataTestMainQuestions ?? [])
    check('quitting completely while folded asks first, as an agent works', await until(async () => (await asked()).some((q) => q.startsWith('1 session is working. Quit anyway?'))), JSON.stringify(await asked()))
    await sleep(1000)
    check('and a no keeps it running, folded', (await windows()) === 0 && proc.exitCode === null)
    cue('stop')
    await foldApp.evaluate(() => {
      globalThis.oyakataTestMainSayNo = false
    })

    // Opened again: the window and its page made anew, the terminal drawn again from what it printed.
    const reopened = foldApp.waitForEvent('window')
    await foldApp.evaluate(() => globalThis.oyakataTestTray.open())
    page = await reopened
    check('opening it again makes the window anew', await until(async () => (await windows()) === 1))
    check('its terminal drawn again from what it printed', await until(async () => /BEFORE-FOLD/.test(await text()), 20_000), (await text()).slice(-200))
    await page.waitForTimeout(1000)
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type('echo AFTER-FOLD')
    await page.keyboard.press('Enter')
    check('and the same session goes on there', await until(async () => /AFTER-FOLD\s+AFTER-FOLD\s[\s\S]*[>$#%]\s*$/.test(await text())), (await text()).slice(-200))

    // The page is held up as it is asked whether the app may quit.
    const holdUp = (ms) => page.evaluate((held) => {
      setTimeout(() => {
        for (const end = Date.now() + held; Date.now() < end; );
      }, 0)
    }, ms)
    cue('work')
    await sleep(1500)
    await foldApp.evaluate(() => {
      globalThis.oyakataTestMainQuestions = []
      globalThis.oyakataTestMainSayNo = true
    })
    await holdUp(6000)
    await foldApp.evaluate(() => globalThis.oyakataTestTray.quit())
    check('quitting while the page is held up, the app asks itself', await until(async () => (await asked()).some((q) => q.startsWith('1 session is working. Quit anyway?')), 10_000), JSON.stringify(await asked()))
    // Answers only once it goes on.
    await page.evaluate(() => {})
    await sleep(1500)
    check('a no keeps it running, and the page asks nothing more once it goes on', proc.exitCode === null && !(await page.evaluate(() => globalThis.oyakataTestDialogs ?? [])).some((q) => q.includes('Quit anyway')))
    cue('stop')
    await foldApp.evaluate(() => {
      globalThis.oyakataTestMainSayNo = false
    })

    // Held up as it is asked what it keeps: folded only at a later look, when it answers.
    await holdUp(6000)
    const closedAt = Date.now()
    await foldApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    let earliest = 0
    check('a window whose page is held up is folded only once that answers', await until(async () => {
      if ((await windows()) !== 0) return false
      earliest = Date.now() - closedAt
      return true
    }, 20_000) && earliest > 5000, `${earliest} ms`)
  } finally {
    await foldApp.close().catch(() => {})
    await sleep(800)
  }
}

// Open at login (Settings > General): off until turned on, and kept by the system (by a test run,
// in memory). Opened at login (the system's entry gives an argument for it), the app starts by its
// icon with no window; being opened at login again meanwhile shows nothing, and the icon opens the
// window it had, with its workbench.
{
  const loginData = tempFolder()
  mkdirSync(join(loginData, 'work'))
  writeFileSync(
    join(loginData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_one', vendor: 'shell', cwd: join(loginData, 'work'), title: 'One', createdAt: 1 }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_one' } }],
      activeWorkbenchId: 'wb_main',
    }),
  )
  const loginEnv = { ...env, OYAKATA_USER_DATA: loginData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
  let loginApp = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: loginEnv })
  try {
    const page = await loginApp.firstWindow({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Settings' }).click()
    const modal = page.locator('.modal.settings')
    await modal.waitFor()
    const box = modal.getByRole('checkbox', { name: 'Open at login' })
    check('Settings > General offers Open at login, off', (await box.count()) === 1 && !(await box.isChecked()))
    const hint = await modal.locator('[data-setting="open-at-login"] .hint').innerText()
    check('saying how the app starts then', /starts .* without a window, so your phone and scheduled tasks reach it after a restart/.test(hint), hint)
    const systemHas = () => page.evaluate(() => window.oyakata.openAtLogin())
    await box.check()
    check('turned on, the system has it', await until(async () => (await systemHas()) === true), String(await systemHas()))
    await box.uncheck()
    check('turned off, the system no longer has it', await until(async () => (await systemHas()) === false), String(await systemHas()))

    // Quit as the person would, so the window's place and workbench are kept for the next start.
    const firstProc = loginApp.process()
    await loginApp.evaluate(() => globalThis.oyakataTestTray.quit())
    await until(() => firstProc.exitCode !== null, 20_000)
    await loginApp.close().catch(() => {})

    loginApp = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs, '--opened-at-login'], env: loginEnv })
    const proc = loginApp.process()
    const shown = () => loginApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
    await until(() => loginApp.evaluate(() => Boolean(globalThis.oyakataTestTray)), 20_000)
    await sleep(2000)
    check('opened at login, the app starts by its icon with no window', JSON.stringify(await shown()) === '[]' && proc.exitCode === null, JSON.stringify(await shown()))

    const again = spawn(electronPath, [appDir, ...rootArgs, '--opened-at-login'], { env: loginEnv, stdio: 'ignore' })
    await until(() => again.exitCode !== null, 20_000)
    await sleep(1000)
    check('opened at login again meanwhile, it still shows nothing', JSON.stringify(await shown()) === '[]', JSON.stringify(await shown()))

    const opened = loginApp.waitForEvent('window')
    await loginApp.evaluate(() => globalThis.oyakataTestTray.open())
    const win = await opened
    check('the icon opens the window', await until(async () => JSON.stringify(await shown()) === '[true]'), JSON.stringify(await shown()))
    const terminal = () => win.locator('.pane .xterm-rows').first().innerText().catch(() => '')
    check('with the workbench it had, its session started', await until(async () => /\S/.test(await terminal()), 20_000), (await terminal()).slice(-200))
  } finally {
    await loginApp.close().catch(() => {})
    await sleep(800)
  }
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
