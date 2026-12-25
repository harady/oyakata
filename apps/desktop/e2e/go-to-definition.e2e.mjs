// End-to-end check of Go to Definition (F12) and Find All References (Shift+F12) in the file editor,
// in a repository of many TypeScript files: F12 on a name opens the file that defines it, at its line,
// a file not yet committed included, and Alt+Left goes back; Shift+F12 shows its uses in the editor's peek; and the window
// goes on being drawn while the folder is searched. It says how long each took, and how much memory
// the app's processes held before and after.
//
//   pnpm build && node e2e/go-to-definition.e2e.mjs        (OYAKATA_DEFINITION_FILES: how many files, 12000)
//
// Runs hidden like the other checks, with one shell and the files made here.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
const count = Number(process.env.OYAKATA_DEFINITION_FILES ?? 12000)

// Many files that use one function, kept in lib/files.ts, and each defines one of its own.
const made = performance.now()
for (let i = 0; i < count; i++) {
  const dir = join(work, 'src', `area${i % 100}`, `part${Math.floor(i / 100) % 20}`)
  mkdirSync(dir, { recursive: true })
  const lines = ["import { openFile } from '../../../lib/files'", `export function handler${i}(path: string) {`, `  return openFile(path) + ${i}`, '}']
  for (let j = 0; j < 40; j++) lines.push(`export const value${i}_${j} = handler${i}('x${j}')`)
  if (i === 0) lines.push('export const fresh = newThing()')
  writeFileSync(join(dir, `file${i}.ts`), `${lines.join('\n')}\n`)
}
mkdirSync(join(work, 'lib'))
writeFileSync(join(work, 'lib', 'files.ts'), '// Opens a file.\nexport function openFile(path: string): string {\n  return path\n}\n')
const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { cwd: work, windowsHide: true, stdio: 'ignore' })
git('init', '-q')
git('add', '.')
// Written by an agent and not added yet.
writeFileSync(join(work, 'src', 'new.ts'), 'export function newThing() {\n  return 1\n}\n')
console.log(`made ${count + 2} files in ${Math.round((performance.now() - made) / 1000)} s`)

const start = join(work, 'src', 'area0', 'part0', 'file0.ts')
const tab = `file:${start}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: tab, tabs: ['s_shell', tab] } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** The memory of the app's own processes, in MB (working sets, as the system's monitor shows them). */
const memory = async () => Math.round((await app.evaluate(({ app: a }) => a.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0))) / 1024)
/** The longest the window went without drawing while `run` ran, in ms. */
const longestPause = async (page, run) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window)
    w.__pause = { last: performance.now(), max: 0, on: true }
    const frame = () => {
      if (!w.__pause.on) return
      const now = performance.now()
      w.__pause.max = Math.max(w.__pause.max, now - w.__pause.last)
      w.__pause.last = now
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  const result = await run()
  const max = await page.evaluate(() => { const w = /** @type {any} */ (window); w.__pause.on = false; return Math.round(w.__pause.max) })
  return { result, max }
}

try {
  const page = await app.firstWindow()
  page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') console.log(`[window] ${m.text().slice(0, 300)}`) })
  const editor = page.locator('.pane .file-editor')
  const lines = editor.locator('.view-lines')
  await lines.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1000)
  const before = await memory()
  const direct = await page.evaluate((p) => window.oyakata.findSymbol(p, 'openFile', 'definitions'), start)
  check('the folder is searched for the name', !!direct?.definitions.some((h) => h.path === 'lib/files.ts' && h.line === 2), direct ? `${direct.definitions.length} found in ${direct.ms} ms` : 'nothing')
  /** The cursor in a line and column (from 1), moved there by keys. */
  const at = async (line, column) => {
    await lines.click()
    await page.keyboard.press('Control+Home')
    for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown')
    for (let i = 1; i < column; i++) await page.keyboard.press('ArrowRight')
  }
  const shows = (name) => page.locator('.pane .tab[aria-selected="true"]', { hasText: name })
  const until = async (ok, ms = 15_000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await ok()) return true
      await page.waitForTimeout(50)
    }
    return false
  }

  // F12 on a use of openFile: lib/files.ts opens, at its definition.
  await at(3, 11)
  const went = await longestPause(page, async () => {
    const t0 = performance.now()
    await page.keyboard.press('F12')
    const opened = await until(async () => (await shows('files.ts').count()) > 0 && (await lines.innerText()).replace(/\u00a0/g, ' ').includes('export function openFile'))
    return { opened, ms: Math.round(performance.now() - t0) }
  })
  check('F12 opens the file that defines the name', went.result.opened, `${went.result.ms} ms`)
  check('and the window is drawn on while the folder is searched', went.max < 500, `longest pause ${went.max} ms`)
  await shot('go-to-definition-1-opened.png')
  // And back where it left from (Ctrl+- on a Mac).
  await page.keyboard.press(process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft')
  check('Alt+Left goes back to the file it left from', await until(async () => (await shows('file0.ts').count()) > 0))

  // Shift+F12 on handler0 back in the first file: its uses, in the peek.
  await page.locator('.pane .tab', { hasText: 'file0.ts' }).click()
  await lines.waitFor()
  await at(2, 18)
  const t1 = performance.now()
  await page.keyboard.press('Shift+F12')
  const peek = page.locator('.pane .file-editor .peekview-widget')
  const peeked = await until(async () => (await peek.count()) > 0 && /References \(\d+\)|\d+ references?/.test((await peek.innerText()).replace(/\u00a0/g, ' ')))
  check('Shift+F12 shows the uses in the peek', peeked, `${Math.round(performance.now() - t1)} ms, ${(await peek.innerText().catch(() => '')).split('\n')[0]}`)
  await page.waitForTimeout(1500)
  await shot('go-to-definition-2-references.png')
  // The uses listed beside the peek's preview (as wide as the peek allows, not squeezed).
  const list = await peek.locator('.ref-tree').evaluate((el) => el.getBoundingClientRect().width)
  const rows = await peek.locator('.ref-tree .monaco-list-row').count()
  check('with the list of uses beside it', rows > 0 && list > 200 && await peek.locator('.monaco-split-view2').evaluate((el) => el.getBoundingClientRect().width) > 600, `${rows} rows, list ${Math.round(list)} px`)
  await page.keyboard.press('Escape')

  // F12 on a name defined in a file not committed yet.
  await at(45, 23)
  const t2 = performance.now()
  await page.keyboard.press('F12')
  const fresh = await until(async () => (await shows('new.ts').count()) > 0)
  check('a definition in a file not committed yet is found too', fresh, `${Math.round(performance.now() - t2)} ms`)

  await page.waitForTimeout(1000)
  const after = await memory()
  console.log(`memory of the app's processes: ${before} MB before, ${after} MB after (${after - before >= 0 ? '+' : ''}${after - before} MB)`)
} catch (error) {
  failed++
  console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`)
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)
