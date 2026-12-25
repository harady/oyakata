// Ctrl+click on a file name in a terminal opens it in the app's editor, at the line it names; the
// link's menu still opens it in the app the system has for it.
//
//   node e2e/terminal-file-editor.e2e.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { COMMAND, shownKeys } from './commandKey.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`)
}
const until = async (test, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await test()) return true
  return Boolean(await test())
}

const userData = tempFolder()
const project = join(userData, 'project')
mkdirSync(join(project, 'src'), { recursive: true })
const lines = Array.from({ length: 90 }, (_v, i) => `const line${i + 1} = ${i + 1}`).join('\n')
writeFileSync(join(project, 'src', 'broken.ts'), lines)
writeFileSync(join(project, 'src', 'steps.py'), lines)
writeFileSync(join(project, 'page.html'), `<title>Page</title>\n${lines}`)
const outside = join(userData, 'away.ts')
writeFileSync(outside, lines)
// A program, which is never run: shown in its folder.
const program = join(project, process.platform === 'win32' ? 'tool.exe' : 'tool.sh')
writeFileSync(program, Buffer.from([77, 90, 0, 1, 2, 255]), { mode: 0o755 })
const said = ['src/broken.ts:40:7 - error TS2322', 'src/steps.py:12', './page.html:30:1', `${outside}:55`, `./${basename(program)}`]
const standIn = join(userData, 'shell.mjs')
writeFileSync(standIn, `process.stdout.write(${JSON.stringify(said.join('\r\n') + '\r\n')})\nprocess.stdin.resume()\n`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: project, title: 'Project terminal', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
  settings: { shell: `"${process.execPath}" "${standIn}"` },
}))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  const terminalTab = page.locator('.pane .tab', { hasText: 'Project terminal' })
  /** The pointer on a line of the terminal, once its link is known. */
  const pointAt = async (text) => {
    const row = page.locator('.pane .xterm-rows > div', { hasText: text })
    await row.waitFor()
    const at = await row.evaluate((el) => {
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 1)
      const box = range.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    await page.mouse.move(at.x, at.y - 40)
    await page.mouse.move(at.x, at.y, { steps: 5 })
    await page.locator(`.pane .term-host[title="${shownKeys('Ctrl+click to open')}"]`).waitFor()
    return at
  }
  const opened = () => app.evaluate(() => globalThis.oyakataTestOpened)
  const forget = () => app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
  const ctrlClick = async (text) => {
    await forget()
    const at = await pointAt(text)
    await page.keyboard.down(COMMAND)
    await page.mouse.click(at.x, at.y)
    await page.keyboard.up(COMMAND)
  }
  for (const [text, name, line] of [
    [said[0], 'broken.ts', 40],
    [said[1], 'steps.py', 12],
    [said[2], 'page.html', 30],
    [`away.ts:55`, 'away.ts', 55],
  ]) {
    await ctrlClick(text)
    const tab = page.locator('.pane .tab.file-tab', { hasText: name })
    const active = page.locator('.pane .file-editor .active-line-number')
    const shown = await until(async () => (await tab.count()) === 1 && (await active.first().textContent({ timeout: 500 }).catch(() => '')) === String(line))
    check(`Ctrl+click on ${name} opens it in the editor at line ${line}`, shown && (await opened()) === undefined, JSON.stringify([await tab.count(), await active.allTextContents(), await opened()]))
    if (await tab.count()) await tab.locator('.tab-x').click()
    await terminalTab.click()
  }
  await ctrlClick(basename(program))
  check('a program is shown in its folder, never run', await until(async () => (await opened())?.how === 'shown in its folder'), JSON.stringify(await opened()))
  await forget()
  const at = await pointAt(said[0])
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await page.getByRole('menu', { name: 'Link' }).getByText('Open file', { exact: true }).click()
  check('the link\'s menu opens it in the app the system has for it', await until(async () => (await opened())?.how === 'opened') && (await page.locator('.pane .tab.file-tab').count()) === 0, JSON.stringify(await opened()))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
