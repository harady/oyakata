// End-to-end check of the terminal tools and the chips that follow the agent:
// finding text in a terminal (Ctrl+F), links in it (files and web addresses),
// the shell Shell sessions start, the chips taking up what the agent changes
// itself (model, effort, fast mode, permission mode), its context usage, and
// picking menu items by number.
//
//   pnpm build && node e2e/terminal.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The Claude Code session runs a stand-in
// that reports like Claude Code's status line (posting to the relay's address
// in the settings file it is given) and draws its permission mode line.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { COMMAND, command, shownKeys } from './commandKey.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'cache', 'model-catalog'), { recursive: true })
// Claude Code's model catalog: the newest of each family by alias, and one older model (under Other model).
const levels = ['low', 'medium', 'high']
const entry = (id, name, short, section) => ({ id, name, short_name: short, section, runtime: { effort_levels: levels, default_effort: 'medium' } })
writeFileSync(
  join(claudeHome, 'cache', 'model-catalog', 'test-org-0000-cc.json'),
  JSON.stringify({
    version: 2,
    catalog: {
      surface: 'cc',
      config: {
        id: 'cc',
        // Fast mode works for the models with an entry for it: here, Fable alone.
        models: [{ ...entry('claude-fable-5-2', 'Fable 5.2', 'Fable', 'main'), fast_mode: { type: 'toggle', name: 'Fast mode' } }, entry('claude-opus-5-5', 'Opus 5.5', 'Opus', 'main'), entry('claude-sonnet-5-5', 'Sonnet 5.5', 'Sonnet', 'main'), entry('claude-haiku-5-5', 'Haiku 5.5', 'Haiku', 'main'), entry('claude-opus-4-6', 'Opus 4.6', 'Opus', 'overflow')],
        provider_alias_targets: { fable: { default: 'claude-fable-5-2' }, opus: { default: 'claude-opus-5-5' }, sonnet: { default: 'claude-sonnet-5-5' }, haiku: { default: 'claude-haiku-5-5' } },
      },
      state: { id: 'cc', model: 'claude-opus-5-5' },
    },
  }),
)
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
// The sign-in and version checks get an answer at once.
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true,"apiProvider":"firstParty"}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
// The relay's address is in the status line script the app wrote for this session.
const script = /'([^']+)'/.exec(settings.statusLine?.command ?? '')?.[1]
const endpoint = script ? /["'](http:[^"']+)["']/.exec((readFileSync(script, 'utf8') + (existsSync(script.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(script.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
const report = (model, name, effort, fast, used) =>
  endpoint &&
  fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      session_id: 'stand-in',
      model: { id: model, display_name: name },
      effort: { level: effort },
      fast_mode: fast,
      context_window: { context_window_size: 200000, current_usage: { input_tokens: used, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, used_percentage: Math.round(used / 2000) },
    }),
  }).catch(() => {})
const MODES = { manual: '⏸ manual mode on', acceptEdits: '⏵⏵ accept edits on (shift+tab to cycle)', plan: '⏸ plan mode on (shift+tab to cycle)', unnamed: '? for shortcuts' }
// As Claude Code draws it: the input box between two rules, then the status line, then the mode, last.
const rule = '─'.repeat(40)
const drawBox = (mode) => process.stdout.write([rule, '❯ ', rule, '  [Opus 5.5]', '  ' + MODES[mode]].join('\\r\\n') + '\\r\\n')
let mode = arg('--permission-mode') ?? 'manual'
process.stdout.write('stand-in agent ready\\r\\n')
drawBox(mode)
void report(arg('--model') ?? 'claude-opus-5-5', 'Opus 5.5', arg('--effort') ?? 'medium', settings.fastMode ?? false, 8000)
// The app's hooks, from the settings file it passes; each names the permission mode, as Claude Code's do.
const hook = (name, said = mode) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  return url && fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', permission_mode: said }) }).catch(() => {})
}
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
let line = ''
process.stdin.on('data', (d) => {
  line += d
  if (!line.includes('\\r')) return
  const said = line.trim()
  line = ''
  if (said === '/context') process.stdout.write('context-report\\r\\n')
  // 'compacted' stands for /compact: the record says what is left, and the status line counts nothing.
  if (said === 'compacted') {
    const dir = process.env.CLAUDE_CONFIG_DIR + '/projects/stand-in'
    const id = '7d3f0c1a-5b2e-4c8d-9a41-6e0b2f9c4d17'
    mkdirSync(dir, { recursive: true })
    appendFileSync(dir + '/' + id + '.jsonl', JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'c1', compactMetadata: { trigger: 'manual', preTokens: 150000, postTokens: 2000 } }) + '\\n')
    void fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: id, model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, context_window: { context_window_size: 200000, current_usage: null, used_percentage: null } }) }).catch(() => {})
  }
  // 'ended' stands for the agent quitting, its shell left open: the program that started it prints this mark.
  if (said === 'ended') process.stdout.write('\\x1b]52741;agent-ended\\x07shell again\\r\\n')
  // 'switch' stands for /model, /effort and /fast run inside the agent.
  if (said === 'switch') void report('claude-sonnet-5', 'Sonnet 5', 'high', true, 30000)
  // 'shift-tab' and 'plan-mode' stand for Shift+Tab: the next mode, drawn under the input box.
  if (said === 'shift-tab' || said === 'plan-mode') drawBox((mode = said === 'shift-tab' ? 'acceptEdits' : 'plan'))
  // 'unnamed' stands for a version that names no mode in its default (Manual): only the hint.
  if (said === 'unnamed') drawBox('unnamed')
  // A line of the conversation that holds a mode's words, above the box.
  if (said === 'quote') {
    process.stdout.write('+  ⏵⏵ bypass permissions on\\r\\n')
    drawBox(mode)
  }
  // Hooks naming a mode the agent does not run in (anything can post to them).
  if (said === 'lie') void hook('UserPromptSubmit', 'bypassPermissions')
  // A prompt: a whole turn, with the hooks around it.
  if (said === 'prompt') {
    void hook('UserPromptSubmit')
    setTimeout(() => void hook('Stop'), 300)
  }
})
`,
)
// A script a program's output might name: a link to it must not run it.
const runnable = join(userData, process.platform === 'win32' ? 'setup.cmd' : 'setup.sh')
writeFileSync(runnable, process.platform === 'win32' ? '@echo should never run\r\n' : 'echo should never run\n')
// A script in a language that may be installed, and (on Windows) a kind the computer runs by its PATHEXT.
const script = join(userData, 'tool.py')
writeFileSync(script, 'print("should never run")\n')
const pathExtFile = join(userData, 'thing.oyktest')
writeFileSync(pathExtFile, 'should never run\n')
// A file in a folder named as web frameworks do, and one a `grep -n` context line names.
const bracketed = join(userData, 'app', '[id]', 'page.tsx')
mkdirSync(dirname(bracketed), { recursive: true })
writeFileSync(bracketed, 'export default function Page() {}\n')
const grepped = join(userData, 'found.txt')
writeFileSync(grepped, Array.from({ length: 20 }, (_, i) => `line ${i + 1}\n`).join(''))
// Names a context line could be read from two ways: a file called by the whole text is that file.
const reportDir = join(userData, 'reports')
mkdirSync(reportDir)
writeFileSync(join(reportDir, 'report'), 'a file that is only the start of the other name\n'.repeat(5))
writeFileSync(join(reportDir, 'report-2024-final.md'), 'the whole name\n')
const numberedDir = join(userData, 'folder-1-test')
mkdirSync(numberedDir)
const numberedFile = join(numberedDir, 'notes.txt')
writeFileSync(numberedFile, Array.from({ length: 20 }, (_, i) => `row ${i + 1}\n`).join(''))
const shellCommand = process.platform === 'win32' ? 'cmd.exe /k echo custom-shell-ready' : `sh -c "echo custom-shell-ready; exec sh"`
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_shell', vendor: 'shell', cwd: repo, title: 'A shell', createdAt: 1, lastActiveAt: RECENT + 101 },
      { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Agent work', createdAt: 2, lastActiveAt: RECENT + 102 },
      // Left running without asking (the agent said so), though a person chose asking first.
      { id: 's_capped', vendor: 'claude', cwd: repo, title: 'Capped', createdAt: 3, lastActiveAt: RECENT + 103, launch: { permission: 'bypassPermissions' }, chosenPermission: 'manual' },
    ],
    chosenPermissions: true,
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_shell', tabs: ['s_shell', 's_claude', 's_capped'] } }],
    activeWorkbenchId: 'wb_main',
    settings: {
      // Double quotes: on Windows its sign-in check runs in cmd.exe, which takes no others.
      commands: { claude: `node "${agent}"` },
      shell: shellCommand,
      recentModels: { claude: ['missing-model', 'sonnet', 'claude-opus-4-6', 'older-b', 'older-c'], codex: ['codex-model'] },
    },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const launchOf = (id) => saved().sessions.find((s) => s.id === id)?.launch ?? {}
const settle = (page, ms = 700) => page.waitForTimeout(ms)
const until = async (page, fn, timeout = 8000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: join(userData, 'codex-home'), ...(process.platform === 'win32' ? { PATHEXT: `${process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD'};.OYKTEST` } : {}) },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const rows = () => page.locator('.pane .pane-body:not(.hidden) .xterm-rows').innerText()

try {
  // The shell Shell sessions start comes from the settings.
  await page.waitForSelector('.pane .xterm')
  check('a Shell session starts the shell chosen in the settings', await until(page, async () => (await rows()).includes('custom-shell-ready')), (await rows()).slice(0, 120))
  await page.locator('.pane .xterm-helper-textarea').first().focus()

  // Ctrl+F finds in the terminal.
  await page.keyboard.press(command('Control+KeyF'))
  const search = page.locator('.terminal-search')
  check('Ctrl+F opens a search box over the terminal', await search.waitFor({ timeout: 5000 }).then(() => true, () => false))
  check('with the keyboard in it', await page.evaluate(() => document.activeElement?.closest('.terminal-search') !== null))
  await page.keyboard.type('custom-shell')
  check('typing finds and counts the matches', await until(page, async () => /^\d+ \/ \d+$/.test(await search.locator('.ts-count').innerText())), await search.locator('.ts-count').innerText())
  await page.keyboard.type('-nowhere')
  check('and says when there are none', await until(page, async () => (await search.locator('.ts-count').innerText()) === 'No results'))
  await shot('terminal-1-search.png')
  await page.keyboard.press('Escape')
  check('Esc closes it', await until(page, async () => (await search.count()) === 0))
  check('and gives the keyboard back to the terminal', await page.evaluate(() => document.activeElement?.closest('.xterm') !== null))

  // The terminal says what it is to the programs in it.
  // (This terminal runs cmd on Windows.)
  await page.keyboard.type(process.platform === 'win32' ? 'echo ENV=%TERM_PROGRAM%/%FORCE_HYPERLINK%/%COLORTERM%=END\r' : 'echo "ENV=$TERM_PROGRAM/$FORCE_HYPERLINK/$COLORTERM=END"\r')
  const envSaid = async () => /ENV=Oyakata\/1\/truecolor=END/.test(await page.evaluate(() => document.querySelector('.pane .pane-body:not(.hidden) .xterm-rows')?.textContent ?? ''))
  let saidEnv = false
  for (let i = 0; i < 50 && !(saidEnv = await envSaid()); i++) await page.waitForTimeout(200)
  check('the terminal names itself to the programs in it (TERM_PROGRAM, FORCE_HYPERLINK, COLORTERM)', saidEnv)

  // Links in the output: right-click a file or click a web address to see its actions.
  const echoedLine ='apps/desktop/package.json https://example.com/docs'
  await page.keyboard.type(`echo ${echoedLine}\r`)
  // Where a piece of the echoed line is drawn on the screen.
  const pointAt = (needle, line = echoedLine) =>
    page.evaluate(
      ([line, needle]) => {
        const row = [...document.querySelectorAll('.pane .pane-body:not(.hidden) .xterm-rows > div')].find((d) => d.textContent.startsWith(line))
        if (!row) return null
        let offset = row.textContent.indexOf(needle) + 2
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (offset < n.textContent.length) {
            const range = document.createRange()
            range.setStart(n, offset)
            range.setEnd(n, offset + 1)
            const b = range.getBoundingClientRect()
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
          }
          offset -= n.textContent.length
        }
        return null
      },
      [line, needle],
    )
  await until(page, async () => (await pointAt('apps')) !== null)
  const filePoint = await pointAt('apps')
  const host = page.locator('.pane .term-host').first()
  const fileEditors = await page.evaluate(() => window.oyakata.editors())
  await page.mouse.move(filePoint.x, filePoint.y)
  check('a file the output names is a link', await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000))
  await page.mouse.click(filePoint.x, filePoint.y, { button: 'right' })
  const linkMenu = page.locator('.link-menu')
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await linkMenu.getByText('Open in VS Code', { exact: true }).waitFor({ timeout: 4000 })
  const fileItems = await linkMenu.locator('.mi-label').allInnerTexts()
  const revealFile = process.platform === 'win32' ? 'Reveal in File Explorer' : process.platform === 'darwin' ? 'Reveal in Finder' : 'Open containing folder'
  const editorActions = fileEditors.map((editor) => `Open in ${editor.label}`)
  const expectedFileItems = ['Open file', ...editorActions, revealFile, 'Copy', 'Copy path', 'Copy relative path', 'Copy file name', 'Quick commands…']
  check('right-click offers the file actions and quick commands', fileItems.join(',') === expectedFileItems.join(','), fileItems.join(','))
  // The arrows move in it as in every other menu.
  await linkMenu.locator('.menu-item').first().focus()
  await page.keyboard.press('ArrowDown')
  const arrowedTo = await page.evaluate(() => document.activeElement?.closest('.link-menu .menu-item')?.querySelector('.mi-label')?.textContent ?? '')
  check('ArrowDown moves to the next item of the link menu', arrowedTo === expectedFileItems[1], arrowedTo)
  await linkMenu.locator('.menu-item', { hasText: 'Copy path' }).click()
  check('Copy path copies its full path', (await app.evaluate(() => globalThis.oyakataTestClipboard)) === join(repo, 'apps', 'desktop', 'package.json'), await app.evaluate(() => globalThis.oyakataTestClipboard))
  // Back over the link (the menu took the pointer), then its menu again.
  // In steps, as a hand moves it: one jump is not seen as coming over the link.
  await page.mouse.move(filePoint.x, filePoint.y - 40)
  await page.mouse.move(filePoint.x, filePoint.y, { steps: 5 })
  await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
  await page.mouse.click(filePoint.x, filePoint.y, { button: 'right' })
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await linkMenu.locator('.menu-item', { hasText: 'Copy relative path' }).click()
  check('Copy relative path copies it from the session’s folder', (await app.evaluate(() => globalThis.oyakataTestClipboard)) === join('apps', 'desktop', 'package.json'), await app.evaluate(() => globalThis.oyakataTestClipboard))
  // A file named with a line and a column opens the editor there.
  const placedLine = 'apps/desktop/package.json:3:5'
  await host.click({ position: { x: 4, y: 4 } })
  await page.keyboard.type(`echo ${placedLine}\r`)
  await until(page, async () => (await pointAt('apps', placedLine)) !== null)
  const placedPoint = await pointAt('apps', placedLine)
  await page.mouse.move(placedPoint.x, placedPoint.y - 40)
  await page.mouse.move(placedPoint.x, placedPoint.y, { steps: 5 })
  await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
  await page.mouse.click(placedPoint.x, placedPoint.y, { button: 'right' })
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  await linkMenu.getByText('Open in VS Code', { exact: true }).click()
  check('a file named with a line and column opens the editor at them',
    await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestOpened))?.how === 'opened in VS Code at 3:5', 4000),
    JSON.stringify(await app.evaluate(() => globalThis.oyakataTestOpened)))
  const urlPoint = await pointAt('https')
  await page.mouse.move(urlPoint.x, urlPoint.y)
  check('pointing at a web address shows how it opens and where it goes',
    await until(page, async () => (await host.getAttribute('title')) === 'Click for link actions\nhttps://example.com/docs', 4000),
    await host.getAttribute('title'))
  await page.mouse.click(urlPoint.x, urlPoint.y)
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  const urlItems = await linkMenu.locator('.mi-label').allInnerTexts()
  check('clicking a web address offers its link actions and quick commands', urlItems.join(',') === 'Open link,Open in Oyakata,Copy link,Quick commands…', urlItems.join(','))
  await linkMenu.locator('.menu-item', { hasText: 'Copy link' }).click()
  check('Copy link copies it', (await app.evaluate(() => globalThis.oyakataTestClipboard)) === 'https://example.com/docs')
  check('copying the URL keeps its terminal link menu open', await linkMenu.isVisible())
  await page.keyboard.press('Escape')
  check('Escape still dismisses the link menu', (await linkMenu.count()) === 0)
  // A link a program marks (OSC 8) shows other words than where it goes: the hint says where.
  await page.locator('.pane .pane-body:not(.hidden) .xterm-helper-textarea').focus()
  await page.keyboard.type(`node -e "process.stdout.write('\\x1b]8;;https://example.org/real-target\\x07Manual\\x1b]8;;\\x07\\n')"\r`)
  await until(page, async () => (await pointAt('Man', 'Manual')) !== null, 8000)
  const markedPoint = await pointAt('Man', 'Manual')
  check('a marked link is drawn', markedPoint !== null,
    await page.evaluate(() => [...document.querySelectorAll('.pane .pane-body:not(.hidden) .xterm-rows > div')].map((d) => d.textContent.trimEnd()).filter(Boolean).slice(-6).join(' / ')))
  if (markedPoint) {
    await page.mouse.move(markedPoint.x, markedPoint.y)
    check('a link marked with other words says where it goes',
      await until(page, async () => (await host.getAttribute('title')) === 'Click for link actions\nhttps://example.org/real-target', 4000),
      await host.getAttribute('title'))
    await page.mouse.move(0, 0)
  }
  const setUrlClick = async (value) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Terminal', exact: true }).click()
    const setting = page.getByRole('combobox', { name: 'Terminal URL clicks', exact: true })
    await setting.selectOption(value)
    await page.keyboard.press('Escape')
    await page.mouse.move(urlPoint.x, urlPoint.y - 30)
    await page.mouse.move(urlPoint.x, urlPoint.y, { steps: 5 })
  }
  await setUrlClick('modifier')
  await page.mouse.click(urlPoint.x, urlPoint.y)
  check('modifier-only links ignore plain clicks', (await linkMenu.count()) === 0 &&
    (await app.evaluate(() => globalThis.oyakataTestOpened)) !== 'https://example.com/docs')
  await page.keyboard.down(COMMAND)
  await page.mouse.click(urlPoint.x, urlPoint.y)
  await page.keyboard.up(COMMAND)
  check('modifier-click opens the URL in modifier-only mode',
    await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestOpened)) === 'https://example.com/docs'))
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  await setUrlClick('open')
  await page.mouse.click(urlPoint.x, urlPoint.y)
  check('direct mode opens the URL on a plain click',
    await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestOpened)) === 'https://example.com/docs'))
  await page.locator('.pane .tab.on', { hasText: 'A shell' }).click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitem', { name: 'Copy', exact: true }).hover()
  await page.locator('.tab-menu').getByRole('menuitemradio', { name: 'Copy session ID', exact: true }).click()
  check('the terminal tab copies the session identifier used by the app',
    await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestClipboard)) === 's_shell'))
  // Ctrl+click opens a file in the editor. Its menu opens it in another app, but one that would run when opened (a script, a program) is only shown in its folder.
  const ctrlClick = async (point) => {
    // The link is known once the pointer is on it (whether the file is there is asked first).
    await page.mouse.move(point.x, point.y - 3)
    await page.mouse.move(point.x, point.y)
    await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
    await page.keyboard.down(COMMAND)
    await page.mouse.click(point.x, point.y)
    await page.keyboard.up(COMMAND)
    await settle(page, 500)
    return app.evaluate(() => globalThis.oyakataTestOpened)
  }
  const openFromMenu = async (point) => {
    await page.mouse.move(point.x, point.y - 3)
    await page.mouse.move(point.x, point.y)
    await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
    await linkMenu.getByText('Open file', { exact: true }).click()
    await settle(page, 500)
    return app.evaluate(() => globalThis.oyakataTestOpened)
  }
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  const opened = await ctrlClick(await pointAt('apps'))
  const fileTab = page.locator('.pane .tab.file-tab', { hasText: 'package.json' })
  check('Ctrl+click opens a file in the editor, not in another app', (await until(page, async () => (await fileTab.count()) === 1, 8000)) && opened === undefined, JSON.stringify(opened))
  await fileTab.locator('.tab-x').click()
  await page.locator('.pane .tab', { hasText: 'A shell' }).click()
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type(`echo ${runnable}\r`)
  await until(page, async () => (await pointAt('setup', runnable)) !== null)
  const shown = await openFromMenu(await pointAt('setup', runnable))
  check('a script is only shown in its folder, never run', shown?.how === 'shown in its folder' && shown.path === runnable, JSON.stringify(shown))
  for (const [file, name] of [
    [script, 'a Python script'],
    ...(process.platform === 'win32' ? [[pathExtFile, 'a kind of file Windows runs (PATHEXT)']] : []),
  ]) {
    await page.locator('.pane .xterm-helper-textarea').first().focus()
    await page.keyboard.type(`echo ${file}\r`)
    const needle = file.split(/[\\/]/).pop().split('.')[0]
    await until(page, async () => (await pointAt(needle, file)) !== null)
    const how = await openFromMenu(await pointAt(needle, file))
    check(`${name} is only shown in its folder too`, how?.how === 'shown in its folder' && how.path === file, JSON.stringify(how))
  }

  // A name with brackets in it is a link to that file.
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type(`echo ${bracketed}\r`)
  await until(page, async () => (await pointAt('page', bracketed)) !== null)
  const bracketedOpened = await openFromMenu(await pointAt('page', bracketed))
  check('a path with [brackets] in a folder name opens that file', bracketedOpened?.how === 'opened' && bracketedOpened.path === bracketed, JSON.stringify(bracketedOpened))
  // A `grep -n` context line (file-12-text) opens the file at that line.
  const contextLine = `${grepped}-12-line 12`
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type(`echo ${contextLine}\r`)
  await until(page, async () => (await pointAt('found', contextLine)) !== null)
  const contextPoint = await pointAt('found', contextLine)
  await page.mouse.move(contextPoint.x, contextPoint.y - 40)
  await page.mouse.move(contextPoint.x, contextPoint.y, { steps: 5 })
  await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
  await page.mouse.click(contextPoint.x, contextPoint.y, { button: 'right' })
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  await linkMenu.getByText('Open in VS Code', { exact: true }).click()
  const atLine = await until(page, async () => /^opened in VS Code at 12(:1)?$/.test((await app.evaluate(() => globalThis.oyakataTestOpened))?.how ?? ''), 4000)
  check('a grep -n context line opens its file at that line', atLine, JSON.stringify(await app.evaluate(() => globalThis.oyakataTestOpened)))
  await page.keyboard.press('Escape')
  // A file called by the whole text is that file, though its start is a file too.
  const wholeName = join(reportDir, 'report-2024-final.md')
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type(`echo ${wholeName}\r`)
  await until(page, async () => (await pointAt('report', wholeName)) !== null)
  const wholeOpened = await openFromMenu(await pointAt('report', wholeName))
  check('a file named report-2024-final.md is opened as that, not as line 2024 of report', wholeOpened?.how === 'opened' && wholeOpened.path === wholeName, JSON.stringify(wholeOpened))
  // The same two files, as `grep -nH -B1` prints the first one's context line.
  const wholeContext = `${wholeName}-12-time:42`
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type(`echo ${wholeContext}\r`)
  await until(page, async () => (await pointAt('report', wholeContext)) !== null)
  const wholeContextPoint = await pointAt('report', wholeContext)
  await page.mouse.move(wholeContextPoint.x, wholeContextPoint.y - 40)
  await page.mouse.move(wholeContextPoint.x, wholeContextPoint.y, { steps: 5 })
  await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
  await page.mouse.click(wholeContextPoint.x, wholeContextPoint.y, { button: 'right' })
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  await linkMenu.getByText('Open in VS Code', { exact: true }).click()
  const wholeAt = await until(page, async () => /^opened in VS Code at 12(:1)?$/.test((await app.evaluate(() => globalThis.oyakataTestOpened))?.how ?? ''), 4000)
  check('a context line of report-2024-final.md opens that file at its line, not report at line 2024', wholeAt && (await app.evaluate(() => globalThis.oyakataTestOpened))?.path === wholeName, JSON.stringify(await app.evaluate(() => globalThis.oyakataTestOpened)))
  await page.keyboard.press('Escape')
  // A number between dashes in a folder name, and a colon and a number in the text after the line marker.
  const numberedLine = `${numberedFile}-12-time:42`
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type(`echo ${numberedLine}\r`)
  await until(page, async () => (await pointAt('notes', numberedLine)) !== null)
  const numberedPoint = await pointAt('notes', numberedLine)
  await page.mouse.move(numberedPoint.x, numberedPoint.y - 40)
  await page.mouse.move(numberedPoint.x, numberedPoint.y, { steps: 5 })
  await until(page, async () => (await host.getAttribute('title')) === shownKeys('Ctrl+click to open'), 4000)
  await page.mouse.click(numberedPoint.x, numberedPoint.y, { button: 'right' })
  await linkMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  await linkMenu.getByText('Open in VS Code', { exact: true }).click()
  const numberedAt = await until(page, async () => /^opened in VS Code at 12(:1)?$/.test((await app.evaluate(() => globalThis.oyakataTestOpened))?.how ?? ''), 4000)
  check('a context line in a folder named with a number between dashes opens at its line', numberedAt, JSON.stringify(await app.evaluate(() => globalThis.oyakataTestOpened)))
  await page.keyboard.press('Escape')

  await page.locator('.pane .xterm-helper-textarea').first().focus()
  const shellKeys = await page.locator('.xterm-helper-textarea:focus').evaluateHandle((input) => {
    const keys = []
    input.addEventListener('keydown', (event) => {
      if (event.altKey && (event.code === 'KeyB' || event.code === 'KeyM')) keys.push(event.code)
    }, true)
    return keys
  })
  await page.keyboard.press('Alt+KeyB')
  await page.keyboard.press('Alt+KeyM')
  const received = await shellKeys.jsonValue()
  await shellKeys.dispose()
  check('Alt+M reaches the plain shell without opening the model menu',
    received.join(',') === 'KeyB,KeyM' && (await page.locator('.options-menu[aria-label="Model and effort"]').count()) === 0,
    received.join(','))

  // The agent's chips follow what it reports about itself (its first report waits for it to start,
  // which can take a while when the computer is busy).
  await page.locator('.pane .tab', { hasText: 'Agent work' }).click()
  const contextChip = page.locator('.context-chip')
  check('the context in use shows next to the chips', await until(page, async () => (await contextChip.count()) > 0 && (await contextChip.innerText()).trim() === '4%', 20_000))
  await contextChip.click()
  await shot('terminal-context.png')
  const contextNote = await page.locator('.options-menu .menu-note').innerText()
  check('its menu says how many tokens, and offers to compact', contextNote === '8,000 of 200k tokens of context used' && (await page.locator('.options-menu .menu-item', { hasText: 'Compact the conversation' }).count()) === 1, contextNote)
  const details = page.locator('.options-menu .menu-item', { hasText: 'See what fills it' })
  check('the terminal offers the context report', (await details.innerText()).includes('/context'))
  await details.click()
  check('the menu closes and the terminal receives /context', await until(page, async () =>
    (await details.count()) === 0 && (await rows()).includes('context-report')))
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type('compacted\r')
  check('after compacting, the chip shows what is left before any reply', await until(page, async () => (await contextChip.innerText()).trim() === '1%'), await contextChip.innerText().catch(() => 'none'))
  await contextChip.click()
  const leftNote = await page.locator('.options-menu .menu-note').innerText()
  check('and its menu says it is not the full count yet', leftNote === 'About 2,000 of 200k tokens after compacting. The next reply gives the full count.', leftNote)
  await page.keyboard.press('Escape')
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type('switch\r')
  const modelChip = page.locator('.model-chip')
  check('a model, effort and fast mode changed in the agent show on the chip', await until(page, async () => (await modelChip.innerText()) === 'Sonnet 5 · high · Fast'), await modelChip.innerText())
  check(
    'and become the session’s launch options',
    await until(page, async () => JSON.stringify(launchOf('s_claude')) === '{"model":"claude-sonnet-5","effort":"high","fast":true}'),
    JSON.stringify(launchOf('s_claude')),
  )
  check('the terminal keeps the keyboard meanwhile', await page.evaluate(() => document.activeElement?.closest('.xterm') !== null))
  // The chip shows the mode the agent runs in, as its screen shows it (Shift+Tab to Accept edits).
  await page.keyboard.type('shift-tab\r')
  const permissionChip = page.locator('.permission-chip')
  check('the mode on the agent’s screen moves the chip', await until(page, async () => (await permissionChip.innerText()) === 'Accept edits'), await permissionChip.innerText())
  check('and the launch option', await until(page, async () => launchOf('s_claude').permission === 'acceptEdits'))
  // None was chosen: the next start is no looser than the agent's own default, and says so.
  const nextStart = page.locator('.pane-foot .chip-note')
  const noted = async () => (await nextStart.count()) ? await nextStart.innerText() : ''
  check('the next start, no looser than chosen, is noted beside the chip', await until(page, async () => /^Next start: /.test(await noted())), await noted())
  await shot('terminal-2a-next-start.png')
  // What its hooks say of the mode is not taken: anything can post to them in its name.
  await page.keyboard.type('lie\r')
  await settle(page, 1500)
  check('a mode the hooks name alone does not move the chip', (await permissionChip.innerText()) === 'Accept edits' && launchOf('s_claude').permission === 'acceptEdits', `${await permissionChip.innerText()} ${JSON.stringify(launchOf('s_claude'))}`)
  // The same words in the conversation, above the input box, are not the mode.
  await page.keyboard.type('quote\r')
  await settle(page, 1200)
  check('a line of the conversation naming a mode changes nothing', launchOf('s_claude').permission === 'acceptEdits', JSON.stringify(launchOf('s_claude')))
  // A stricter mode on the screen is taken at once, and the next start is the same.
  await page.keyboard.type('plan-mode\r')
  check('a stricter mode on the screen moves the chip at once', await until(page, async () => (await permissionChip.innerText()) === 'Plan mode'), await permissionChip.innerText())
  check('and starts so: nothing is noted', await until(page, async () => (await noted()) === ''), await noted())
  await shot('terminal-2-chips.png')
  // A version that draws no mode line in its default shows only a hint there: that is Manual.
  await page.keyboard.type('unnamed\r')
  check('a footer naming no mode reads as Ask permissions, not Checking', await until(page, async () => (await permissionChip.innerText()) === 'Ask permissions'), await permissionChip.innerText())
  await page.keyboard.type('plan-mode\r')
  await until(page, async () => (await permissionChip.innerText()) === 'Plan mode' && (await noted()) === '')

  // Menus pick an item by its number, once the menu has the keyboard.
  const openByKey = async (key, label) => {
    const menu = page.locator(`.options-menu[aria-label="${label}"]`)
    await page.keyboard.press(key)
    if (!(await menu.waitFor({ timeout: 3000 }).then(() => true, () => false))) {
      // Pressed while the agent was restarting (a chip's last change): once more, and said so.
      console.log(`NOTE the ${label} menu did not open on its key; pressed again`)
      await page.locator('.pane .xterm-helper-textarea').first().focus()
      await page.keyboard.press(key)
      await menu.waitFor({ timeout: 5000 })
    }
    const focused = await until(page, () => page.evaluate(() => document.activeElement?.closest('.options-menu') !== null), 3000)
    if (!focused) console.log(`NOTE the keyboard did not move into the ${label} menu: ${await page.evaluate(() => document.activeElement?.className ?? '')} items=${await menu.locator('.menu-item').count()}`)
    return menu
  }
  await openByKey(command('Control+Shift+KeyM'), 'Permission mode')
  await page.keyboard.press('2')
  check('2 in the permission menu picks the second mode', await until(page, async () => launchOf('s_claude').permission === 'acceptEdits'), JSON.stringify(launchOf('s_claude')))
  // Typing a model ID: its digits are typing, not picks.
  await openByKey(command('Control+Shift+KeyI'), 'Model and effort')
  // Pointed at first, a moment before the click, as a person does: pointing opens it, and the
  // click must not close it again (it did, when the menu had been drawn again in between).
  const otherModel = page.locator('.options-menu .menu-item', { hasText: 'Other model' })
  await otherModel.hover()
  await page.waitForTimeout(300)
  await otherModel.click()
  const modelBox = page.locator('.options-menu input')
  check('pointing at Other model and then clicking it leaves it open', await modelBox.waitFor({ timeout: 5000 }).then(() => true, () => false))
  await modelBox.type('opus[1m]')
  await settle(page, 600)
  check('digits typed into the model ID box are typing', (await modelBox.inputValue()) === 'opus[1m]' && launchOf('s_claude').model === 'claude-sonnet-5', `${await modelBox.inputValue()} ${JSON.stringify(launchOf('s_claude'))}`)
  await page.keyboard.press('Escape')
  const modelMenu = await openByKey(command('Control+Shift+KeyI'), 'Model and effort')
  check('the fast mode switch is in the model menu, on', (await modelMenu.locator('.menu-item[role="menuitemcheckbox"][aria-checked="true"]', { hasText: 'Fast mode' }).count()) === 1)
  await modelMenu.locator('.menu-item', { hasText: 'Fast mode' }).click()
  check('switching it off restarts the agent without it', await until(page, async () => launchOf('s_claude').fast === false && !(await modelChip.innerText()).includes('Fast')), await modelChip.innerText())
  // Just after the restart the menu may still be reading the models: 2 is pressed once the
  // second one is there and the keyboard is in the menu, so it can only mean that model.
  const pickMenu = await openByKey(command('Control+Shift+KeyI'), 'Model and effort')
  await pickMenu.locator('.menu-item[data-digit="2"]').waitFor({ timeout: 10_000 })
  const ready = await until(page, () => page.evaluate(() => document.activeElement?.closest('.options-menu') !== null), 5000)
  if (!ready) console.log(`NOTE the keyboard is not in the model menu: ${await page.evaluate(() => document.activeElement?.className ?? '')}`)
  await page.keyboard.press('2')
  check('2 in the model menu picks the second model', await until(page, async () => launchOf('s_claude').model === 'opus'), JSON.stringify(launchOf('s_claude')))
  // Fast mode does nothing for this model: the switch stays on as set, and nothing says it is fast.
  const switchFast = async (on) => {
    const menu = await openByKey(command('Control+Shift+KeyI'), 'Model and effort')
    const item = menu.locator('.menu-item', { hasText: 'Fast mode' })
    const detail = await item.innerText()
    await item.click()
    await until(page, async () => launchOf('s_claude').fast === on)
    return detail
  }
  const standard = await switchFast(true)
  check('the fast mode switch says so for a model that runs at standard speed all the same', standard.includes('Opus 5.5 runs at standard speed, even with this on'), standard)
  await settle(page, 600)
  check('and the chip does not say Fast beside it', launchOf('s_claude').fast === true && (await modelChip.innerText()).startsWith('Opus 5.5') && !(await modelChip.innerText()).includes('Fast'), await modelChip.innerText())
  await switchFast(false)
  // A model typed in with its window is one of its own in the menu, not the list's model without it.
  await openByKey(command('Control+Shift+KeyI'), 'Model and effort')
  await otherModel.click()
  await modelBox.waitFor({ timeout: 5000 })
  await modelBox.fill('opus[1m]')
  await modelBox.press('Enter')
  check('a model ID typed in and entered is chosen', await until(page, async () => launchOf('s_claude').model === 'opus[1m]'), JSON.stringify(launchOf('s_claude')))
  const typedMenu = await openByKey(command('Control+Shift+KeyI'), 'Model and effort')
  await typedMenu.locator('.menu-item[data-digit="2"]').waitFor({ timeout: 10_000 })
  const checkedNames = await typedMenu.locator('.menu-scroll .menu-item[aria-checked="true"]:not([data-digit]) .mi-label').allInnerTexts()
  const checkedInList = await typedMenu.locator('.menu-scroll .menu-item[aria-checked="true"][data-digit]').count()
  check('a model typed in with its window is the one checked in the menu', checkedInList === 0 && checkedNames.join() === 'opus[1m]', `${checkedInList} in the list; ${checkedNames.join(',')}`)
  await typedMenu.locator('.menu-item[data-digit="2"]').click()
  await until(page, async () => launchOf('s_claude').model === 'opus')

  check('the chosen model is saved first, up to five for its agent',
    await until(page, async () => JSON.stringify(saved().settings?.recentModels) ===
      JSON.stringify({ claude: ['opus', 'missing-model', 'sonnet', 'claude-opus-4-6', 'older-b'], codex: ['codex-model'] })))
  const recentMenu = await openByKey('Alt+KeyM', 'Model and effort')
  const recent = recentMenu.getByRole('group', { name: 'Recent models' })
  await recent.getByRole('menuitemradio').first().waitFor({ timeout: 10_000 })
  const recentLabels = await recent.locator('.mi-label').allInnerTexts()
  await shot('terminal-recent-models.png')
  // The newest of each family is in the list below already; Recent holds only what that list does not.
  check('Alt+M opens the model chip menu with the available recent models the list does not show',
    recentLabels.length === 1 && recentLabels[0] === 'Opus 4.6', recentLabels.join(', '))
  await recent.getByRole('menuitemradio').first().click()
  check('picking a recent model applies it in the usual way and moves it to the top',
    await until(page, async () => launchOf('s_claude').model === 'claude-opus-4-6' && saved().settings?.recentModels?.claude?.[0] === 'claude-opus-4-6'))

  // Saved in a mode looser than a person chose: it starts in the chosen one, and its chip says so.
  await page.locator('.pane .tab', { hasText: 'Capped' }).click()
  check('a session saved looser than chosen starts as chosen', await until(page, async () => launchOf('s_capped').permission === 'manual'), JSON.stringify(launchOf('s_capped')))
  check('and its chip shows that mode, nothing noted', await until(page, async () => (await page.locator('.pane-foot .permission-chip').innerText()) === 'Ask permissions' && (await noted()) === ''), `${await page.locator('.pane-foot .permission-chip').innerText()} ${await noted()}`)

  // The agent ends and leaves its shell: what it said of itself (its context count) is not kept as if it still ran.
  await page.locator('.pane .tab', { hasText: 'Agent work' }).click()
  await until(page, async () => (await contextChip.count()) > 0, 20_000)
  await page.locator('.pane .xterm-helper-textarea').first().focus()
  await page.keyboard.type('ended\r')
  check('once the agent has ended, its context count is no longer shown', await until(page, async () => (await contextChip.count()) === 0, 10_000), String(await contextChip.count()))

  // More matches than are counted: the last one is past the count, and is not said to be number 0.
  await page.locator('.pane .tab', { hasText: 'A shell' }).click()
  await page.locator('.pane .pane-body:not(.hidden) .xterm').first().click()
  // Clears what earlier keys left on its input line (see below).
  await page.keyboard.press(process.platform === 'win32' ? 'Escape' : 'Control+U')
  await page.keyboard.type(process.platform === 'win32' ? 'for /l %i in (1,1,1200) do @echo many%i\r' : 'i=0; while [ $i -lt 1200 ]; do i=$((i+1)); echo many$i; done\r')
  check('the shell prints many lines', await until(page, async () => (await rows()).includes('many1200'), 30_000))
  await page.keyboard.press(command('Control+KeyF'))
  await search.waitFor({ timeout: 5000 })
  await page.keyboard.type('many')
  const counted = () => search.locator('.ts-count').innerText()
  await until(page, async () => /1000/.test(await counted()))
  await page.keyboard.press('Shift+Enter')
  await page.waitForTimeout(500)
  const first = await counted()
  await page.keyboard.press('Shift+Enter')
  await page.waitForTimeout(500)
  check('matches past the counted ones are said to be more', first === '1000+' && (await counted()) === '1000+', JSON.stringify([first, await counted()]))
  await page.keyboard.press('Escape')
  await until(page, async () => (await search.count()) === 0)

  // Last, because the preview takes a pane of its own and that changes the terminals' size.
  // An HTML file in the session's folder is previewed beside it by Ctrl+click.
  await page.locator('.pane .tab', { hasText: 'A shell' }).click()
  const inside = 'apps/desktop/src/renderer/mobile.html'
  await page.locator('.pane .pane-body:not(.hidden) .xterm').first().click()
  // Earlier keys left letters on the shell's input line. Escape clears it in cmd.exe; sh reads
  // the line through the terminal driver, where Ctrl+U erases it (an Escape would stay in it).
  await page.keyboard.press(process.platform === 'win32' ? 'Escape' : 'Control+U')
  await page.keyboard.type(`echo ${inside}\r`)
  await until(page, async () => (await pointAt('mobile', inside)) !== null)
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  const how = await ctrlClick(await pointAt('mobile', inside))
  check('Ctrl+click on an HTML file in the folder previews it beside the session, not in another app',
    (await until(page, async () => (await page.locator('.html-preview').count()) === 1, 4000)) && how === undefined, JSON.stringify(how))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
