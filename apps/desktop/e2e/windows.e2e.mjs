// End-to-end check of several windows: a workbench opened in a window of its own shows there,
// while the first window keeps its own; a change made in one window shows in the other; a session
// drawn in both gets what it prints in both, and the window that draws it anew gets what it printed
// lately alone; closing a window leaves its sessions running, and opening it again draws them anew.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/windows.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays invisible and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { questionsOf } from './dialogs.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const claudeHome = join(userData, 'claude-home')

// A shell that says which session it runs for, then says back each line typed into it.
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(
  shell,
  `process.stdout.write('shell-ready ' + process.env.OYAKATA_SESSION_ID + '\\r\\n')
process.stdin.on('data', (d) => {
  for (const line of d.toString().split(/\\r?\\n|\\r/)) if (line.trim()) process.stdout.write('said: ' + line.trim() + '\\r\\n')
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
      { id: 's_three', vendor: 'shell', cwd: work, title: 'Three', createdAt: 3 },
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } },
      { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_2', sessionId: 's_two' } },
      { id: 'wb_notes', name: 'Notes', layout: { kind: 'pane', id: 'p_3', sessionId: 's_three' } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}
const termText = async (page) => (await page.locator('.pane .xterm-rows').first().innerText().catch(() => '')).replace(/\s+$/gm, '')
const count = (text, part) => text.split(part).length - 1

const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome },
  })
let app = await launch()
const checkHiddenOnMac = async (page, name) => {
  if (process.platform !== 'darwin') return
  const window = await app.browserWindow(page)
  try {
    const state = await window.evaluate((w) => ({
      opacity: w.getOpacity(), focusable: w.isFocusable(), focused: w.isFocused(),
    }))
    check(`the ${name} is invisible and cannot take focus on macOS`, state.opacity === 0 && !state.focusable && !state.focused, JSON.stringify(state))
  } finally {
    await window.dispose()
  }
}
const nativeTitle = async (page) => {
  const window = await app.browserWindow(page)
  try {
    return await window.evaluate((win) => win.getTitle())
  } finally {
    await window.dispose()
  }
}
const workbenchTitle = (name) => `${name} - Oyakata Dev (development build)`
const shot = async (page, name) => {
  const index = app.windows().indexOf(page)
  const png = await app.evaluate(async ({ BrowserWindow }, i) => {
    const w = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[i]
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  }, index)
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const first = await app.firstWindow()
  const wbRow = (page, name) => page.locator('.workbench-list li', { hasText: name })
  await first.waitForSelector('.sidebar')
  await checkHiddenOnMac(first, 'first window')
  // The app's page runs in a sandboxed process: its preload uses only the electron module, so a page that went wrong could not reach Node.
  check('the app page runs sandboxed, isolated and without Node', await app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return p.sandbox === true && p.contextIsolation === true && !p.nodeIntegration }))
  // The main process listens only to the app's page, in the top frame of one of its windows: a
  // window with the app's preload that the app did not make, showing another page, is answered
  // with an error, and what it sends reaches no handler.
  const probeFolder = join(userData, 'probe-folder')
  const otherPage = join(userData, 'other-page.html')
  writeFileSync(otherPage, '<!doctype html><p>Another page</p>')
  await app.evaluate(({ ipcMain }, folder) => {
    globalThis.testUnwatched = 0
    ipcMain.on('files:unwatch', (_e, f) => { if (f === folder) globalThis.testUnwatched++ })
  }, probeFolder)
  const askBoth = `(async (folder) => {
    window.oyakata.unwatchFolder(folder)
    return await window.oyakata.windowMaximized().then(() => 'answered', () => 'refused')
  })`
  const fromOther = await app.evaluate(async ({ BrowserWindow }, { preload, page, ask, folder }) => {
    const w = new BrowserWindow({ show: false, x: -32000, y: -32000, skipTaskbar: true, focusable: false, webPreferences: { preload, sandbox: true, contextIsolation: true } })
    try {
      await w.loadFile(page)
      return await w.webContents.executeJavaScript(`typeof window.oyakata === 'object' ? ${ask}(${JSON.stringify(folder)}) : 'no preload'`)
    } finally {
      w.destroy()
    }
  }, { preload: join(appDir, 'out', 'preload', 'index.js'), page: otherPage, ask: askBoth, folder: probeFolder })
  const fromApp = await first.evaluate(`${askBoth}(${JSON.stringify(probeFolder)})`)
  check('a page the app did not make is refused, though it has the preload; the app’s page is answered', fromOther === 'refused' && fromApp === 'answered', `${fromOther} / ${fromApp}`)
  const unwatched = () => app.evaluate(() => globalThis.testUnwatched)
  check('what that page sends reaches no handler; what the app’s page sends does', await until(async () => (await unwatched()) === 1) && (await first.waitForTimeout(300), (await unwatched()) === 1), String(await unwatched()))
  check('the first window draws its workbench’s session', await until(async () => (await termText(first)).includes('shell-ready s_one')), JSON.stringify((await termText(first)).slice(0, 300)))

  // An auxiliary terminal window moves the drawing itself. Input and output remain in the
  // same session even when its tab is hidden and shown again.
  const openTerminalWindow = async () => {
    await first.locator('.pane .tab', { hasText: 'One' }).click({ button: 'right' })
    await first.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
    const action = first.getByRole('menu', { name: 'Tab', exact: true }).getByText('Open terminal in new window', { exact: true })
    await action.waitFor({ timeout: 10_000 })
    const [opened] = await Promise.all([
      app.waitForEvent('window', { timeout: 15_000 }),
      action.click(),
    ])
    return opened
  }
  await first.evaluate(() => { globalThis.testOriginalTerminal = document.querySelector('.pane .xterm') })
  const terminalWindow = await openTerminalWindow()
  const body = terminalWindow.locator('.terminal-window .xterm')
  await body.waitFor({ timeout: 15_000 })
  await checkHiddenOnMac(terminalWindow, 'terminal window')
  // The terminal is there a moment before its words are drawn in the new window.
  check('the terminal leaves its pane and keeps its output', await until(async () => (await first.locator('.pane .xterm').count()) === 0 &&
    (await terminalWindow.locator('.xterm-rows').innerText()).includes('shell-ready s_one')))
  check('the original window keeps the workbench and offers to show the terminal', (await first.locator('.pane .tab-title').first().innerText()) === 'One' &&
    (await first.getByRole('button', { name: 'Show terminal window' }).isVisible()) && saved().workbenches.length === 3)
  await first.getByRole('button', { name: 'Show terminal window' }).click()
  check('showing the terminal again keeps a single auxiliary window', app.windows().length === 2)
  await body.click()
  await terminalWindow.keyboard.type('from the auxiliary window')
  await terminalWindow.keyboard.press('Enter')
  check('typing there reaches the running session', await until(async () =>
    (await terminalWindow.locator('.xterm-rows').innerText()).includes('said: from the auxiliary window')))
  await shot(terminalWindow, 'windows-terminal.png')
  await terminalWindow.getByRole('button', { name: 'Return terminal to pane' }).click()
  check('returning the terminal closes the window and restores the same drawing', await until(async () =>
    app.windows().length === 1 && await first.evaluate(() => document.querySelector('.pane .xterm') === globalThis.testOriginalTerminal)))
  check('the restored terminal includes what happened while it was away', (await termText(first)).includes('said: from the auxiliary window'))
  await first.locator('.pane .xterm').click()
  await first.keyboard.type('back in the pane')
  await first.keyboard.press('Enter')
  check('the session still accepts input in its original pane', await until(async () => (await termText(first)).includes('said: back in the pane')))
  const closedFromFrame = await openTerminalWindow()
  await closedFromFrame.locator('.terminal-window .xterm').waitFor({ timeout: 15_000 })
  const inWorkbench = (name) => wbRow(first, name).locator('.workbench')
  await inWorkbench('Docs').click()
  await first.locator('.pane .tab-title', { hasText: 'Two' }).waitFor()
  check('switching workbenches leaves the auxiliary terminal open', await until(async () =>
    saved().activeWorkbenchId === 'wb_docs' && (await closedFromFrame.locator('.xterm-rows').innerText()).includes('said: back in the pane')))
  const nativeTerminal = await app.browserWindow(closedFromFrame)
  await nativeTerminal.evaluate((win) => win.close())
  await nativeTerminal.dispose()
  await inWorkbench('Main').click()
  check('closing from the window frame also returns the same terminal', await until(async () =>
    app.windows().length === 1 && saved().activeWorkbenchId === 'wb_main' &&
    await first.evaluate(() => document.querySelector('.pane .xterm') === globalThis.testOriginalTerminal)))

  // A workbench in a window of its own.
  const opened = app.waitForEvent('window')
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  const second = await opened
  await second.waitForSelector('.sidebar')
  await checkHiddenOnMac(second, 'second workbench window')
  check('opening a workbench in a new window makes a second window', app.windows().length === 2)
  check('which shows that workbench’s session', await until(async () => (await termText(second)).includes('shell-ready s_two')))
  check('while the first shows its own still', (await first.locator('.pane .tab-title').first().innerText()) === 'One' && (await second.locator('.pane .tab-title').first().innerText()) === 'Two')
  check('the native titles distinguish the workbenches', (await nativeTitle(first)) === workbenchTitle('Main') && (await nativeTitle(second)) === workbenchTitle('Docs'))
  await shot(second, 'windows-1-second-window.png')
  const rowText = async (page, title) => (await page.locator('.sidebar .session', { hasText: title }).first().innerText()).replace(/\s+/g, ' ')
  check('a session another window draws shows as running in this window’s sidebar too', await until(async () => (await rowText(first, 'Two')).includes('Idle')), await rowText(first, 'Two'))
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  await first.waitForTimeout(800)
  check('opening the same workbench again makes no other window', app.windows().length === 2, String(app.windows().length))

  // The sidebar marks the workbench another window shows; choosing it goes there, not here.
  check('the sidebar marks the workbench another window shows', await until(async () => (await wbRow(first, 'Docs').locator('.wb-elsewhere').count()) === 1 && (await wbRow(second, 'Main').locator('.wb-elsewhere').count()) === 1))
  check('and only that one', (await first.locator('.workbench-list .wb-elsewhere').count()) === 1 && (await second.locator('.workbench-list .wb-elsewhere').count()) === 1)
  // The blue line is on the row of the workbench each window shows, and on no other.
  const lined = (page) => page.evaluate(() => [...document.querySelectorAll('.workbench-list li')]
    .filter((li) => getComputedStyle(li, '::before').width === '3px')
    .map((li) => li.querySelector('.wb-name')?.textContent).join(','))
  check('each window has the blue line on its own workbench’s row alone', await until(async () => (await lined(first)) === 'Main' && (await lined(second)) === 'Docs'), `${await lined(first)} | ${await lined(second)}`)
  await shot(first, 'windows-3-marked.png')
  await wbRow(first, 'Docs').locator('.workbench').click()
  await first.waitForTimeout(600)
  check('choosing it leaves this window as it was (that window comes to the front)', (await first.locator('.pane .tab-title').first().innerText()) === 'One' && app.windows().length === 2)
  check('focusing a different window leaves both titles on their own workbenches', (await nativeTitle(first)) === workbenchTitle('Main') && (await nativeTitle(second)) === workbenchTitle('Docs'))
  // From the jump palette too: a session in the workbench another window shows is shown there.
  await first.locator('.pane .xterm').first().click()
  await first.keyboard.press(command('Control+Shift+KeyJ'))
  await first.locator('.jump-palette input').fill('Two')
  await first.keyboard.press('Enter')
  await first.waitForTimeout(600)
  check('a session found in the jump palette, in the workbench another window shows, is shown there and not here', (await first.locator('.pane .tab-title').first().innerText()) === 'One' && (await second.locator('.pane .tab-title').first().innerText()) === 'Two' && saved().activeWorkbenchId === 'wb_main', saved().activeWorkbenchId)
  await first.keyboard.press(command('Control+Shift+KeyJ'))
  await first.locator('.jump-palette input').fill('Docs')
  const docsFound = first.locator('.jump-palette [role="option"]').first()
  check('its workbench is found there by name, marked as in another window', (await docsFound.locator('.palette-title').innerText()) === 'Docs' && (await docsFound.locator('.wb-elsewhere').count()) === 1, await docsFound.innerText())
  await first.keyboard.press('Enter')
  await first.waitForTimeout(600)
  check('and choosing it leaves this window as it was', (await first.locator('.jump-palette').count()) === 0 && (await first.locator('.pane .tab-title').first().innerText()) === 'One' && app.windows().length === 2)
  // Right-click: a workbench no window shows opens in a new one; this window's own cannot.
  await wbRow(first, 'Main').locator('.workbench').click({ button: 'right' })
  const wbMenu = first.locator('.workbench-menu')
  await wbMenu.locator('.mi-label').first().waitFor()
  const ownMenu = await wbMenu.locator('.mi-label').allInnerTexts()
  check('this window’s workbench offers no new window', ownMenu.includes('Rename…') && !ownMenu.includes('Open in new window') && !ownMenu.includes('Go to its window'), ownMenu.join(','))
  await first.keyboard.press('Escape')
  await wbRow(first, 'Docs').locator('.workbench').click({ button: 'right' })
  check('one another window shows goes to it', (await wbMenu.locator('.mi-label').allInnerTexts())[0] === 'Go to its window')
  await first.keyboard.press('Escape')
  await wbRow(first, 'Notes').locator('.workbench').click({ button: 'right' })
  await shot(first, 'windows-4-menu.png')
  const notesOpened = app.waitForEvent('window')
  await wbMenu.locator('.menu-item', { hasText: 'Open in new window' }).click()
  const notes = await notesOpened
  await notes.waitForSelector('.sidebar')
  check('one no window shows opens in a new window', app.windows().length === 3 && (await until(async () => (await termText(notes)).includes('shell-ready s_three'))))
  check('and every window marks the others’ workbenches', await until(async () => (await first.locator('.workbench-list .wb-elsewhere').count()) === 2 && (await notes.locator('.workbench-list .wb-elsewhere').count()) === 2))
  // Removing a workbench another window shows is for that window, as archiving it is: this one says so, and that one comes forward.
  const questions = questionsOf(first)
  await questions.clear()
  await wbRow(first, 'Notes').hover()
  await wbRow(first, 'Notes').getByRole('button', { name: 'Remove workbench Notes' }).click()
  await first.waitForTimeout(600)
  const refusal = await questions.asked()
  check('removing a workbench another window shows is refused here, said so', refusal.join() === '"Notes" is open in another window. Remove it from that window.', JSON.stringify(refusal))
  check('and the workbench and its window stay', app.windows().length === 3 && saved().workbenches.some((w) => w.id === 'wb_notes'))
  // Removed in its own window, it has none left to show: the window closes, and its session runs on.
  await wbRow(notes, 'Notes').hover()
  await wbRow(notes, 'Notes').getByRole('button', { name: 'Remove workbench Notes' }).click()
  check('a window whose workbench is removed there, with none free, closes', await until(async () => app.windows().length === 2))
  check('and its session runs on', await first.evaluate(() => window.oyakata.adoptable('s_three')))

  // A change made in one window shows in the other.
  const tabTitle = second.locator('.pane .tab-title').first()
  await tabTitle.dblclick()
  const edit = second.getByRole('textbox', { name: 'Session name' })
  await edit.fill('Renamed in the second')
  await edit.press('Enter')
  check('a session renamed in the second window is renamed in the first', await until(async () => (await first.locator('.sidebar').innerText()).includes('Renamed in the second')))
  // Changes made in both at once both stand.
  await first.locator('.pane .tab-title').first().dblclick()
  const editFirst = first.getByRole('textbox', { name: 'Session name' })
  await editFirst.fill('Renamed in the first')
  await tabTitle.dblclick()
  await edit.fill('Both at once')
  await Promise.all([editFirst.press('Enter'), edit.press('Enter')])
  const both = async (page) => {
    const text = await page.locator('.sidebar').innerText()
    return text.includes('Renamed in the first') && text.includes('Both at once')
  }
  check('two changes made at once in two windows both stand, in each window', await until(async () => (await both(first)) && (await both(second))))
  check('and in the state written', await until(async () => saved().sessions.map((s) => s.title).sort().join('|') === 'Both at once|Renamed in the first|Three'), saved().sessions.map((s) => s.title).join('|'))
  // So does a change that comes to a window just as that one is about to send its own, or has nothing to send:
  // its timer to send is held, and is due the moment the change is there.
  const hold = (page) => page.evaluate(() => {
    const { setTimeout: set, clearTimeout: clear } = window
    let held = null
    window.setTimeout = (fn, ms, ...rest) => {
      const id = set(fn, ms === 50 ? 20_000 : ms, ...rest)
      if (ms === 50) held = { id, fn }
      return id
    }
    window.clearTimeout = (id) => {
      if (held?.id === id) held = null
      clear(id)
    }
    const due = () => {
      const now = held
      if (now) window.clearTimeout(now.id)
      now?.fn()
    }
    const off = window.oyakata.onStatePatched(due)
    globalThis.testLetGo = () => {
      off()
      Object.assign(window, { setTimeout: set, clearTimeout: clear })
      due()
    }
  })
  const rename = async (page, name) => {
    await page.locator('.pane .tab-title').first().dblclick()
    const box = page.getByRole('textbox', { name: 'Session name' })
    await box.fill(name)
    await box.press('Enter')
  }
  const titlesSaved = (...names) => until(async () => names.every((name) => saved().sessions.some((s) => s.title === name)), 5000)
  for (const [page, own, from, other, which] of [[second, 'Both at once', first, 'Renamed in the first', 'second'], [first, 'Renamed in the first', second, 'Both at once', 'first']]) {
    await hold(page)
    await rename(page, `${own}, held`)
    await rename(from, `${other}, anew`)
    check(`a change that comes as the ${which} window sends its own stands, and so does its own`, await titlesSaved(`${own}, held`, `${other}, anew`), saved().sessions.map((s) => s.title).join('|'))
    await rename(from, `${other}, once more`)
    check('and one that comes while it only looks on', await titlesSaved(`${own}, held`, `${other}, once more`), saved().sessions.map((s) => s.title).join('|'))
    await page.evaluate(() => globalThis.testLetGo())
    await rename(page, own)
    await rename(from, other)
    await titlesSaved(own, other)
  }
  // So do two settings, each changed in another window.
  const boxes = { archiveFinishedPullRequests: 'Archive when the pull request is finished', hideDetachedWorktrees: 'Hide detached worktrees' }
  for (const page of [first, second]) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.modal.settings .settings-nav').getByRole('button', { name: 'New sessions', exact: true }).click()
    for (const name of Object.values(boxes)) await page.locator('.modal.settings').getByRole('checkbox', { name }).waitFor()
  }
  await Promise.all([[first, boxes.archiveFinishedPullRequests], [second, boxes.hideDetachedWorktrees]].map(([page, name]) =>
    page.locator('.modal.settings').getByRole('checkbox', { name }).evaluate((box) => box.click())))
  const ticked = async (page) => (await Promise.all(Object.values(boxes).map((name) => page.locator('.modal.settings').getByRole('checkbox', { name }).isChecked()))).every(Boolean)
  check('two settings changed at once in two windows both stand, in each window', await until(async () => (await ticked(first)) && (await ticked(second))))
  check('and in the settings written', await until(async () => Object.keys(boxes).every((key) => saved().settings?.[key] === true)), JSON.stringify(saved().settings))
  for (const page of [first, second]) {
    await page.keyboard.press('Escape')
    await page.locator('.modal.settings').waitFor({ state: 'detached' })
  }
  check('each window keeps its own workbench', saved().activeWorkbenchId === 'wb_main' && (await second.locator('.pane .tab-title').first().innerText()) === 'Both at once')

  // A session drawn in both windows: what it prints goes to both, what it printed lately only to the one drawing it anew.
  await second.locator('.sidebar .session', { hasText: 'Renamed in the first' }).click()
  check('the second window draws the first’s session too, from what it printed lately', await until(async () => (await termText(second)).includes('shell-ready s_one')))
  await first.locator('.pane .xterm').first().click()
  await first.keyboard.type('hello from the first\r')
  const printedInBoth = await until(async () => (await termText(first)).includes('said: hello from the first') && (await termText(second)).includes('said: hello from the first'))
  const [a, b] = [await termText(first), await termText(second)]
  check('what it prints shows in both windows', printedInBoth, printedInBoth ? '' : JSON.stringify({ first: a, second: b }))
  check('what it printed lately came once to the window drawing it anew, and not again to the other', count(a, 'shell-ready s_one') === 1 && count(b, 'shell-ready s_one') === 1, `${count(a, 'shell-ready s_one')}, ${count(b, 'shell-ready s_one')}`)
  await shot(second, 'windows-2-drawn-in-both.png')

  // A chat followed in both windows: each follows it on its own, and one that stops leaves the
  // other following.
  const conversation = '11111111-2222-4333-8444-555555555555'
  const record = join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`)
  mkdirSync(dirname(record), { recursive: true })
  let said = 0
  const say = (text) => appendFileSync(record, JSON.stringify({ type: 'assistant', uuid: `a${++said}`, message: { content: [{ type: 'text', text }] } }) + '\n')
  say('first words')
  const follow = (page) =>
    page.evaluate((id) => {
      window.__chatEntries = 0
      window.oyakata.onChatEntries((sessionId, entries) => {
        if (sessionId === 's_chatty') window.__chatEntries += entries.length
      })
      return window.oyakata.watchChat('s_chatty', 'claude', id, 0)
    }, conversation)
  const heard = (page) => page.evaluate(() => window.__chatEntries)
  await follow(first)
  await follow(second)
  check('a chat followed in two windows reaches both', await until(async () => (await heard(first)) >= 1 && (await heard(second)) >= 1))
  say('second words')
  check('and so does what comes next', await until(async () => (await heard(first)) >= 2 && (await heard(second)) >= 2), `${await heard(first)}, ${await heard(second)}`)
  await second.evaluate(() => window.oyakata.unwatchChat('s_chatty'))
  const secondHad = await heard(second)
  say('third words')
  check('one window no longer following leaves the other following', await until(async () => (await heard(first)) >= 3), String(await heard(first)))
  await first.waitForTimeout(1200)
  check('and that one hears no more', (await heard(second)) === secondHad, `${secondHad} then ${await heard(second)}`)
  await first.evaluate(() => window.oyakata.unwatchChat('s_chatty'))
  // Drawn at two sizes: the window coming to the front sets its own, and one at its size already sets nothing.
  const sizesSet = async () => (await app.evaluate(() => globalThis.oyakataTestTerminalSizes?.s_one ?? [])) ?? []
  const before = await sizesSet()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((x, y) => x.id - y.id)[1].setSize(900, 560))
  await until(async () => (await sizesSet()).length > before.length)
  const small = (await sizesSet()).at(-1)
  await first.evaluate(() => window.dispatchEvent(new Event('focus')))
  await until(async () => (await sizesSet()).length > before.length + 1)
  const back = (await sizesSet()).at(-1)
  const large = before.at(-1) ?? back
  check('a terminal drawn smaller in another window takes the size of the window coming to the front', !!small && small !== back && back === large, `${large}, then ${small}, then ${back}`)
  const settled = (await sizesSet()).length
  await first.evaluate(() => window.dispatchEvent(new Event('focus')))
  await first.waitForTimeout(600)
  check('and one coming to the front at the size it has already sets nothing', (await sizesSet()).length === settled, (await sizesSet()).join(' '))

  // Reloaded, a window shows its own workbench still.
  await second.evaluate(() => window.oyakata.menuAction('reload'))
  await second.waitForSelector('.sidebar')
  await second.waitForTimeout(1000)
  check('a window loaded again shows its own workbench', (await second.locator('.pane .tab-title').allInnerTexts()).includes('Both at once') && (await first.locator('.pane .tab-title').first().innerText()) === 'Renamed in the first')

  // Closing a window leaves its sessions running; opened again, it draws them anew.
  await second.close()
  check('closing the second window closes it', await until(async () => app.windows().length === 1))
  check('and its sessions run on', await first.evaluate(() => window.oyakata.adoptable('s_two')))
  // Changes made while the page of the new window still loads, whenever they come: what it asks for as it
  // starts is held, and a change is made each time, before what is held is read or after.
  const ways = [
    ['before its state is read', 'state:load', false, 1],
    ['once its state is read, before that comes', 'state:load', true, 1],
    ['once its state has come, before it is used', 'first-run:get', true, 1],
    ['and another as it asks again', 'state:load', true, 2],
  ]
  let third
  for (const [when, channel, readFirst, changes] of ways) {
    await app.evaluate(({ ipcMain }, [channel, readFirst, changes]) => {
      const answer = ipcMain._invokeHandlers.get(channel)
      globalThis.testHeld = 0
      ipcMain._invokeHandlers.set(channel, async (...asked) => {
        if (++globalThis.testHeld === changes) ipcMain._invokeHandlers.set(channel, answer)
        const read = readFirst ? await answer(...asked) : null
        await new Promise((r) => { globalThis.testLetGo = r })
        return readFirst ? read : answer(...asked)
      })
    }, [channel, readFirst, changes])
    const again = app.waitForEvent('window')
    await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
    third = await again
    let name
    for (let n = 1; n <= changes; n++) {
      await until(async () => (await app.evaluate(() => globalThis.testHeld)) === n)
      name = `${channel} ${readFirst} ${n} of ${changes}`
      await rename(first, name)
      await titlesSaved(name)
      await app.evaluate(() => globalThis.testLetGo())
    }
    await third.waitForSelector('.sidebar')
    check(`a change made as a window loads shows in it: ${when}`, await until(async () => (await third.locator('.sidebar').innerText()).includes(name), 3000))
    if (when === ways.at(-1)[0]) break
    await third.close()
    await until(async () => app.windows().length === 1)
  }
  await rename(first, 'Renamed in the first')
  await titlesSaved('Renamed in the first')
  // (The first's session, added to this workbench above, is the tab in front: its own is picked first.)
  await third.locator('.pane .tab', { hasText: 'Both at once' }).click()
  check('opened again, it draws them from what they printed lately', await until(async () => (await termText(third)).includes('shell-ready s_two')), JSON.stringify((await termText(third)).slice(0, 200)))
  check('the first window is not closed by any of it', !first.isClosed() && (await first.locator('.sidebar').count()) === 1)

  // Quitting with two windows open: the next launch opens both again, each with its workbench.
  const kept = () => JSON.parse(readFileSync(join(userData, 'window.json'), 'utf8')).windows.map((w) => w.workbenchId ?? '')
  check('the app closes by itself when quit with two windows open', await closeApp(app, 'two windows'))
  check('the windows open as the app quits are kept, each with its workbench', JSON.stringify(kept()) === '["wb_main","wb_docs"]', JSON.stringify(kept()))
  app = await launch()
  await app.firstWindow()
  check('the next launch opens them again', await until(async () => app.windows().length === 2, 20_000), String(app.windows().length))
  const shows = async () =>
    (await Promise.all(app.windows().map(async (page) => (await page.waitForSelector('.workbench-list li.on .wb-name').catch(() => null)) && (await page.locator('.workbench-list li.on .wb-name').innerText()).trim()))).join(',')
  check('each showing its workbench', await until(async () => (await shows()).split(',').sort().join(',') === 'Docs,Main'), await shows())
  const titles = (await Promise.all(app.windows().map(nativeTitle))).sort()
  check('the windows regain their workbench titles after relaunch', titles.join('|') === [workbenchTitle('Docs'), workbenchTitle('Main')].join('|'), titles.join('|'))
  // One closed while another stays is not opened again.
  const docsWindow = app.windows()[(await shows()).split(',').indexOf('Docs')]
  await docsWindow.close()
  await until(async () => app.windows().length === 1)
  check('a window closed while another stays is not kept', await until(async () => JSON.stringify(kept()) === '["wb_main"]'), JSON.stringify(kept()))

  // A workbench's row: folded, how many sessions it holds; opened, its sessions, each going to it there.
  const main = app.windows()[0]
  const docsRow = main.locator('.workbench-list li', { hasText: 'Docs' }).first()
  check('a workbench’s row is folded at first, saying how many sessions it holds', (await docsRow.locator('.wb-count').innerText()) === '2' && (await main.locator('.wb-sessions').count()) === 0, await docsRow.locator('.wb-count').innerText().catch(() => ''))
  await docsRow.locator('.wb-twisty').click()
  const listed = main.locator('.wb-sessions .session')
  check('opened, it lists its sessions with their status, as the projects do', await until(async () => (await listed.count()) === 2), (await listed.allInnerTexts()).join(' | '))
  check('each with its status', (await listed.allInnerTexts()).every((text) => /Idle|Working|Waiting|Not started|Exited/.test(text)), (await listed.allInnerTexts()).join(' | '))
  await shot(main, 'windows-5-workbench-sessions.png')
  await listed.filter({ hasText: 'Both at once' }).click()
  check('a session in it shows there: the window switches to that workbench and that session', await until(async () => (await main.locator('.workbench-list li.on .wb-name').first().innerText()) === 'Docs' && (await main.locator('.pane .tab.on, .pane .tab[aria-selected="true"]').first().innerText().catch(() => '')).includes('Both at once')), await main.locator('.workbench-list li.on .wb-name').first().innerText())
  check('switching workbenches updates the native title', await until(async () => (await nativeTitle(main)) === workbenchTitle('Docs')))
  // In the workbench another window shows: that window shows it, and this one stays.
  await main.waitForTimeout(300)
  const mainOpened = app.waitForEvent('window')
  await main.evaluate(() => window.oyakata.openWindow('wb_main'))
  const other = await mainOpened
  await other.waitForSelector('.sidebar')
  const mainRow = main.locator('.workbench-list li', { hasText: 'Main' }).first()
  await mainRow.locator('.wb-twisty').click()
  await main.locator('.wb-sessions .session', { hasText: 'Renamed in the first' }).first().click()
  await main.waitForTimeout(600)
  check('one in a workbench another window shows goes to that window, and this one stays', (await main.locator('.workbench-list li.on .wb-name').first().innerText()) === 'Docs' && app.windows().length === 2)

  // Rename a workbench from a different window to check that the title follows the shared state.
  await wbRow(other, 'Docs').locator('.workbench').click({ button: 'right' })
  await other.locator('.workbench-menu').getByText('Rename…', { exact: true }).click()
  const workbenchName = other.getByRole('textbox', { name: 'Workbench name' })
  await workbenchName.fill('設計メモ')
  await workbenchName.press('Enter')
  check('renaming from another window updates the right native title', await until(async () => (await nativeTitle(main)) === workbenchTitle('設計メモ') && (await nativeTitle(other)) === workbenchTitle('Main')))
  // A monitor unplugged while the app runs: a window left where no screen shows it comes back to the
  // main one; one a screen still shows stays. The screens are a list given here (the real ones are not touched).
  // Last: it moves and resizes a window, which the checks before it measure.
  {
    // The window is where a real screen can show it: a Mac moves back at once one put outside its screens.
    const main = { x: 0, y: 0, width: 880, height: 1040 }
    const right = { x: 880, y: 0, width: 2560, height: 1400 }
    const boundsAfter = (screens, at) => app.evaluate(({ BrowserWindow }, { screens, at }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w.setBounds(at)
      globalThis.oyakataBringWindowsIntoReach(screens)
      return w.getBounds()
    }, { screens, at })
    const at = { x: 940, y: 100, width: 800, height: 500 }
    const stays = await boundsAfter([main, right], at)
    check('a window a screen still shows is left where it is', stays.x === 940 && stays.y === 100, JSON.stringify(stays))
    const moved = await boundsAfter([main], at)
    check('one on the screen that was unplugged comes back to the main one', moved.x >= 0 && moved.x + moved.width <= 880 && moved.y >= 0 && moved.y + moved.height <= 1040, JSON.stringify(moved))
  }
} finally {
  check('the app closes at the end', await closeApp(app, 'windows end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
