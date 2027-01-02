// End-to-end check of a window that is never drawn: its page is loaded and works, but gets no frame. A window
// is made anew in its place, once, with the same workbench, the half-written message and the terminal as it
// was, and with no agent started again. Its page is kept from its frames here, as it cannot be made to happen.
//
//   pnpm build && node e2e/not-drawn.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. Claude Code is a stand-in that takes messages and answers nothing.

import { _electron as electron } from 'playwright-core'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}

const userData = tempFolder('not-drawn-')
const work = join(userData, 'work')
mkdirSync(work)
const starts = join(userData, 'starts')
writeFileSync(starts, '')
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
// Not a question of the app's own, such as how much is used.
if (args.includes('--input-format')) appendFileSync(${JSON.stringify(starts)}, 'x')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
  }
})
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb_two',
  workbenches: [
    { id: 'wb_one', name: 'One', layout: { kind: 'pane', id: 'p_one', sessionId: null } },
    { id: 'wb_two', name: 'Two', layout: { kind: 'split', id: 'n', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_chat', sessionId: 's-chat' }, { kind: 'pane', id: 'p_shell', sessionId: 's-shell' }] } },
  ],
  sessions: [
    { id: 's-chat', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, launch: { permission: 'default' }, chosenPermission: 'default' },
    { id: 's-shell', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 2 },
  ],
  settings: { commands: { claude: `node '${script}'` } },
}))

const app = await electron.launch({
  executablePath: electronPath, args: [appDir, ...rootArgs],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-config') },
})
try {
  let page = await app.firstWindow({ timeout: 30_000 })
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ id: w.id, title: w.getTitle() })))
  const log = () => readFileSync(join(userData, 'logs', 'main.log'), 'utf8')
  const times = (words) => log().split(words).length - 1
  const box = () => page.locator('.chat[data-session-id="s-chat"] .composer textarea')
  const screen = () => page.locator('.pane[data-pane-id="p_shell"] .xterm-rows').first().innerText()
  const type = async (line) => {
    await page.locator('.pane[data-pane-id="p_shell"] .xterm').first().click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }
  /** The page loads again and gets no frame: this once, or whatever window loads it. */
  await app.context().addInitScript(() => {
    const without = localStorage.getItem('test-no-frames')
    if (!without) return
    if (without === 'once') localStorage.removeItem('test-no-frames')
    window.requestAnimationFrame = () => 0
  })
  const loadWithoutFrames = async (which) => {
    await page.evaluate((w) => localStorage.setItem('test-no-frames', w), which)
    await page.reload()
  }

  await box().waitFor({ timeout: 30_000 })
  await until(async () => /\S/.test(await screen()))
  await until(() => box().isEnabled())
  await sleep(1500)
  await type(process.platform === 'win32' ? '$here = "same shell"' : 'here="same shell"')
  await box().fill('What I was writing')
  await sleep(1500)
  const [first] = await windows()
  const startsBefore = readFileSync(starts, 'utf8').length
  await sleep(8000)
  check('a window that is drawn stays', (await windows())[0]?.id === first.id && times('made anew') === 0)

  // As on a computer that has only just started: no window is drawn yet, so a new one would not be either.
  await app.evaluate(({ app }) => {
    globalThis.oyakataTestTried = 0
    globalThis.oyakataTestNoneDrawn = true
    app.on('browser-window-created', (_event, w) => {
      const emit = w.emit
      globalThis.oyakataTestTried++
      w.emit = (name, ...args) => name === 'ready-to-show' && globalThis.oyakataTestNoneDrawn ? false : emit.call(w, name, ...args)
    })
  })
  const old = page
  await loadWithoutFrames('once')
  const tried = await until(() => app.evaluate(() => globalThis.oyakataTestTried > 0))
  await sleep(5000)
  check('a window is left as it is while no other is drawn either', tried && (await windows()).some((w) => w.id === first.id) && times('made anew') === 0, JSON.stringify([tried, ...(await windows())]))
  await app.evaluate(() => { globalThis.oyakataTestNoneDrawn = false })
  check('a window that is not drawn is made anew', await until(async () => { const all = await windows(); return all.length === 1 && all[0].id !== first.id }), JSON.stringify(await windows()))
  const [second] = await windows()
  check('it shows the workbench of the one before', await until(async () => (await windows())[0].title === first.title) && first.title.startsWith('Two'), JSON.stringify([first, ...(await windows())]))
  // The driver may hear of the new window's page after the app has it: not the old one's page.
  await until(() => {
    const anew = app.windows().find((w) => w !== old && !w.isClosed())
    if (anew) page = anew
    return !!anew
  })
  await box().waitFor({ timeout: 30_000 })
  check('with the message half written', await until(async () => await box().inputValue() === 'What I was writing'), await box().inputValue())
  await until(async () => /\S/.test(await screen()))
  await type('echo "still $here"')
  check('and the terminal that ran on', await until(async () => (await screen()).includes('still same shell')), (await screen()).slice(-300))
  check('no agent was started again', readFileSync(starts, 'utf8').length === startsBefore, `${startsBefore} then ${readFileSync(starts, 'utf8').length}`)
  check('the log says so in one line', times('A window that was never drawn is made anew') === 1)
  await sleep(8000)
  check('the new one is drawn, and stays', (await windows())[0]?.id === second.id)

  // Should the new one not be drawn either, it is left as it is.
  await loadWithoutFrames('always')
  check('the log says when the new one is not drawn either', await until(() => times('The window made anew was not drawn either') === 1))
  await sleep(12_000)
  check('and it is not made anew over and over', (await windows())[0]?.id === second.id && times('The window made anew was not drawn either') === 1, JSON.stringify(await windows()))
} catch (error) {
  failed++
  console.log(`FAIL the check stopped: ${error instanceof Error ? error.stack : error}`)
} finally {
  if (failed) console.log(readFileSync(join(userData, 'logs', 'main.log'), 'utf8').split('\n').slice(-30).join('\n'))
  await app.close().catch(() => {})
}
process.exit(failed ? 1 : 0)
