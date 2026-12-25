// Ctrl+Alt with an arrow (Cmd+Option on a Mac) goes to the pane on that side, to where one writes in
// it: a chat's message box, a terminal, a file. A pane collapsed to its header is passed over, the
// file editor keeps the keys it uses itself, and with one pane the keys are left to the terminal.
//
// Runs hidden like focus-areas.e2e.mjs. No real agent is started: the Claude Code command is a
// small stand-in, and the shell is a script that writes down the keys it is sent.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
setInterval(() => {}, 1000)
`

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true
    await wait(100)
  }
  return false
}

const userData = tempFolder()
const project = join(userData, 'projects', 'frontend')
mkdirSync(project, { recursive: true })
const file = join(project, 'notes.txt')
writeFileSync(file, 'one\ntwo\nthree\n')
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(fake, standIn)
const received = join(userData, 'keys-received.log')
const shell = join(userData, 'key-shell.mjs')
writeFileSync(shell, `
import { appendFileSync } from 'node:fs'
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdout.write('A SHELL WAITING\\r\\n')
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(received)}, JSON.stringify(d) + '\\n'))
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_one', vendor: 'claude', cwd: project, title: 'First chat', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 's_shell', vendor: 'shell', cwd: project, title: 'A shell', createdAt: 2 },
  ],
  // The chat on the left; the shell above the file on the right.
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'row', direction: 'row', sizes: [0.5, 0.5], children: [
      { kind: 'pane', id: 'p_chat', sessionId: 's_one', tabs: ['s_one'] },
      { kind: 'split', id: 'column', direction: 'column', sizes: [0.6, 0.4], children: [
        { kind: 'pane', id: 'p_shell', sessionId: 's_shell', tabs: ['s_shell'] },
        { kind: 'pane', id: 'p_file', sessionId: `file:${file}`, tabs: [`file:${file}`] },
      ] },
    ] } },
    { id: 'wb_single', name: 'Single', layout: { kind: 'pane', id: 'p_only', sessionId: 's_shell', tabs: ['s_shell'] } },
  ],
  activeWorkbenchId: 'wb_main',
  settings: {
    shell: `"${process.execPath}" "${shell}"`,
    commands: { claude: `node "${fake}"`, codex: 'sample-not-installed', grok: 'sample-not-installed', antigravity: 'sample-not-installed' },
  },
}))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const box = page.locator('.pane .chat .composer-box textarea')
  await box.waitFor()
  await wait(1000)
  /** The pane the keyboard is in and what it is on there, or where else it is. */
  const at = () => page.evaluate(() => {
    const el = document.activeElement
    const pane = el?.closest('.pane')?.getAttribute('data-pane-id') ?? 'none'
    const on = el?.closest('.composer-box') ? 'box' : el?.closest('.xterm') ? 'terminal' : el?.closest('.monaco-editor') ? 'file' : 'other'
    return `${pane} ${on} ${document.querySelector('.pane.focused')?.getAttribute('data-pane-id')}`
  })
  const go = async (arrow, pane, on) => {
    await page.keyboard.press(command(`Control+Alt+Arrow${arrow}`))
    const want = `${pane} ${on} ${pane}`
    const ok = await until(async () => (await at()) === want, 4000)
    return ok ? '' : `${arrow} should reach "${want}", it is "${await at()}"`
  }
  const says = (name, problem) => check(name, problem === '', problem)

  await page.locator('.pane .xterm-rows').getByText(/A SHELL WAITING/).waitFor({ timeout: 30_000 })
  await page.locator('.pane .monaco-editor .view-lines').getByText('three').waitFor({ timeout: 30_000 })
  await box.focus()
  await page.keyboard.type('half a thought')

  says('right goes from the message box to the terminal', await go('Right', 'p_shell', 'terminal'))
  says('down goes from the terminal to the file', await go('Down', 'p_file', 'file'))
  says('left goes from the file to the message box', await go('Left', 'p_chat', 'box'))
  check('what was being written is still there', (await box.inputValue()) === 'half a thought', await box.inputValue())
  says('at the edge the keyboard stays', await go('Left', 'p_chat', 'box'))
  await page.keyboard.type(', finished')
  check('and one goes on writing there', (await box.inputValue()) === 'half a thought, finished', await box.inputValue())

  // The editor's own keys.
  await go('Right', 'p_shell', 'terminal')
  await go('Down', 'p_file', 'file')
  if (process.platform === 'linux') says('up leaves the file editor', await go('Up', 'p_shell', 'terminal'))
  else {
    await page.keyboard.press(command('Control+Alt+ArrowDown'))
    check('in the file editor, down adds a cursor', await until(async () => (await page.locator('.pane .monaco-editor .cursors-layer .cursor').count()) === 2, 4000) && (await at()).startsWith('p_file file'), await at())
    await page.keyboard.press('Escape')
  }

  // Other keys chosen for the way up go there from the file editor too.
  await box.click()
  await page.keyboard.press(command('Control+/'))
  await page.getByRole('button', { name: 'Change keys for Go to the pane above' }).click()
  await page.getByLabel('Press the new keys').press(command('Control+ArrowUp'))
  await until(async () => (await page.getByLabel('Press the new keys').count()) === 0)
  await page.keyboard.press('Escape')
  await until(async () => (await page.locator('.modal, .palette-overlay').count()) === 0)
  await box.click()
  await go('Right', 'p_shell', 'terminal')
  says('down still goes to the file', await go('Down', 'p_file', 'file'))
  await page.keyboard.press(command('Control+ArrowUp'))
  check('keys chosen for the way up leave the file editor', await until(async () => (await at()) === 'p_shell terminal p_shell', 4000), await at())

  // No key of these was typed into the terminal.
  check('the terminal was sent none of the keys', !existsSync(received), existsSync(received) ? readFileSync(received, 'utf8') : '')

  // A pane collapsed to its header is passed over.
  await page.locator('.pane[data-pane-id="p_shell"] .pane-collapse').click()
  await page.locator('.pane.collapsed[data-pane-id="p_shell"]').waitFor()
  says('a pane just collapsed can be left', await go('Left', 'p_chat', 'box'))
  says('a collapsed pane is passed over', await go('Right', 'p_file', 'file'))

  // A dialog keeps the keyboard.
  await box.click()
  await page.keyboard.press(command('Control+/'))
  const sheet = page.locator('.modal, .palette-overlay').first()
  await sheet.waitFor()
  await page.keyboard.press(command('Control+Alt+ArrowRight'))
  await wait(300)
  check('a dialog keeps the keyboard', !(await at()).startsWith('p_file'), await at())
  check('the sheet of shortcuts lists the way to a pane', (await page.getByText('Go to the pane on the left').count()) > 0)
  await page.keyboard.press('Escape')

  // With one pane there is nowhere to go, and the keys are the terminal's.
  await page.keyboard.press(command('Control+Alt+2'))
  await page.locator('.pane[data-pane-id="p_only"]').waitFor()
  await until(() => page.evaluate(() => !!document.querySelector('.pane[data-pane-id="p_only"] .xterm-helper-textarea')))
  await page.evaluate(() => document.querySelector('.pane[data-pane-id="p_only"] .xterm-helper-textarea')?.focus())
  await page.keyboard.press(command('Control+Alt+ArrowLeft'))
  // A Mac's Command never reaches a terminal.
  if (process.platform !== 'darwin') check('with one pane the terminal gets the keys', await until(async () => existsSync(received), 4000))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
