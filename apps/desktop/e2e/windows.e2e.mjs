// End-to-end check of several windows: a workbench opened in a window of its own shows there,
// while the first window keeps its own; a change made in one window shows in the other; a session
// drawn in both gets what it prints in both, and the window that draws it anew gets what it printed
// lately alone; closing a window leaves its sessions running, and opening it again draws them anew.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/windows.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)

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
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } },
      { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_2', sessionId: 's_two' } },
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

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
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
  await first.waitForSelector('.sidebar')
  check('the first window draws its workbench’s session', await until(async () => (await termText(first)).includes('shell-ready s_one')), JSON.stringify((await termText(first)).slice(0, 300)))

  // A workbench in a window of its own.
  const opened = app.waitForEvent('window')
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  const second = await opened
  await second.waitForSelector('.sidebar')
  check('opening a workbench in a new window makes a second window', app.windows().length === 2)
  check('which shows that workbench’s session', await until(async () => (await termText(second)).includes('shell-ready s_two')))
  check('while the first shows its own still', (await first.locator('.pane .tab-title').first().innerText()) === 'One' && (await second.locator('.pane .tab-title').first().innerText()) === 'Two')
  await shot(second, 'windows-1-second-window.png')
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  await first.waitForTimeout(800)
  check('opening the same workbench again makes no other window', app.windows().length === 2, String(app.windows().length))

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
  check('and in the state written', await until(async () => saved().sessions.map((s) => s.title).sort().join('|') === 'Both at once|Renamed in the first'), saved().sessions.map((s) => s.title).join('|'))
  check('each window keeps its own workbench', saved().activeWorkbenchId === 'wb_main' && (await second.locator('.pane .tab-title').first().innerText()) === 'Both at once')

  // A session drawn in both windows: what it prints goes to both, what it printed lately only to the one drawing it anew.
  await second.locator('.sidebar .session', { hasText: 'Renamed in the first' }).click()
  check('the second window draws the first’s session too, from what it printed lately', await until(async () => (await termText(second)).includes('shell-ready s_one')))
  await first.locator('.pane .xterm').first().click()
  await first.keyboard.type('hello from the first\r')
  check('what it prints shows in both windows', await until(async () => (await termText(first)).includes('said: hello from the first') && (await termText(second)).includes('said: hello from the first')))
  const [a, b] = [await termText(first), await termText(second)]
  check('what it printed lately came once to the window drawing it anew, and not again to the other', count(a, 'shell-ready s_one') === 1 && count(b, 'shell-ready s_one') === 1, `${count(a, 'shell-ready s_one')}, ${count(b, 'shell-ready s_one')}`)
  await shot(second, 'windows-2-drawn-in-both.png')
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
  const again = app.waitForEvent('window')
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  const third = await again
  await third.waitForSelector('.sidebar')
  // (The first's session, added to this workbench above, is the tab in front: its own is picked first.)
  await third.locator('.pane .tab', { hasText: 'Both at once' }).click()
  check('opened again, it draws them from what they printed lately', await until(async () => (await termText(third)).includes('shell-ready s_two')), JSON.stringify((await termText(third)).slice(0, 200)))
  check('the first window is not closed by any of it', !first.isClosed() && (await first.locator('.sidebar').count()) === 1)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
